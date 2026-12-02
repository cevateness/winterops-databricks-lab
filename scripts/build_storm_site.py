"""Build the GitHub Pages artifact from allowlisted public inputs only."""
import argparse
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
    "dashboard/context/roads.geojson": "roads.geojson",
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
    events = []
    for event in results["weather"]["weather_defined_events"]:
        if (event["reference_id"], event["timezone_hypothesis"]) != ("windsor_centre", TORONTO):
            continue
        start = datetime.fromisoformat(event["start_source_local"])
        rows = []
        for offset in range(event["hours"]):
            hour = (start + timedelta(hours=offset)).isoformat(" ")
            record = by_hour.get(hour)
            week = next(i for i, w in enumerate(weeks) if
                        w["source_week_start"] <= hour[:10] < w["source_week_end_exclusive"])
            rows.append({
                "hour": hour, "week": week,
                "observations": record["observation_count"] if record else None,
                "plow": record["plow_active_observations"] if record else None,
                "spreader": record["spreader_active_observations"] if record else None,
                "weather": {
                    zone: [weather[hour, ref["reference_id"], zone] for ref in references]
                    for zone in ZONE_NAMES
                },
            })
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
            "edge": event["boundary_context_incomplete"], "rows": rows,
        })
    return {
        "schema": 1, "events": events, "weeks": weeks,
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


def build(output):
    output.mkdir(parents=True, exist_ok=True)
    for source, target in ASSETS.items():
        copyfile(ROOT / source, output / target)
    (output / "storm-data.json").write_text(
        json.dumps(public_data(), separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    build(parser.parse_args().output)
