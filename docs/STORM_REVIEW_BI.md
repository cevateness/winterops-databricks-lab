# WinterOps Storm Review

Storm Review is the map-first website for historical BI. It builds on V3.1 and opens with the January 14–15 and January 24–25 Windsor snow windows. The full catalog contains 14 historical snowfall windows over seven source weeks. Phase 2 is the active workstream. Historical descriptive BI comes before forecast evaluation and decision support.

## Review the site

The **Storm review website** GitHub Actions run contains the `winterops-storm-review` static site artifact. Unzip the artifact and use a static server. With Python, run `python -m http.server 8000 --bind 127.0.0.1 --directory <unpacked-directory>` and open `http://127.0.0.1:8000/`. To build from this checkout, run `python scripts/build_storm_site.py --output dist/storm` and serve `dist/storm` the same way. The build uses the checked-in public inputs, including cached weather. It needs Python 3.10+ and timezone data (install the project on Windows for its `tzdata` dependency).

- Select a storm, step an hour or use Play, and compare snowfall, precipitation, and temperature at the two returned ERA5 reference centres. Use **Fit city & weather** to include the regional north marker.
- Select a corridor from the list or click one of the top evidence corridors on the road map. The public corridor count pools all seven weeks. Weekly cells retain their published 0.25° spatial and source-week grain.
- Optionally open the existing verified V3.1 gzip from the private replay package. The browser checks its byte count, SHA-256, source versions and totals. This adds supported movement intervals for the current hour and corridor, deduplicated candidate-fragment counts for the two selected windows, and the activity-matched weather centres where available. File bytes and derived local view data stay in memory and out of the site artifact and CSV. Unload clears the UI and releases the in-memory data.
- Compare storm totals, reporting rates per recorded hour, equipment flag shares and missing hours. Neither an identifier nor a complete vehicle route is a reporting unit in the public viewer. The named roads are the road reference, and official historical maintenance-route assignments require a dated source.

## Use the CSV in a sheet

Use **Download hourly CSV** and import the resulting UTF-8 CSV into Excel or Sheets. It has one row per event and source-local hour, with one explicit weather clock hypothesis per export. Use `event_id` as a filter and `source_local_hour` as the x-axis. Plot Windsor snowfall alongside city observations, with separate units and gaps shown for blank activity fields. For a PivotTable, group by event and compute the sum of snowfall, the sum of recorded observations, and a count of recorded-hour statuses. Divide the observation total by recorded hours. Divide plow and spreader counts by observations separately because their states can overlap. Preserve the `UNKNOWN` rows for coverage comparisons. Local corridor and path detail stay outside the export.

## Snapshot and interpretation

| Metric | January 14–15 | January 24–25 |
| --- | ---: | ---: |
| Windsor reference snowfall under Toronto | 4.13 cm | 7.63 cm |
| Hours with recorded telemetry | 19 / 19 | 18 / 21 |
| Recorded observations | 52,089 | 39,036 |
| Observations per recorded hour | 2,741.53 | 2,168.67 |

The smaller snowfall window had the higher observed reporting intensity. This is a descriptive comparison between two windows. Reporting cadence, fleet participation, missing coverage, and equipment flags limit operational interpretation. The UTC switch changes reference weather on the same source-local windows, while preserving the record counts. The map indicates weather grid centres and values, without interpolating a surface. The registered road evidence measures movement support. Service completion, capacity and dispatch require independent operational sources.

Evidence and rules come from [the V3.1 guide](ROAD_EVIDENCE_V31.md), [executed results](ROAD_EVIDENCE_V31_RESULTS.json) and [the source/outcome review](ROAD_EVIDENCE_V31_SOURCES_OUTCOMES.md). Windsor Open Data attribution and Open-Meteo / ERA5 credit appear on the site.

## Verification

Browser review exercised storm selection, stepping, UTC sensitivity, weather units, the weekly map layer, a named corridor, CSV download and missing telemetry. The real private replay yielded 271 and 237 Dougall Avenue candidate fragments overlapping the two default windows. At January 14 14:00 it showed 12 supported intervals on Dougall and four activity-matched weather centres across the hour. Unloading removed the local comparison and map layers.

## GitHub Pages

The workflow builds and validates the public asset bundle on PRs and main. For the public URL, a repository maintainer enables **Settings → Pages → Build and deployment → GitHub Actions**. After the code is merged, dispatch **Storm review website** on `main`. The deploy job publishes the allowlisted artifact using the Pages environment. The build requires no Databricks connection, private replay or network weather calls. The Pages workflow runs manually for deployment and has no schedule.

Before moving to predictive BI, agree on a measurable target, the time at which it would be predicted, historical forecast availability, and an event-separated evaluation set. After that, a decision study needs independently supported capacity, operating rules and service objectives.
