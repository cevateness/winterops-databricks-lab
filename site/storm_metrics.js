/* Shared calculations for the event panels, timeline and public CSV. */
(function (root) {
  "use strict";

  // Weather-defined windows and calendar days reference the same source-local hours.
  function connectWindows(catalog) {
    if (catalog.schema === 2) return catalog;
    if (catalog.schema !== 3) throw new Error("Unsupported storm catalog version");
    const hours = catalog.days.flatMap(day => day.rows);
    const boundaries = new Map(hours.map((row, index) => [row.hour, index]));
    if (boundaries.size !== hours.length) throw new Error("Duplicate source-local hour");
    boundaries.set(catalog.days[catalog.days.length - 1].end, hours.length);
    const events = catalog.events.map(event => {
      const start = boundaries.get(event.start), end = boundaries.get(event.end);
      if (start === undefined || end === undefined || end <= start) throw new Error("Invalid storm bounds");
      return { ...event, rows: hours.slice(start, end) };
    });
    return { ...catalog, events };
  }

  function summary(rows, clock) {
    const recorded = rows.filter(row => row.observations !== null);
    const snow = rows.map(row => row.weather[clock][0][0]);
    const sum = (values, key) => values.reduce((total, row) => total + row[key], 0);
    const observations = recorded.length ? sum(recorded, "observations") : null;
    const peak = recorded.reduce((best, row) =>
      best === null || row.observations > best.observations ? row : best, null);
    return {
      hours: rows.length, recorded: recorded.length, observations, peak,
      perRecordedHour: recorded.length ? observations / recorded.length : null,
      plowShare: observations ? sum(recorded, "plow") / observations : null,
      spreaderShare: observations ? sum(recorded, "spreader") / observations : null,
      snowfall: snow.every(Number.isFinite) ? snow.reduce((total, value) => total + value, 0) : null,
    };
  }

  function csv(events, clock) {
    const header = ["event_id", "source_local_hour", "weather_clock_hypothesis", "telemetry_status",
      "city_observations", "plow_active_observations", "spreader_active_observations",
      "windsor_snowfall_cm", "windsor_precipitation_mm", "windsor_temperature_c",
      "north_snowfall_cm", "north_precipitation_mm", "north_temperature_c"];
    const rows = events.flatMap(event => event.rows.map(row => [
      event.id, row.hour, clock, row.observations === null ? "UNKNOWN" : "RECORDED",
      row.observations, row.plow, row.spreader, ...row.weather[clock].flat(),
    ]));
    return [header, ...rows].map(row => row.join(",")).join("\r\n") + "\r\n";
  }

  function extremeIndex(rows, read, lowest = false) {
    let best = -1;
    for (let i = 0; i < rows.length; i++) {
      const value = read(rows[i]);
      if (!Number.isFinite(value)) continue;
      if (best < 0 || (lowest ? value < read(rows[best]) : value > read(rows[best]))) best = i;
    }
    return best;
  }

  const api = { connectWindows, summary, csv, extremeIndex };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.StormMetrics = api;
})(globalThis);
