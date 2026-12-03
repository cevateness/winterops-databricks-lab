"""Replay real public map interactions; optionally check the pinned private gzip locally."""
import argparse
from collections import Counter
import gzip
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def exercise(page, url, private=None):
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request.url))
    page.goto(url)
    expect(page.locator("#kpi-count")).to_have_text("52,089")
    page.locator("#next").click()
    page.select_option("#operation", "plow")
    expect(page.locator(".ops-label b")).to_have_text("1,137")
    page.locator(".ops-label b").click()
    expect(page.locator(".leaflet-popup")).to_contain_text("1,465 spreader-active")
    page.locator("#next").click()
    expect(page.locator(".leaflet-popup")).to_contain_text("01-14 15:00")
    page.locator("#prev").click()
    expect(page.locator(".leaflet-popup")).to_contain_text("01-14 14:00")
    page.locator(".leaflet-popup-close-button").click()
    page.select_option("#weather-variable", "2")
    page.locator("#fit").click()
    page.locator('.wx-pin[aria-label^="Regional north"]').click()
    expect(page.locator("#reference")).to_have_value("1")
    expect(page.locator(".wx-label.focused b")).to_have_text("-2 °C")
    expect(page.locator("#chart [aria-current=true]")).to_have_attribute(
        "aria-label", "01-14 14:00 · Temperature -2 °C · 1,137 plow-active observations")
    page.locator("#layer-menu summary").click()
    page.select_option("#clock", "UTC")
    expect(page.locator(".wx-label.focused b")).to_have_text("2.8 °C")
    expect(page.locator(".ops-label b")).to_have_text("1,137")
    page.check("#cells")
    pinned = page.locator(".wx-pin").first.element_handle()
    weekly = page.evaluate_handle("layers.weeklyCells.getLayers()[0]")
    page.locator("#next").click()
    assert pinned.evaluate("node => node.isConnected")
    assert weekly.evaluate("layer => layers.weeklyCells.hasLayer(layer)")
    page.locator("#prev").click()
    page.uncheck("#weather-layer")
    expect(page.locator(".wx-pin")).to_have_count(0)
    page.check("#weather-layer")
    page.select_option("#clock", "America/Toronto")
    if private:
        with gzip.open(private, "rt", encoding="utf-8") as stream:
            evidence = json.load(stream)["evidence31"]
        before = len(requests)
        page.locator("#private-menu summary").click()
        page.set_input_files("#local-file", private.resolve())
        expect(page.locator("#local-status")).to_have_text("Verified local replay loaded.", timeout=60000)
        page.check("#local-cells")
        expect(page.locator("#local-detail")).to_contain_text("1,137 plow-active observations")
        expect(page.locator("#local-detail")).to_contain_text("4 matched weather centres")
        page.select_option("#operation", "spreader")
        expect(page.locator("#local-detail")).to_contain_text("1,465 spreader-active observations")
        ranked = page.locator("#road-ranking button")
        expect(ranked).to_have_count(3)
        published = set(page.locator("#corridor option").all_text_contents())
        counts = Counter(evidence["road_names"][p[1]] for p in evidence["passages"]
                         if p[0] == 1 and p[2] < "2026-01-14 15:00:00" and p[3] > "2026-01-14 14:00:00"
                         and p[6] in ("spreader_only", "both") and evidence["road_names"][p[1]] in published)
        assert [int(label.split(" · ")[-1]) for label in ranked.all_text_contents()] == sorted(counts.values(), reverse=True)[:3]
        name = ranked.first.inner_text().split(" · ")[0]
        assert counts[name] == max(counts.values())
        ranked.first.click()
        expect(page.locator("#corridor")).to_have_value(name)
        expect(page.locator("#drawn-paths")).to_contain_text("in this map view")
        page.select_option("#corridor", value="DOUGALL AVE")
        expect(page.locator("#local-detail")).to_contain_text("selected corridor")
        page.uncheck("#local-paths")
        expect(page.locator("#local-detail")).to_contain_text("across")
        page.locator("#unload").click()
        expect(page.locator("#local-cells")).to_be_disabled()
        expect(page.locator("#local-detail")).to_be_hidden()
        expect(page.locator("#road-ranking li")).to_have_count(0)
        expect(page.locator("#drawn-paths")).to_be_empty()
        assert not requests[before:], "Private view made a network request"
    page.locator("#weather-peak").click()
    expect(page.locator("#map-time")).to_contain_text(page.locator("#weather-peak").inner_text().split(" · ")[-1])
    page.select_option("#period-mode", "days")
    expect(page.locator("#event option")).to_have_count(49)
    page.select_option("#event", "2026-02-09")
    expect(page.locator("#kpi-count")).to_have_text("541")
    assert not weekly.evaluate("layer => layers.weeklyCells.hasLayer(layer)")
    expect(page.locator("#legend")).to_contain_text("2026-02-09")
    page.select_option("#operation", "spreader")
    page.locator("#peak").click()
    expect(page.locator(".ops-label b")).to_have_text("0")
    expect(page.locator("#map-time")).to_contain_text("03:00")
    page.select_option("#event", "2026-01-24")
    expect(page.locator("#chart .missing")).to_have_count(24)
    expect(page.locator("#peak")).to_be_disabled()
    expect(page.locator(".ops-label b")).to_have_text("Unknown")
    page.locator("#play").click()
    expect(page.locator("#map-time")).to_contain_text("01:00")
    page.locator("#play").click()
    assert not errors, errors
    if url.startswith("file:"):
        assert requests == [url], "Offline map requested an external resource"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    parser.add_argument("--offline-html", type=Path)
    parser.add_argument("--private", type=Path)
    parser.add_argument("--browser", help="Chrome or Chromium executable")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=args.site)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=args.browser)
                page = browser.new_page(viewport={"width": 1350, "height": 850})
                exercise(page, f"http://127.0.0.1:{server.server_port}/", args.private)
                if args.offline_html:
                    offline = browser.new_page(viewport={"width": 390, "height": 844}, offline=True)
                    exercise(offline, args.offline_html.resolve().as_uri())
                browser.close()
        finally:
            server.shutdown()
    print("Browser replay passed for selected map layers, clocks, calendar, and unknown telemetry.")


if __name__ == "__main__":
    main()
