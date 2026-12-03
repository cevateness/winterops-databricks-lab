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
const operations = {
  observations: { label: "all observations", state: "all" },
  plow: { label: "plow-active observations", state: "plow_active" },
  spreader: { label: "spreader-active observations", state: "spreader_active" },
};
const roadBands = [
  { minimum: 1000, label: "1,000+", color: "#4e3268", weight: 4 },
  { minimum: 500, label: "500–999", color: "#80638d", weight: 3 },
  { minimum: 0, label: "Under 500", color: "#ab94af", weight: 2.5 },
];
const activeOperation = () => operations[$("operation").value];
const activeReference = () => Number($("reference").value);
const periods = () => data[$("period-mode").value];
const equipmentColors = { plow_only: "#006967", spreader_only: "#703490", both: "#a84427", neither: "#51606b" };
let data, map, cityBounds, cityOutline, corridorShapes, layers;
let fixedPins, cityPin, displayedWeek = null, movementFrame = null;
let selected, comparison, hourIndex = 0, timer = null, local = null, localGeneration = 0;
const localEventCounts = new Map();

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

async function json(path) {
  const bundled = document.getElementById("embedded-" + path);
  if (bundled) return JSON.parse(bundled.textContent);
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

// Leaflet keeps each geographic feature stable. Playback edits its visible values.
function labelledPin(position, className, anchor, group, pane) {
  const label = element("span", undefined, className + "-label");
  const caption = element("small"), value = element("b");
  label.append(caption, value);
  const marker = L.marker(position, {
    pane, icon: L.divIcon({ className: className + "-pin", html: label, iconSize: [80, 44], iconAnchor: anchor }),
  }).addTo(group);
  return { marker, label, caption, value };
}

function updatePin(pin, caption, value, title) {
  pin.caption.textContent = caption;
  pin.value.textContent = value;
  const icon = pin.marker.getElement();
  if (icon) {
    icon.title = title;
    icon.setAttribute("aria-label", title);
  }
}

function showLayer(layer, visible) {
  if (visible) layer.addTo(map);
  else layer.remove();
}

function configureMap(roads, boundary, wards) {
  map = L.map("map", { preferCanvas: true, scrollWheelZoom: false, zoomSnap: 0.25 });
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
  const names = new Set(data.corridors.map(corridor => corridor.road_name));
  const network = [];
  corridorShapes = new Map();
  for (const { properties, geometry } of roads.features) {
    // The previous public bundle encoded one LineString per source segment.
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
    if (geometry.type !== "LineString" && geometry.type !== "MultiLineString") throw new Error("Unsupported street geometry");
    network.push(...lines);
    const name = properties.street_name;
    if (names.has(name)) {
      if (!corridorShapes.has(name)) corridorShapes.set(name, { type: "MultiLineString", coordinates: [] });
      corridorShapes.get(name).coordinates.push(...lines);
    }
  }
  L.geoJSON({ type: "MultiLineString", coordinates: network }, {
    pane: "context", interactive: false,
    style: { color: "#8a9fa5", weight: 1.1, opacity: 0.68 },
  }).addTo(map);
  layers = Object.fromEntries(["cells", "corridors", "paths", "weather", "city", "fixedWeather", "weeklyCells", "roadTargets"].map(key => [
    key, L.layerGroup().addTo(map),
  ]));
  fixedPins = data.references.map((ref, i) => {
    const [lon, lat] = ref.centre;
    const pin = labelledPin([lat, lon], "wx", [72, 42], layers.fixedWeather, "weather");
    pin.marker.on("click", () => {
      $("reference").value = String(i);
      renderChart();
      renderHour(hourIndex);
    });
    return pin;
  });
  cityPin = labelledPin(cityBounds.getCenter(), "ops", [0, 0], layers.city, "markerPane");
  cityPin.marker.bindPopup(element("span"), { autoPan: false });
  map.on("moveend", drawMovement);
  for (const { road_name: name, passage_candidates: passages } of data.corridors.slice(0, 24)) {
    const features = corridorShapes.get(name);
    if (!features) continue;
    const band = roadBands.find(item => passages >= item.minimum);
    L.geoJSON(features, {
      pane: "corridors", style: { color: band.color, weight: band.weight, opacity: 0.72 },
    }).bindTooltip(element("span", `${name} · ${display(passages)} candidate fragments across seven weeks`)).on("click", () => {
      $("corridor").value = name;
      $("roads").checked = true;
      renderCorridor();
      renderComparison();
      renderHour(hourIndex);
    }).addTo(layers.roadTargets);
  }
  map.attributionControl.addAttribution('City of Windsor Open Data · Open-Meteo / ERA5');

  $("fit").onclick = () => {
    const bounds = L.latLngBounds(cityBounds.getSouthWest(), cityBounds.getNorthEast());
    for (const ref of data.references) bounds.extend([ref.centre[1], ref.centre[0]]);
    map.fitBounds(bounds, { paddingTopLeft: [42, 85], paddingBottomRight: [42, 22] });
  };
  $("fit-city").onclick = () => map.fitBounds(cityBounds, { padding: [28, 28] });
  $("fit-city").onclick();
  L.control.scale({ imperial: false }).addTo(map);
}

function renderCorridor(fit = false) {
  const name = $("corridor").value;
  const selectedCorridor = data.corridors.find(corridor => corridor.road_name === name);
  layers.corridors.clearLayers();
  if ($("roads").checked) layers.roadTargets.addTo(map);
  else layers.roadTargets.remove();
  $("map-grain").textContent = selectedCorridor
    ? name + " · " + display(selectedCorridor.passage_candidates) + " candidate fragments / seven weeks"
    : "Purple roads · seven-week passage evidence";
  $("corridor-detail").textContent = selectedCorridor
    ? `${display(selectedCorridor.passage_candidates)} passage fragments from ${display(selectedCorridor.supported_intervals)} supported intervals across ${selectedCorridor.source_weeks_present} source weeks. Fixed seven-week total.`
    : "Choose a corridor or click a purple road on the map to inspect its pooled evidence.";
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
    state: activeOperation().state, tier: "sequence", road, zone: currentClock(),
  };
}

function renderLocal(row, variable) {
  const detail = $("local-detail");
  detail.hidden = true;
  const selection = localHour(row);
  $("local-leaders").hidden = !selection;
  if (!selection) {
    movementFrame = null;
    $("road-ranking").replaceChildren();
    $("local-detail").textContent = "";
    drawMovement();
    return;
  }
  const frame = WinterOpsGeo.privateFrame(local, selection);
  if ($("local-cells").checked) {
    for (const { south, west, count } of frame.cells) {
      L.rectangle([[south, west], [south + 0.005, west + 0.005]], {
        pane: "cells", color: "#006967", weight: 0.8,
        fillOpacity: Math.min(0.8, 0.12 + Math.log10(count + 1) * 0.23),
      }).bindTooltip(element("span", `${display(count)} ${activeOperation().label} · local cell · selected hour`)).addTo(layers.cells);
    }
  }
  movementFrame = frame;
  drawMovement();
  // Weather context covers the hour and scope. It is independent of the road filter.
  const matched = WinterOpsGeo.weatherFrame(local, { ...selection, variable: weatherFields[variable].field });
  for (const sample of matched) {
    const grid = local.grids[sample.id];
    if (grid && $("weather-layer").checked) weatherMarker([grid.latitude, grid.longitude], sample.value, variable, "Activity-matched grid", true)
      .addTo(layers.weather);
  }
  detail.hidden = false;
  const loaded = row.observations === null ? "Telemetry missing" : `${display(frame.segments.length)} supported intervals`;
  const scope = $("corridor").value ? "on selected corridor" : "across all corridors";
  const cellSummary = row.observations === null ? "Cell activity unknown" :
    `${display(frame.selectedObservations)} ${activeOperation().label} across ${frame.cells.length} local cells source-wide`;
  detail.textContent = `${loaded} ${scope} this hour. ${cellSummary}. ${matched.length} matched weather centres across the hour.`;
  renderLeadingRoads(row, selection);
}

function renderLeadingRoads(row, selection) {
  const counts = new Map();
  for (const fragment of WinterOpsGeo.evidenceFrame(local, { ...selection, road: null }).passages) {
    const name = local.evidence31.road_names[fragment[1]];
    if (corridorShapes.has(name)) counts.set(name, (counts.get(name) || 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
  const list = $("road-ranking");
  list.replaceChildren();
  for (const [name, n] of ranked.slice(0, 3)) {
    const button = element("button", name + " · " + display(n));
    button.type = "button";
    button.onclick = () => {
      stopPlayback();
      $("roads").checked = true;
      $("corridor").value = name;
      $("corridor").dispatchEvent(new Event("change"));
    };
    const item = element("li");
    item.append(button);
    list.append(item);
  }
  if (!ranked.length) list.append(element("li", row.observations === null ? "Telemetry missing" : "No qualifying candidate fragments"));

}

function drawMovement() {
  layers.paths.clearLayers();
  const status = $("drawn-paths");
  status.hidden = !movementFrame || !$("local-paths").checked;
  if (status.hidden) {
    status.textContent = "";
    return;
  }
  const view = map.getBounds();
  const drawing = WinterOpsGeo.boundedSegments(movementFrame, {
    west: view.getWest(), east: view.getEast(), south: view.getSouth(), north: view.getNorth(),
  }, 1000);
  const byState = new Map();
  for (const { s } of drawing.rows) {
    if (!byState.has(s[8])) byState.set(s[8], []);
    byState.get(s[8]).push([[s[5], s[4]], [s[7], s[6]]]);
  }
  for (const [state, lines] of byState) {
    L.polyline(lines, { color: equipmentColors[state], weight: 2.5, opacity: 0.85, pane: "paths", interactive: false })
      .addTo(layers.paths);
  }
  status.textContent = display(drawing.rows.length) + " of " + display(drawing.visible) + " supported intervals in this map view drawn.";
}

function renderMap(row) {
  const variable = Number($("weather-variable").value);
  const { unit, name } = weatherFields[variable];
  for (const key of ["weather", "cells"]) layers[key].clearLayers();
  const showWeather = $("weather-layer").checked;
  const legend = [];
  if (showWeather) legend.push(`Blue labels show ${name.toLowerCase()} (${unit}) at ERA5 centres. Select a label to chart that reference`);
  const values = fixedWeather(row, variable);
  const definition = $("weather-values");
  definition.replaceChildren();
  showLayer(layers.fixedWeather, showWeather);
  data.references.forEach((ref, i) => {
    const value = values[i] === null ? "—" : display(values[i], decimal) + " " + unit;
    const pin = fixedPins[i];
    updatePin(pin, i === 0 ? "Windsor" : "North", value, ref.name + " · " + name + " " + value + " · select to chart");
    pin.label.classList.toggle("focused", i === activeReference());
    definition.append(element("dt", ref.name), element("dd",
      values[i] === null ? `${name} unavailable` : `${name} ${display(values[i], decimal)} ${unit}`));
  });
  showLayer(layers.weeklyCells, $("cells").checked);
  if ($("cells").checked && displayedWeek !== row.week) {
    layers.weeklyCells.clearLayers();
    displayedWeek = row.week;
    for (const [bin, count] of data.weeks[row.week].cells) {
      const [, lat, lon] = bin.split(":").map(Number);
      const south = lat / 4, west = lon / 4;
      L.rectangle([[south, west], [south + 0.25, west + 0.25]], {
        pane: "cells", color: "#006d70", weight: 1.5,
        fillOpacity: Math.min(0.25, 0.035 + Math.log10(count) * 0.03),
      }).bindTooltip(element("span", `${display(count)} observations · full source week`)).addTo(layers.weeklyCells);
    }
  }
  if ($("cells").checked) {
    legend.push(`Weekly cells begin ${data.weeks[row.week].source_week_start}`);
  }
  const recorded = row.observations !== null;
  const count = row[$("operation").value];
  cityOutline.setStyle({
    fillOpacity: $("city").checked && recorded ? Math.min(0.28, Math.log10(count + 1) * 0.065) : 0,
    dashArray: recorded || !$("city").checked ? null : "5 6",
  });
  showLayer(layers.city, $("city").checked);
  if ($("city").checked) {
    const amount = recorded ? display(count) : "Unknown";
    const flag = {observations: "Records", plow: "Plow active", spreader: "Spreader active"}[$("operation").value];
    const title = recorded ? `${amount} ${activeOperation().label} · source-wide, selected hour` : "Missing telemetry · activity unknown";
    updatePin(cityPin, flag, amount, title);
    cityPin.label.classList.toggle("unknown", !recorded);
    cityPin.marker.setPopupContent(element("span", recorded
      ? `${shortTime(row.hour)} · ${display(row.observations)} total, ${display(row.plow)} plow-active, ${display(row.spreader)} spreader-active. Flags overlap. Source-wide counts.` : title));
    legend.push(`Teal label shows ${activeOperation().label} across the source this hour`);
  }
  if ($("roads").checked && $("corridor").value) legend.push("Orange line shows the selected road reference");
  renderLocal(row, variable);
  if (local && $("local-paths").checked) legend.push("Supported movement: teal plow only, purple spreader only, rust both");
  if (local && $("local-cells").checked) legend.push("Darker local cells contain more selected observations this hour, across all roads");
  if (local && showWeather) legend.push("Dashed circles show activity-matched grid samples where available");
  $("legend").textContent = legend.join(" · ");
  $("map-grain").hidden = !$("roads").checked;
  $("road-key").hidden = !$("roads").checked;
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
  $("map-time").textContent = `${row.hour.slice(0, 16)} source-local · ${hourIndex + 1}/${selected.rows.length} · ${currentClock() === "UTC" ? "UTC weather" : "Toronto weather"}`;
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
  const reference = activeReference(), variable = Number($("weather-variable").value);
  const {name, unit} = weatherFields[variable];
  const metric = $("operation").value;
  const series = row => row.weather[clock][reference][variable];
  const samples = scaleRows.map(series).filter(Number.isFinite);
  const minimum = Math.min(0, ...samples), maximum = Math.max(0, ...samples);
  const extent = maximum - minimum || 1;
  const maximumObservations = Math.max(1, ...scaleRows.map(row => row[metric] ?? 0));
  $("timeline-measures").textContent = `${data.references[reference].name} ${name.toLowerCase()} and source-wide ${operations[metric].label}.`;
  const chart = $("chart");
  chart.replaceChildren();
  selected.rows.forEach((row, index) => {
    const sample = series(row);
    const button = element("button", undefined, row.observations === null ? "chart-hour missing" : "chart-hour");
    button.type = "button";
    const title = `${shortTime(row.hour)} · ${name} ${sample === null ? "unavailable" : display(sample, decimal) + " " + unit} · ${row.observations === null ? "missing telemetry" : display(row[metric]) + " " + operations[metric].label}`;
    button.title = title;
    button.setAttribute("aria-label", title);
    if (sample !== null) {
      const bar = element("span", undefined, "chart-snow");
      bar.style.bottom = `${5 + 88 * (Math.min(sample, 0) - minimum) / extent}%`;
      bar.style.height = `${88 * Math.abs(sample) / extent}%`;
      button.append(bar);
    }
    const ops = element("span", undefined, "chart-ops");
    ops.style.height = `${88 * (row[metric] ?? 0) / maximumObservations}%`;
    button.append(ops);
    button.onclick = () => { stopPlayback(); renderHour(index); };
    chart.append(button);
  });
  $("chart-scale").textContent = `Blue: ${name.toLowerCase()} (${display(minimum, decimal)} to ${display(maximum, decimal)} ${unit}). Teal: ${operations[metric].label} (0–${display(maximumObservations)}). Hatching marks missing telemetry. Both windows share scales.`;
  function highlight(id, label, read, unit, lowest = false) {
    const best = StormMetrics.extremeIndex(selected.rows, read, lowest);
    const button = $(id);
    button.disabled = best < 0;
    if (best < 0) {
      button.textContent = label + " · unavailable";
      button.onclick = null;
      return;
    }
    const row = selected.rows[best];
    button.textContent = label + " · " + display(read(row), decimal) + unit + " · " + shortTime(row.hour);
    button.onclick = () => { stopPlayback(); renderHour(best); };
  }
  highlight("peak", "Most " + operations[metric].label.replace(/^all /, ""), row => row[metric], "");
  highlight("weather-peak", variable === 2 ? "Coldest hour" : "Most " + name.toLowerCase(), series, " " + unit, variable === 2);
  $("range-start").textContent = shortTime(selected.start);
  $("range-end").textContent = shortTime(selected.end) + " · end exclusive";
}

function eventPassages(event) {
  const corridor = $("corridor").value;
  const key = JSON.stringify([event.id, corridor, activeOperation().state]);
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
    const heading = element("th", `Local passage fragments (${activeOperation().label}) · ${$("corridor").value || "all corridors"}`);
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
  selected = periods().find(event => event.id === $("event").value);
  comparison = periods().find(event => event.id === $("compare-event").value);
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
    $("local-cells").disabled = false;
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
  data = StormMetrics.connectWindows(catalog);
  $("workspace").hidden = false;
  configureMap(roads, boundary, wards);
  data.references.forEach((ref, i) => $("reference").add(new Option(ref.name, i)));
  function populatePeriods() {
    const days = $("period-mode").value === "days";
    const first = selected?.start.slice(0, 10), second = comparison?.start.slice(0, 10);
    for (const id of ["event", "compare-event"]) {
      $(id).replaceChildren();
      for (const period of periods()) $(id).add(new Option(days ? period.id : eventLabel(period), period.id));
    }
    $("period-label").textContent = days ? "Calendar day" : "Storm window";
    $("event").value = days ? first || data.days[0].id : "2026-01-14-13";
    $("compare-event").value = days ? second || data.days[1].id : "2026-01-24-22";
  }
  populatePeriods();
  for (const band of roadBands.slice().reverse()) {
    const entry = element("span", band.label);
    entry.style.borderColor = band.color;
    $("road-key").append(entry);
  }
  $("period-mode").onchange = () => { populatePeriods(); selectEvents(); };
  $("corridor").add(new Option("All evidence corridors", ""));
  for (const { road_name: name } of data.corridors) $("corridor").add(new Option(name, name));
  $("event").onchange = selectEvents;
  $("compare-event").onchange = () => {
    comparison = periods().find(event => event.id === $("compare-event").value);
    renderComparison();
    renderChart();
    renderHour(hourIndex);
  };
  $("clock").onchange = () => { renderComparison(); renderChart(); renderHour(hourIndex); };
  $("corridor").onchange = () => { renderCorridor(true); renderComparison(); renderHour(hourIndex); };
  $("roads").onchange = () => { renderCorridor(); renderHour(hourIndex); };
  $("operation").onchange = () => { renderComparison(); renderChart(); renderHour(hourIndex); };
  $("weather-variable").onchange = () => { renderChart(); renderHour(hourIndex); };
  $("reference").onchange = () => {
    const [lon, lat] = data.references[activeReference()].centre;
    if (!map.getBounds().contains([lat, lon])) $("fit").onclick();
    renderChart();
    renderHour(hourIndex);
  };
  for (const id of ["weather-layer", "city", "cells", "local-paths", "local-cells"]) {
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
    $("local-cells").disabled = true;
    $("local-cells").checked = false;
    $("local-paths").checked = false;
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
