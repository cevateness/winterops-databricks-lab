"use strict";

const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat("en-CA");
const decimal = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-CA", { style: "percent", maximumFractionDigits: 1 });
const display = (n, format = integer) => n === null ? "—" : format.format(n);
const shortTime = hour => hour.slice(5, 16);
const currentClock = () => $("clock").value;
const weatherFields = [
  { name: "Snowfall", unit: "cm", field: "snowfall_activity_hour_cm", scale: 0.7 },
  { name: "Precipitation", unit: "mm", field: "precipitation_activity_hour_mm", scale: 1.5 },
  { name: "Temperature", unit: "°C", field: "temperature_2m_c", scale: 12 },
];
const equipmentColors = { plow_only: "#006967", spreader_only: "#703490", both: "#a84427", neither: "#51606b" };
let data, map, cityBounds, cityOutline, corridorShapes, layers;
let selected, comparison, hourIndex = 0, timer = null, local = null, localGeneration = 0;
const localEventCounts = new Map();

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

async function json(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  return response.json();
}

function eventLabel(event) {
  return `${shortTime(event.start)} to ${shortTime(event.end)} · ${event.rows.length}h`;
}

function fixedWeather(row, variable) {
  return row.weather[currentClock()].map(samples => samples[variable]);
}

function weatherMarker(latlng, value, variable, label, matched = false) {
  const { unit, name, scale } = weatherFields[variable];
  const color = value === null ? "#677982" : variable === 2 && value > 0 ? "#a84022" : "#2365a1";
  const radius = value === null ? 6 : 7 + 10 * Math.min(1, Math.abs(value) / scale);
  const observation = value === null ? "weather unavailable" : `${name} ${display(value, decimal)} ${unit}`;
  return L.circleMarker(latlng, {
    radius, color, weight: 2, fillColor: color, fillOpacity: matched ? 0.18 : 0.52,
    dashArray: matched ? "3 3" : undefined, pane: "weather",
  }).bindTooltip(element("span", `${label} · ${observation}`));
}

function configureMap(roads, boundary, wards) {
  map = L.map("map", { preferCanvas: true, scrollWheelZoom: false });
  const paneOrder = { context: 390, cells: 400, corridors: 410, paths: 420, weather: 440 };
  for (const [name, z] of Object.entries(paneOrder)) map.createPane(name).style.zIndex = z;
  cityOutline = L.geoJSON(boundary, {
    pane: "context", interactive: false,
    style: { color: "#455d64", weight: 2, fillColor: "#338480", fillOpacity: 0 },
  }).addTo(map);
  cityBounds = cityOutline.getBounds();
  L.geoJSON(wards, {
    pane: "context", interactive: false,
    style: { color: "#87989e", weight: 1, dashArray: "3 5", fill: false },
  }).addTo(map);
  L.geoJSON(roads, {
    pane: "context", interactive: false,
    style: { color: "#8a9fa5", weight: 1.1, opacity: 0.68 },
  }).addTo(map);
  const names = new Set(data.corridors.map(corridor => corridor.road_name));
  corridorShapes = new Map();
  for (const feature of roads.features) {
    const name = feature.properties.street_name;
    if (!names.has(name)) continue;
    if (!corridorShapes.has(name)) corridorShapes.set(name, []);
    corridorShapes.get(name).push(feature);
  }
  layers = Object.fromEntries(["cells", "corridors", "paths", "weather", "city"].map(key => [
    key, L.layerGroup().addTo(map),
  ]));
  for (const { road_name: name } of data.corridors.slice(0, 24)) {
    const features = corridorShapes.get(name);
    if (!features) continue;
    L.geoJSON(features, {
      pane: "context", style: { color: "#546d75", weight: 4, opacity: 0.48 },
    }).bindTooltip(element("span", name)).on("click", () => {
      $("corridor").value = name;
      $("roads").checked = true;
      renderCorridor();
      renderComparison();
      renderHour(hourIndex);
    }).addTo(map);
  }
  map.attributionControl.addAttribution('City of Windsor Open Data · Open-Meteo / ERA5');
  map.fitBounds(cityBounds, { padding: [18, 18] });
  $("fit").onclick = () => {
    const bounds = L.latLngBounds(cityBounds.getSouthWest(), cityBounds.getNorthEast());
    for (const ref of data.references) bounds.extend([ref.centre[1], ref.centre[0]]);
    map.fitBounds(bounds, { padding: [26, 26] });
  };
}

function renderCorridor(fit = false) {
  const name = $("corridor").value;
  const selectedCorridor = data.corridors.find(corridor => corridor.road_name === name);
  layers.corridors.clearLayers();
  $("corridor-detail").textContent = selectedCorridor
    ? `${display(selectedCorridor.passage_candidates)} passage fragments from ${display(selectedCorridor.supported_intervals)} supported intervals across ${selectedCorridor.source_weeks_present} source weeks. Fixed seven-week total.`
    : "Choose a corridor or click a dark road on the map to inspect its pooled evidence.";
  if (!selectedCorridor || !$("roads").checked || !corridorShapes.has(name)) return;
  const line = L.geoJSON(corridorShapes.get(name), {
    pane: "corridors", style: { color: "#a84427", weight: 4.5 },
  }).bindTooltip(element("span", name)).addTo(layers.corridors);
  if (fit) map.fitBounds(line.getBounds(), { padding: [38, 38], maxZoom: 15 });
}

function localHour(row) {
  if (!local) return null;
  const name = $("corridor").value;
  const road = name ? local.evidence31.road_names.indexOf(name) : null;
  return {
    scope: row.week, start: row.hour, end: WinterOpsGeo.stamp(WinterOpsGeo.minutes(row.hour) + 60),
    state: "all", tier: "sequence", road, zone: currentClock(),
  };
}

function renderLocal(row, variable) {
  const detail = $("local-detail");
  detail.hidden = true;
  const selection = localHour(row);
  if (!selection || !$("local-paths").checked) return;
  const frame = WinterOpsGeo.privateFrame(local, selection);
  const drawing = WinterOpsGeo.boundedSegments(frame, null, 1000);
  const byState = new Map();
  for (const { s } of drawing.rows) {
    if (!byState.has(s[8])) byState.set(s[8], []);
    byState.get(s[8]).push([[s[5], s[4]], [s[7], s[6]]]);
  }
  for (const [state, lines] of byState) {
    L.polyline(lines, { color: equipmentColors[state], weight: 2.5, opacity: 0.85, pane: "paths", interactive: false })
      .addTo(layers.paths);
  }
  // Weather context covers the hour and scope. It is independent of the road filter.
  const matched = WinterOpsGeo.weatherFrame(local, { ...selection, variable: weatherFields[variable].field });
  for (const sample of matched) {
    const grid = local.grids[sample.id];
    if (grid) weatherMarker([grid.latitude, grid.longitude], sample.value, variable, "Activity-matched grid", true)
      .addTo(layers.weather);
  }
  detail.hidden = false;
  const loaded = row.observations === null ? "Telemetry missing" : `${display(drawing.selected)} supported intervals`;
  const scope = $("corridor").value ? "on selected corridor" : "across all corridors";
  detail.textContent = `${loaded} ${scope} this hour${drawing.capped ? " · first 1,000 drawn" : ""}. ${matched.length} matched weather centres across the hour.`;
}

function renderMap(row) {
  const variable = Number($("weather-variable").value);
  const { unit, name } = weatherFields[variable];
  for (const key of ["weather", "city", "cells", "paths"]) layers[key].clearLayers();
  const legend = [`Weather circles show sampled ${name.toLowerCase()} (${unit}) at fixed grid centres`];
  const values = fixedWeather(row, variable);
  const definition = $("weather-values");
  definition.replaceChildren();
  data.references.forEach((ref, i) => {
    weatherMarker([ref.centre[1], ref.centre[0]], values[i], variable, ref.name).addTo(layers.weather);
    definition.append(element("dt", ref.name), element("dd",
      values[i] === null ? `${name} unavailable` : `${name} ${display(values[i], decimal)} ${unit}`));
  });
  if ($("cells").checked) {
    for (const [bin, count] of data.weeks[row.week].cells) {
      const [, lat, lon] = bin.split(":").map(Number);
      const south = lat / 4, west = lon / 4;
      L.rectangle([[south, west], [south + 0.25, west + 0.25]], {
        pane: "cells", color: "#006d70", weight: 1.5,
        fillOpacity: Math.min(0.25, 0.035 + Math.log10(count) * 0.03),
      }).bindTooltip(element("span", `${display(count)} observations · full source week`)).addTo(layers.cells);
    }
    legend.push(`Weekly cells begin ${data.weeks[row.week].source_week_start}`);
  }
  const recorded = row.observations !== null;
  cityOutline.setStyle({ fillOpacity: !$("city").checked ? 0 : recorded ? Math.min(0.28, 0.055 + Math.log10(row.observations + 1) * 0.055) : 0.055,
    fillColor: recorded ? "#157970" : "#b34a27", dashArray: recorded || !$("city").checked ? null : "5 6" });
  if ($("city").checked) {
    L.circleMarker(cityBounds.getCenter(), {
      color: recorded ? "#005b55" : "#a84022", fillOpacity: recorded ? 0.52 : 0, weight: 2,
      radius: recorded ? 7 + Math.min(21, Math.sqrt(row.observations) / 3) : 8,
    }).bindTooltip(element("span", recorded
      ? `City aggregate · ${display(row.observations)} observations · selected hour`
      : "City aggregate · missing telemetry · activity unknown")).addTo(layers.city);
    legend.push("City symbol represents the full dataset geography for this hour");
  }
  if ($("roads").checked) legend.push("Orange corridor marks the selected road");
  renderLocal(row, variable);
  if (local && $("local-paths").checked) legend.push("Local lines: teal plow, purple spreader, rust both; dashed circles: matched weather");
  $("legend").textContent = legend.join(" · ");
}

function stopPlayback() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  $("play").textContent = "Play";
}

function renderHour(index) {
  hourIndex = Math.min(selected.rows.length - 1, Math.max(0, index));
  const row = selected.rows[hourIndex];
  $("hour").value = String(hourIndex);
  $("hour").setAttribute("aria-valuetext", row.hour.slice(0, 16) + " source-local");
  $("prev").disabled = hourIndex === 0;
  $("next").disabled = hourIndex === selected.rows.length - 1;
  $("play").disabled = selected.rows.length < 2;
  $("map-time").textContent = `${row.hour.slice(0, 16)} source-local · hour ${hourIndex + 1} of ${selected.rows.length}`;
  $("hour-title").textContent = shortTime(row.hour);
  const telemetry = $("telemetry");
  telemetry.classList.toggle("missing", row.observations === null);
  telemetry.textContent = row.observations === null
    ? "Telemetry missing · activity unknown"
    : `${display(row.observations)} city observations · ${display(row.plow)} plow-active · ${display(row.spreader)} spreader-active`;
  [...$("chart").children].forEach((button, i) => button.setAttribute("aria-current", String(i === hourIndex)));
  renderMap(row);
}

function renderChart() {
  const clock = currentClock();
  const scaleRows = [...selected.rows, ...comparison.rows];
  const maximumSnow = Math.max(0.1, ...scaleRows.map(row => row.weather[clock][0][0] ?? 0));
  const maximumObservations = Math.max(1, ...scaleRows.map(row => row.observations ?? 0));
  const chart = $("chart");
  chart.replaceChildren();
  selected.rows.forEach((row, index) => {
    const snow = row.weather[clock][0][0];
    const button = element("button", undefined, row.observations === null ? "chart-hour missing" : "chart-hour");
    button.type = "button";
    const title = `${shortTime(row.hour)} · ${snow === null ? "snowfall unavailable" : display(snow, decimal) + " cm snow"} · ${row.observations === null ? "missing telemetry" : display(row.observations) + " observations"}`;
    button.title = title;
    button.setAttribute("aria-label", title);
    for (const [className, value, max] of [
      ["chart-snow", snow, maximumSnow], ["chart-ops", row.observations, maximumObservations],
    ]) {
      const bar = element("span", undefined, className);
      bar.style.height = `${85 * (value ?? 0) / max}%`;
      button.append(bar);
    }
    button.onclick = () => { stopPlayback(); renderHour(index); };
    chart.append(button);
  });
  $("chart-scale").textContent = `Blue: snowfall (0–${display(maximumSnow, decimal)} cm). Teal: observations (0–${display(maximumObservations)}). Hatched: telemetry missing. Scales shared by both selected windows.`;
  $("range-start").textContent = shortTime(selected.start);
  $("range-end").textContent = shortTime(selected.end) + " · end exclusive";
}

function eventPassages(event) {
  const corridor = $("corridor").value;
  const key = JSON.stringify([event.id, corridor]);
  if (!localEventCounts.has(key)) {
    const fragments = new Set();
    for (const row of event.rows) {
      for (const fragment of WinterOpsGeo.evidenceFrame(local, localHour(row)).passages) {
        fragments.add(fragment);
      }
    }
    localEventCounts.set(key, fragments.size);
  }
  return localEventCounts.get(key);
}

function renderComparison() {
  const first = StormMetrics.summary(selected.rows, currentClock());
  const second = StormMetrics.summary(comparison.rows, currentClock());
  const snow = n => n === null ? "—" : display(n, decimal) + " cm";
  const available = s => `${s.recorded} / ${s.hours} h`;
  const peak = s => s.peak ? `${display(s.peak.observations)} · ${shortTime(s.peak.hour)}` : "—";
  $("kpi-snow").textContent = snow(first.snowfall);
  $("kpi-count").textContent = display(first.observations);
  $("kpi-recorded").textContent = available(first);
  $("kpi-gaps").textContent = `${first.hours - first.recorded} hours with unknown activity`;
  $("kpi-rate").textContent = display(first.perRecordedHour, decimal);
  $("col-first").textContent = shortTime(selected.start);
  $("col-second").textContent = shortTime(comparison.start);
  const measures = [
    ["Window length", s => `${s.hours} h`], ["Windsor snowfall", s => snow(s.snowfall)],
    ["City observations", s => display(s.observations)], ["Recorded hours", available],
    ["Hours with unknown activity", s => s.hours - s.recorded],
    ["Observations / recorded hour", s => display(s.perRecordedHour, decimal)],
    ["Peak recorded hour", peak], ["Plow-active share", s => display(s.plowShare, percent)],
    ["Spreader-active share", s => display(s.spreaderShare, percent)],
  ];
  const table = $("comparison").tBodies[0];
  table.replaceChildren();
  for (const [name, format] of measures) {
    const row = element("tr");
    const heading = element("th", name);
    heading.scope = "row";
    row.append(heading, element("td", format(first)), element("td", format(second)));
    table.append(row);
  }
  if (local) {
    const row = element("tr");
    const heading = element("th", `Local passage fragments overlapping window · ${$("corridor").value || "all corridors"}`);
    heading.scope = "row";
    row.append(heading, element("td", display(eventPassages(selected))), element("td", display(eventPassages(comparison))));
    table.append(row);
  }
  const rates = first.perRecordedHour !== null && second.perRecordedHour !== null;
  const coverage = `${first.recorded} of ${first.hours} hours had telemetry in the selected window, versus ${second.recorded} of ${second.hours} in the comparison.`;
  $("insight").textContent = rates
    ? `The selected window averaged ${display(first.perRecordedHour, decimal)} observations per recorded hour, versus ${display(second.perRecordedHour, decimal)} in the comparison. ${coverage}`
    : coverage;
  if (selected.edge || comparison.edge) $("insight").textContent += " A window touches the edge of the source calendar.";
}

function selectEvents() {
  stopPlayback();
  selected = data.events.find(event => event.id === $("event").value);
  comparison = data.events.find(event => event.id === $("compare-event").value);
  $("hour").max = String(selected.rows.length - 1);
  renderComparison();
  renderChart();
  renderHour(0);
}

function download() {
  const events = selected === comparison ? [selected] : [selected, comparison];
  const url = URL.createObjectURL(new Blob([StormMetrics.csv(events, currentClock())], { type: "text/csv;charset=utf-8" }));
  const link = element("a");
  link.href = url;
  link.download = "winterops-storm-hours.csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadLocal(file) {
  const generation = ++localGeneration;
  const status = $("local-status");
  status.textContent = "Verifying the selected file…";
  try {
    if (file.size !== data.private_pin.bytes) throw new Error("Byte count differs from the verified V3.1 file");
    const bytes = await file.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== data.private_pin.sha256) throw new Error("Checksum differs from the verified V3.1 file");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const candidate = await new Response(stream).json();
    const totals = WinterOpsGeo.validateLocal(candidate, data.weeks);
    if (!candidate.evidence31 || !totals.every((total, i) => total === data.weeks[i].total)) {
      throw new Error("Evidence or source totals do not reconcile");
    }
    if (generation !== localGeneration) return;
    local = candidate;
    localEventCounts.clear();
    renderComparison();
    $("local-paths").disabled = false;
    $("local-paths").checked = true;
    $("unload").hidden = false;
    status.textContent = "Verified local replay loaded.";
    renderHour(hourIndex);
  } catch (error) {
    if (generation === localGeneration) status.textContent = `Could not open file. ${error.message}`;
  }
}

async function start() {
  const [catalog, roads, boundary, wards] = await Promise.all([
    json("storm-data.json"), json("roads.geojson"), json("boundary.geojson"), json("wards.geojson"),
  ]);
  data = catalog;
  $("workspace").hidden = false;
  configureMap(roads, boundary, wards);
  for (const event of data.events) {
    $("event").add(new Option(eventLabel(event), event.id));
    $("compare-event").add(new Option(eventLabel(event), event.id));
  }
  $("event").value = "2026-01-14-13";
  $("compare-event").value = "2026-01-24-22";
  $("corridor").add(new Option("All evidence corridors", ""));
  for (const { road_name: name } of data.corridors) $("corridor").add(new Option(name, name));
  $("event").onchange = selectEvents;
  $("compare-event").onchange = () => {
    comparison = data.events.find(event => event.id === $("compare-event").value);
    renderComparison();
    renderChart();
    renderHour(hourIndex);
  };
  $("clock").onchange = () => { renderComparison(); renderChart(); renderHour(hourIndex); };
  $("corridor").onchange = () => { renderCorridor(true); renderComparison(); renderHour(hourIndex); };
  $("roads").onchange = () => { renderCorridor(); renderHour(hourIndex); };
  for (const id of ["weather-variable", "city", "cells", "local-paths"]) {
    $(id).onchange = () => renderHour(hourIndex);
  }
  $("hour").oninput = () => { stopPlayback(); renderHour(Number($("hour").value)); };
  $("prev").onclick = () => { stopPlayback(); renderHour(hourIndex - 1); };
  $("next").onclick = () => { stopPlayback(); renderHour(hourIndex + 1); };
  $("play").onclick = () => {
    if (timer !== null) { stopPlayback(); return; }
    if (hourIndex === selected.rows.length - 1) renderHour(0);
    $("play").textContent = "Pause";
    timer = setInterval(() => {
      renderHour(hourIndex + 1);
      if (hourIndex === selected.rows.length - 1) stopPlayback();
    }, 950);
  };
  $("download").onclick = download;
  $("local-file").onchange = () => {
    const [file] = $("local-file").files;
    if (file) loadLocal(file);
    $("local-file").value = "";
  };
  $("unload").onclick = () => {
    ++localGeneration;
    local = null;
    localEventCounts.clear();
    renderComparison();
    $("unload").hidden = true;
    $("local-paths").disabled = true;
    $("local-status").textContent = "Local replay unloaded.";
    renderHour(hourIndex);
  };
  renderCorridor();
  selectEvents();
  $("load-status").hidden = true;
}

start().catch(error => {
  $("load-status").textContent = `Storm review is unavailable. ${error.message}`;
  $("workspace").hidden = true;
});
