# WinterOps Storm Review

Storm Review is the map-first website for historical BI. It builds on V3.1 and opens with the January 14–15 and January 24–25 Windsor snow windows. Explore 14 historical snowfall windows or all 49 calendar days from January 5 through February 22. The 1,176 source-local hours contain 447 hours with telemetry and 729 hours of unknown activity. Each of the seven weekly totals reconciles independently. Phase 2 is the active workstream. Historical descriptive BI comes before forecast evaluation and decision support.

## Review the site

For a server-free review, download **winterops-offline-map** from the **Storm review website** GitHub Actions run, extract the ZIP and open **WinterOps.html** in Chrome or Edge. It includes the street geometry, hourly public aggregates, and two cached weather references. The file works with the network disconnected.

The same run contains the `winterops-storm-review` static site artifact. Unzip the artifact and use a static server. With Python, run `python -m http.server 8000 --bind 127.0.0.1 --directory <unpacked-directory>` and open `http://127.0.0.1:8000/`. To build from this checkout, run `python scripts/build_storm_site.py --output dist/storm --offline-html dist/download/WinterOps.html` and serve `dist/storm` the same way. The build uses the checked-in public inputs, including cached weather. It needs Python 3.10+ and timezone data (install the project on Windows for its `tzdata` dependency).

- Select a storm, step an hour or use Play, and compare snowfall, precipitation, and temperature at the two returned ERA5 reference centres. Click **Weather region** and select either blue map label to chart that reference. The clock and weather variable update the selected series. **City streets** restores the street view. Select **Plow active** or **Spreader active** to update the map symbol, timeline and private cell/fragment layers. **Highlights in this window** jumps to the earliest recorded equipment maximum and the snowiest, wettest or coldest sampled hour for the selected reference. Ties use the first source-local hour. Comparison controls sit beside the comparison table. Reference, clock and layer controls live under **Layers & clock**. A recorded zero differs from an hour with no telemetry.
- Select a corridor from the list or click one of the top 24 evidence corridors on the road map. Width and shade encode pooled candidate fragments in bands below 500, 500–999 and at least 1,000, across all equipment states. The public corridor count pools all seven weeks. Weekly cells retain their published 0.25° spatial and source-week grain.
- Optionally open the existing verified V3.1 gzip from the private replay package. The browser checks its byte count, SHA-256, source versions and totals. Enable **Local hourly cells** to inspect equipment-filtered 0.005° counts. Cells cover the full source geography even when a corridor is selected. This replay adds supported movement intervals for the current hour and corridor, deduplicated candidate-fragment counts for the two selected windows, and the activity-matched weather centres where available. File bytes and derived local view data stay in memory and out of the site artifact and CSV. Unload clears the UI and releases the in-memory data.
- Compare storm totals, reporting rates per recorded hour, equipment flag shares and missing hours. Neither an identifier nor a complete vehicle route is a reporting unit in the public viewer. The named roads are the road reference, and official historical maintenance-route assignments require a dated source.

## How the map manages data

| Layer | Evidence grain | Update rule |
| --- | --- | --- |
| Streets and wards | Reference geometry | Draw the street network as one multipart background. Named corridor overlays retain separate original lines. A road click selects pooled seven-week evidence. |
| Public activity cells | Source week, 0.25° cell | Replace the displayed geometry on week changes. Visibility and hourly equipment filters preserve the published grain. |
| Fixed weather and city symbol | Reference and hour, or source-wide hour | Update values on three persistent markers. Reference or clock changes update weather. An open city popup follows playback. |
| Private paths and local cells | Selected source hour and equipment flags | The local renderer filters supported intervals to the viewport before applying its 1,000-interval drawing cap. Panning updates the displayed count. Cells include the full source geography and its fringe. |
| Local corridor list | Overlapping candidate fragment, named corridor and hour | Rank the three leading mapped public corridor names for the current equipment filter. Clicking an entry focuses the map. A fragment crossing an hour boundary may appear in both frames. |

Calendar days own the hourly data in the public file. Storms store half-open source-local bounds and reuse the same hourly objects. A geometry regression compares every street name, line and vertex against the unmodified road source. The map projection omits unused source columns and keeps each segment separate.

The City of Calgary's map distinguishes road-condition layers from equipment locations. Environment and Climate Change Canada pairs timed playback with location inspection and explicit missing coverage. These informed the layer labels, on-map controls and missing-data treatment. Windsor weather remains hourly ERA5 at returned grid centres. Static and frequently changing layers have separate update paths, a pattern also described in the Mapbox performance guide. [Calgary](https://www.cocnmp.com/snic/) · [Canadian weather maps](https://www.canada.ca/en/environment-climate-change/services/weather-general-tools-resources/weather-webmapping.html) · [Mapbox](https://docs.mapbox.com/help/troubleshooting/mapbox-gl-js-performance/)

In Chromium, the default public view went from 6,986 Leaflet paths to 36. The public streets file fell from 1,828,065 to 789,981 uncompressed bytes. Advancing through all 18 steps of the January 14 window with weekly cells visible previously created 54 markers and 126 rectangles. The revised viewer created zero of each after the first frame.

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

The browser regression in `tests/storm_browser.py` covers both the served site and a disconnected mobile-width browser opening the standalone file. It can also exercise the original private archive after extracting its verified `winterops-v31-local.json.gz` locally. At January 14 14:00 the historical source-wide count was 2,015. The local cells reconciled to 1,137 plow-active and 1,465 spreader-active observations when the flag was switched. Both flags can occur in one observation. The north-reference temperature at that source hour was −2.0 °C under the Toronto interpretation and 2.8 °C under the UTC sensitivity case.

## GitHub Pages

The workflow builds and validates the public asset bundle on PRs and main. For the public URL, a repository maintainer enables **Settings → Pages → Build and deployment → GitHub Actions**. Merging the reviewed code to `main` builds and deploys the site automatically. If Pages is enabled afterward, run **Storm review website → Run workflow** on `main`. The deploy job publishes the allowlisted artifact using the Pages environment. The build requires no Databricks connection, private replay or network weather calls. Pull requests produce review artifacts. Only `main` can publish the site.

Before moving to predictive BI, agree on a measurable target, the time at which it would be predicted, historical forecast availability, and an event-separated evaluation set. After that, a decision study needs independently supported capacity, operating rules and service objectives.
