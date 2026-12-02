"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const metrics = require("../site/storm_metrics.js");

const output = process.argv[2];
if (!output) throw new Error("Pass the built site directory");
const data = JSON.parse(fs.readFileSync(path.join(output, "storm-data.json"), "utf8"));
assert.deepEqual(fs.readdirSync(output).sort(), [
  "LICENSE.leaflet", "boundary.geojson", "geospatial_core.js", "index.html",
  "leaflet.css", "leaflet.js", "roads.geojson", "storm-data.json", "storm.css",
  "storm.js", "storm_metrics.js", "wards.geojson",
]);
assert.equal(data.weeks.reduce((total, w) => total + w.total, 0), 338746);
assert.equal(data.events.length, 14);
assert.equal(data.references.length, 2);
assert(data.weeks.every(w => w.cells.every(([, count]) => count >= 20)));
assert(data.corridors.every(c => c.passage_candidates >= 20 && c.source_weeks_present >= 4));
for (const event of data.events) {
  for (const row of event.rows) {
    assert.deepEqual(Object.keys(row).sort(), ["hour", "observations", "plow", "spreader", "weather", "week"]);
    assert.deepEqual(Object.keys(row.weather).sort(), ["America/Toronto", "UTC"]);
    assert(row.weather["America/Toronto"].every(sample => sample.length === 3));
    if (row.observations === null) assert(row.plow === null && row.spreader === null);
  }
}
const first = data.events.find(e => e.id === "2026-01-14-13");
const second = data.events.find(e => e.id === "2026-01-24-22");
const a = metrics.summary(first.rows, "America/Toronto");
const b = metrics.summary(second.rows, "America/Toronto");
assert.equal(a.observations, 52089);
assert.equal(a.recorded, 19);
assert.equal(a.hours, 19);
assert(Math.abs(a.snowfall - 4.13) < 1e-9);
assert.equal(b.observations, 39036);
assert.equal(b.recorded, 18);
assert.equal(b.hours, 21);
assert.equal(b.perRecordedHour, 39036 / 18);
assert(Math.abs(b.snowfall - 7.63) < 1e-9);
assert.equal(metrics.summary(second.rows, "UTC").observations, b.observations);
assert.notEqual(metrics.summary(second.rows, "UTC").snowfall, b.snowfall);
const missing = second.rows.find(row => row.observations === null);
assert.equal(metrics.summary([missing], "UTC").perRecordedHour, null);
const csv = metrics.csv([first, second], "America/Toronto").trim().split("\r\n");
assert.equal(csv.length, 41);
assert.equal(csv.filter(line => line.includes(",UNKNOWN,,,,")).length, 3);
assert(csv.every(line => line.split(",").length === 13));
assert(!csv.join("").includes(data.weeks[0].processing_key));
console.log("Verified public asset boundary, 14 events, weather alignment, two storm totals and CSV missingness.");

const allHours = data.days.flatMap(day => day.rows);
assert.equal(data.days.length, 49);
assert(data.days.every(day => day.rows.length === 24));
assert.equal(new Set(allHours.map(row => row.hour)).size, 1176);
assert.equal(allHours.filter(row => row.observations === null).length, 729);
assert.equal(allHours.reduce((n, row) => n + (row.observations ?? 0), 0), 338746);
const indexed = new Map(allHours.map(row => [row.hour, row]));
for (const event of data.events) {
  for (const row of event.rows) assert.deepEqual(row, indexed.get(row.hour));
}
assert(allHours.every(row => Object.keys(row).sort().join() === "hour,observations,plow,spreader,weather,week"));
