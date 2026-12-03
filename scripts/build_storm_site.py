"""Build the GitHub Pages artifact from allowlisted public inputs only."""
import argparse
from base64 import b64encode
from hashlib import sha256
from html import escape
from datetime import datetime, timedelta
import json
from pathlib import Path
from shutil import copyfile
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from winterops.weather_exposure import exposure_calendar, load_references

FIELDS = ("snowfall_activity_hour_cm", "precipitation_activity_hour_mm", "temperature_2m_c")
TORONTO = "America/Toronto"
ZONE_NAMES = (TORONTO, "UTC")
ASSETS = {
    "site/index.html": "index.html",
    "site/storm.css": "storm.css",
    "site/storm.js": "storm.js",
    "site/storm_metrics.js": "storm_metrics.js",
    "dashboard/geospatial_core.js": "geospatial_core.js",
    "dashboard/vendor/leaflet.js": "leaflet.js",
    "dashboard/vendor/leaflet.css": "leaflet.css",
    "dashboard/vendor/LICENSE.leaflet": "LICENSE.leaflet",
    "dashboard/context/boundary.geojson": "boundary.geojson",
    "dashboard/context/wards.geojson": "wards.geojson",
}


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def public_data():
    results = read_json("docs/ROAD_EVIDENCE_V31_RESULTS.json")
    baseline = read_json("dashboard/geospatial.json")
    receipt = read_json("docs/ROAD_EVIDENCE_V31_EXECUTION.json")
    facts, references, _ = load_references(ROOT / "data/weather_reference")
    activity = results["source_hour_activity"]
    calendar = exposure_calendar(facts, references, activity, [])
    weather = {
        (r["source_local_hour"], r["reference_id"], r["timezone_hypothesis"]):
            [r[field] for field in FIELDS] for r in calendar
    }
    by_hour = {r["source_local_naive_hour"]: r for r in activity}
    weeks = []
    for scope in baseline["scopes"]:
        key = scope["processing_key"]
        weekly = next(r for r in baseline["weekly"] if r["processing_key"] == key)
        cells = [
            [c["spatial_bin"], c["observation_count"]]
            for c in baseline["cells"]
            if c["processing_key"] == key and c["observation_count"] >= 20
        ]
        weeks.append({
            "processing_key": key, "source_file_sha256": scope["source_file_sha256"],
            "source_week_start": scope["source_week_start"],
            "source_week_end_exclusive": scope["source_week_end_exclusive"],
            "total": weekly["observation_count"], "cells": cells,
        })
    # Use the exposure calendar as the spine so quiet days retain every clock hour.
    hours = {}
    days = []
    for week, scope in enumerate(weeks):
        day = datetime.fromisoformat(scope["source_week_start"])
        stop = datetime.fromisoformat(scope["source_week_end_exclusive"])
        week_total = 0
        while day < stop:
            rows = []
            for offset in range(24):
                hour = (day + timedelta(hours=offset)).isoformat(" ")
                record = by_hour.get(hour)
                if record and record["processing_key"] != scope["processing_key"]:
                    raise ValueError("Activity hour belongs to a different source version")
                row = {
                    "hour": hour, "week": week,
                    "observations": record["observation_count"] if record else None,
                    "plow": record["plow_active_observations"] if record else None,
                    "spreader": record["spreader_active_observations"] if record else None,
                    "weather": {
                        zone: [weather[hour, ref["reference_id"], zone] for ref in references]
                        for zone in ZONE_NAMES
                    },
                }
                rows.append(row)
                hours[hour] = row
                week_total += row["observations"] or 0
            tomorrow = day + timedelta(days=1)
            days.append({"id": day.date().isoformat(), "start": rows[0]["hour"],
                         "end": tomorrow.isoformat(" "), "rows": rows})
            day = tomorrow
        if week_total != scope["total"]:
            raise ValueError("Daily playback differs from validated weekly observations")

    events = []
    for event in results["weather"]["weather_defined_events"]:
        if (event["reference_id"], event["timezone_hypothesis"]) != ("windsor_centre", TORONTO):
            continue
        start = datetime.fromisoformat(event["start_source_local"])
        rows = [hours[(start + timedelta(hours=i)).isoformat(" ")] for i in range(event["hours"])]
        if (start + timedelta(hours=len(rows))).isoformat(" ") != event["end_source_local_exclusive"]:
            raise ValueError("Event hour range differs from V3.1")
        if sum(r["observations"] is not None for r in rows) != event["recorded_hours"]:
            raise ValueError("Event telemetry coverage differs from V3.1")
        calculated_snow = sum(r["weather"][TORONTO][0][0] for r in rows)
        if abs(calculated_snow - event["snowfall_cm"]) > 1e-9:
            raise ValueError("Event snowfall differs from V3.1")
        events.append({
            "id": start.strftime("%Y-%m-%d-%H"), "start": event["start_source_local"],
            "end": event["end_source_local_exclusive"],
            "edge": event["boundary_context_incomplete"],
        })
    return {
        "schema": 3, "days": days, "events": events, "weeks": weeks,
        "references": [
            {"name": name, "centre": ref["returned_centre_lon_lat"]}
            for name, ref in zip(("Windsor reference", "Regional north reference"), references, strict=True)
        ],
        "corridors": [
            {k: c[k] for k in ("road_name", "passage_candidates", "supported_intervals", "source_weeks_present")}
            for c in results["pooled_corridors"]
        ],
        "private_pin": {"sha256": receipt["private_payload_sha256"], "bytes": receipt["private_payload_bytes"]},
    }


def display_streets():
    """One multipart geometry per street name. Each original line stays separate."""
    lines_by_name = {}
    for feature in read_json("dashboard/context/roads.geojson")["features"]:
        geometry = feature["geometry"]
        if geometry["type"] != "LineString":
            raise ValueError("Unexpected reference street geometry")
        name = feature["properties"]["street_name"]
        lines_by_name.setdefault(name, []).append(geometry["coordinates"])
    return {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"street_name": name},
             "geometry": {"type": "MultiLineString", "coordinates": lines}}
            for name, lines in lines_by_name.items()
        ],
    }


def build(output):
    output.mkdir(parents=True, exist_ok=True)
    for source, target in ASSETS.items():
        copyfile(ROOT / source, output / target)
    for filename, content in (("roads.geojson", display_streets()), ("storm-data.json", public_data())):
        (output / filename).write_text(
            json.dumps(content, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8"
        )


def build_offline(output, destination):
    """Package the same public site for opening directly from a GitHub artifact."""
    html = (output / "index.html").read_text(encoding="utf-8")
    for filename in ("leaflet.css", "storm.css"):
        css = (output / filename).read_text(encoding="utf-8")
        html = html.replace(f'<link rel="stylesheet" href="{filename}">', f"<style>{css}</style>")
    license_text = escape((output / "LICENSE.leaflet").read_text(encoding="utf-8"))
    embedded = [f'<template id="leaflet-license">{license_text}</template>']
    for filename in ("storm-data.json", "roads.geojson", "boundary.geojson", "wards.geojson"):
        source = (output / filename).read_text(encoding="utf-8").replace("<", r"\u003c")
        embedded.append(f'<script id="embedded-{filename}" type="application/json">{source}</script>')
    hashes = []
    for filename in ("leaflet.js", "geospatial_core.js", "storm_metrics.js", "storm.js"):
        js = (output / filename).read_text(encoding="utf-8")
        if "</script" in js.lower():
            raise ValueError(f"Cannot inline script end tag in {filename}")
        hashes.append("'sha256-" + b64encode(sha256(js.encode()).digest()).decode() + "'")
        html = html.replace(f'<script defer src="{filename}"></script>', "")
        embedded.append(f"<script>{js}</script>")
    html = html.replace("script-src 'self'", "script-src " + " ".join(hashes))
    html = html.replace("connect-src 'self'", "connect-src 'none'")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(html.replace("</body>", "\n".join(embedded) + "\n</body>"), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--offline-html", type=Path, help="Optional double-clickable public review file")
    args = parser.parse_args()
    build(args.output)
    if args.offline_html:
        build_offline(args.output, args.offline_html)
