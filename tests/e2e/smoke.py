"""Browser smoke test. Run: uvx --from playwright python tests/e2e/smoke.py
Serves the repo on a free localhost port, stubs every outside host, freezes the clock, prints PASS/FAIL per check."""
import datetime
import functools
import http.server
import json
import pathlib
import re
import sys
import threading
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIX = pathlib.Path(__file__).resolve().parent / "fixtures"
NOW = "2027-04-13T19:00:00Z"  # 2027-04-13 12:00 America/Los_Angeles
TODAY = datetime.date(2027, 4, 13)
SEED = {
    "version": 1,
    "location": {"lat": 38.4, "lon": -122.8, "label": "Near Sebastopol", "timezone": "America/Los_Angeles"},
    "groups": [
        {"id": "apples", "name": "Apples", "crop": "apple", "firstBloom": "2027-04-01", "petalFall": None},
        {"id": "pears", "name": "Pears", "crop": "pear", "firstBloom": None, "petalFall": None},
    ],
    "selectedGroupId": "apples",
    "overrides": {},
}
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000" "1f15c4890000000d49444154789c63f8cfc0f01f0005000201" "a1d1f2b50000000049454e44ae426082")
# (max F, min F, rain in): warm dry days (High), a drizzly day (Infection), a cool day, then repeat.
PATTERN = [(78, 52, 0), (80, 54, 0), (82, 55, 0), (76, 56, 0.15), (70, 50, 0.02), (64, 45, 0), (79, 53, 0)]
ALLOWED = {"api.open-meteo.com", "historical-forecast-api.open-meteo.com", "geocoding-api.open-meteo.com", "tile.openstreetmap.org"}
CORS = {"Access-Control-Allow-Origin": "*"}

results = []
hosts = set()


def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if (detail and not ok) else ""))


def fake_weather(route):
    """Build the daily range the request asks for, from its query string."""
    q = parse_qs(urlparse(route.request.url).query)
    if "past_days" in q:
        n_back, n_fwd = int(q["past_days"][0]), int(q["forecast_days"][0])
        start, n = TODAY - datetime.timedelta(days=n_back), n_back + n_fwd
    else:
        start = datetime.date.fromisoformat(q["start_date"][0])
        n = (datetime.date.fromisoformat(q["end_date"][0]) - start).days + 1
    days = [start + datetime.timedelta(days=i) for i in range(n)]
    cols = [PATTERN[(d - datetime.date(2027, 3, 1)).days % len(PATTERN)] for d in days]
    body = {
        "latitude": 38.4, "longitude": -122.8, "elevation": 120.0, "timezone": "America/Los_Angeles",
        "daily": {"time": [d.isoformat() for d in days], "temperature_2m_max": [c[0] for c in cols],
                  "temperature_2m_min": [c[1] for c in cols], "precipitation_sum": [c[2] for c in cols]},
    }
    route.fulfill(status=200, content_type="application/json", body=json.dumps(body), headers=CORS)


def new_ctx(browser, weather=fake_weather, **kw):
    kw.setdefault("viewport", {"width": 390, "height": 844})
    ctx = browser.new_context(**kw)
    ctx.route(re.compile(r"https://(api|historical-forecast-api)\.open-meteo\.com/.*"), weather)
    ctx.route(re.compile(r"https://geocoding-api\.open-meteo\.com/.*"),
              lambda r: r.fulfill(status=200, content_type="application/json", body=(FIX / "geocode.json").read_text(), headers=CORS))
    ctx.route(re.compile(r"https://tile\.openstreetmap\.org/.*"), lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))
    ctx.on("request", lambda req: hosts.add(urlparse(req.url).netloc))
    return ctx


def seeded(ctx, seed=SEED):
    ctx.add_init_script(f"if (!localStorage.getItem('fbf.settings')) localStorage.setItem('fbf.settings', {json.dumps(json.dumps(seed))});")
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat(NOW.replace("Z", "+00:00")))
    return page


def watch(page):
    errs = []
    page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    return errs


def width(page):
    return page.evaluate("document.documentElement.scrollWidth")


def main():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k):
            pass

    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}/"

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # 1 + 2 + 3: Today, sizes, Day view
        ctx = new_ctx(browser)
        page = seeded(ctx)
        errs = watch(page)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        card = page.inner_text("#todayCard")
        check("1 Today shows a rating word", any(w in card for w in ("Low", "Moderate", "High risk", "Infection risk", "No blossoms")), card)
        check("1 Today shows four checks", page.locator("#todayCard .checks li").count() == 4)
        check("1 header names the spot and group", page.inner_text("#where") == "Near Sebastopol · your apples", page.inner_text("#where"))

        check("2 no horizontal scroll at 390", width(page) <= 390, width(page))
        small = []
        for sel in ("button, a, input, select",):
            for el in page.locator(f".tabs {sel}, #todayCard {sel}, #groupPick {sel}, #nextRows {sel}").all():
                if el.is_visible():
                    h = el.bounding_box()["height"]
                    if h < 48:
                        small.append((el.evaluate("e => e.outerHTML.slice(0, 60)"), h))
        check("2 tab bar and card controls are at least 48 tall", not small, small)

        rows = page.locator("#nextRows .row")
        k = next((i for i in range(rows.count()) if "Infection if there's dew or drizzle" in rows.nth(i).inner_text()), None)
        check("3 forecast has a High day needing only dew", k is not None)
        rows.nth(k).click()
        page.wait_for_selector("#dayCard .card")
        before = page.inner_text("#dayCard .rate")
        check("3 Day view starts at High", "High" in before, before)
        page.fill("#mx", "abc")
        page.click("#fixForm button[type=submit]")
        check("3 bad number shows an error", page.inner_text("#mx-err") == "Enter a number, or leave it blank", page.inner_text("#mx-err"))
        saved = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).overrides")
        check("3 nothing saved on the error", saved == {}, saved)
        page.reload()
        page.wait_for_selector("#dayCard .card")
        page.check("#dew")
        page.click("#fixForm button[type=submit]")
        page.wait_for_function("document.querySelector('#fixNote').textContent.includes('Saved')")
        after = page.inner_text("#dayCard .rate")
        check("3 Dew makes it Infection", "Infection" in after, after)
        page.click("#undoBtn")
        page.wait_for_function("document.querySelector('#fixNote').textContent.includes('Back to')")
        check("3 Undo restores High", "High" in page.inner_text("#dayCard .rate"), page.inner_text("#dayCard .rate"))

        # 7: past years (current year only counts from July 1, so 2026 is the newest)
        page.goto(base + "#season")
        page.wait_for_selector("#rpYear option", state="attached")
        first_year = page.locator("#rpYear option").first.get_attribute("value")
        check("7 year picker starts at 2026", first_year == "2026", first_year)
        page.select_option("#rpYear", "2026")
        page.click("#rpForm button[type=submit]")
        page.wait_for_function("document.querySelector('#rpOut .sum')")
        sumline = page.inner_text("#rpOut .sum")
        check("7 summary starts '2026, apples:'", sumline.startswith("2026, apples:"), sumline)
        check("1 no console or page errors (main flow)", not errs, errs)
        ctx.close()

        # 4: Setup from a fresh visit
        ctx = new_ctx(browser)
        page = ctx.new_page()
        page.clock.install(time=datetime.datetime.fromisoformat(NOW.replace("Z", "+00:00")))
        errs = watch(page)
        page.goto(base)
        page.wait_for_selector(".leaflet-container")
        check("4 first visit lands on Setup", page.evaluate("location.hash") == "#setup")
        page.fill("#town", "Sebastopol")
        page.press("#town", "Enter")
        page.wait_for_selector("#results button")
        page.click("#results button >> nth=0")
        page.wait_for_function("JSON.parse(localStorage.getItem('fbf.settings') || '{}').location")
        loc = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).location")
        check("4 search result moves the pin", abs(loc["lat"] - 38.40214) < 1e-6 and abs(loc["lon"] + 122.82388) < 1e-6, loc)
        check("4 pin marker is on the map", page.locator(".leaflet-marker-icon").count() == 1)
        page.fill("#gb-0", "2027-04-10")
        page.fill("#gp-0", "2027-04-01")
        err = page.inner_text("#ge-0")
        check("4 petal fall before first bloom shows an error", err == "Petal fall is before first bloom", err)
        check("4 no console or page errors (setup)", not errs, errs)
        ctx.close()

        # 5: weather failure, fresh context so sessionStorage is empty
        ctx = new_ctx(browser, weather=lambda r: r.fulfill(status=500, body="no"))
        page = seeded(ctx)
        page.goto(base)
        page.wait_for_selector("#retry")
        msg = page.inner_text("#todayStatus")
        check("5 weather failure message and Retry", "Couldn't get the weather just now" in msg and page.locator("#retry").is_visible(), msg)
        ctx.close()

        # 6: dark mode and 200% zoom
        ctx = new_ctx(browser, color_scheme="dark")
        page = seeded(ctx)
        errs = watch(page)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        check("6 dark mode: no horizontal scroll", width(page) <= 390, width(page))
        check("6 dark mode: no errors", not errs, errs)
        ctx.close()
        ctx = new_ctx(browser, viewport={"width": 195, "height": 422}, device_scale_factor=1)
        page = seeded(ctx)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        ws = [width(page)]
        for h in ("#about", "#season", "#setup"):
            page.goto(base + h)
            page.reload()
            page.wait_for_timeout(300)
            ws.append(width(page))
        check("6 200% zoom: no horizontal scroll on four pages", all(w <= 195 for w in ws), ws)
        ctx.close()
        browser.close()

    srv.shutdown()
    bad = sorted(h for h in hosts if h not in ALLOWED and not h.startswith("127.0.0.1:"))
    check("only localhost, Open-Meteo and OSM tiles were requested", not bad, bad)
    fails = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(fails)}/{len(results)} checks passed")
    return 1 if fails else 0


sys.exit(main())
