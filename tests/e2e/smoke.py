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


# Every visible element whose right edge is past the viewport (Leaflet's tiles are clipped by the map, so skipped).
OVERFLOW = """() => { const W = document.documentElement.clientWidth; const bad = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('.leaflet-container') && !e.classList.contains('leaflet-container')) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.right > W + 1) bad.push(e.tagName + '.' + e.className + ' right=' + Math.round(r.right));
  }
  return bad.slice(0, 6); }"""


def null_tail(route):
    """Like fake_weather, but the last two days have no temperatures (the forecast ran out)."""
    class Spy:
        def fulfill(self, body, **kw):
            d = json.loads(body)
            for k in ("temperature_2m_max", "temperature_2m_min"):
                d["daily"][k][-2:] = [None, None]
            route.fulfill(body=json.dumps(d), **kw)
        request = route.request
    fake_weather(Spy())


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

        check("8 heading says Next days (forecast)", page.inner_text("#v-today h2:not(.sr)") == "Next days (forecast)", page.inner_text("#v-today h2:not(.sr)"))
        summ = page.locator("#earlier summary")
        check("8 Earlier this bloom is collapsed and counts 12 days", summ.inner_text() == "Earlier this bloom (12 days)" and page.locator("#earlier[open]").count() == 0, summ.inner_text())
        check("8 Earlier summary is at least 48 tall", summ.bounding_box()["height"] >= 48, summ.bounding_box())
        summ.click()
        erows = page.locator("#earlierRows .row")
        check("8 earlier rows are newest first", erows.count() == 12 and erows.first.get_attribute("data-date") == "2027-04-12", [erows.count(), erows.first.get_attribute("data-date")])
        looks = page.locator("#watch .look li").all_inner_texts()
        check("9 watch box: 1 to 3 'Look for' lines", 1 <= len(looks) <= 3 and all(t.startswith("Look for blossom blight ") and re.search(r"\(from the .+ infections?(, if the forecast holds)?\)$", t) for t in looks), looks)
        inf_row = page.locator("#earlierRows .row", has=page.locator(".w", has_text="Infection")).first
        inf_date = inf_row.get_attribute("data-date")
        inf_row.click()
        page.wait_for_selector("#dayCard .card")
        check("9 Day view of an infection day shows when to look", page.is_visible("#dayLook") and page.inner_text("#dayLook").startswith("Look for blossom blight "), [inf_date, page.inner_text("#dayLook")])
        check("8 a past day opens with the fix form", page.evaluate("location.hash") == f"#day/{inf_date}" and page.is_visible("#fixForm"), page.evaluate("location.hash"))
        page.goto(base + "#today")
        page.wait_for_selector("#todayGrid:not([hidden])")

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
        page.fill("#gp-0", "2027-04-20")
        page.fill("#gb-0", "2027-04-25")
        g0 = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).groups[0]")
        note = page.inner_text("#groups .plant [data-note]")
        check("4 a later first bloom clears petal fall with a note",
              g0["firstBloom"] == "2027-04-25" and g0["petalFall"] is None and page.input_value("#gp-0") == "" and note == "Petal fall cleared for the new season.", [g0, note])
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
        page.click("#earlier summary")
        ws = [width(page)]
        over = {"#today": page.evaluate(OVERFLOW)}
        wd = page.locator("#nextRows .row .w").first.bounding_box()["width"]
        check("6 200% zoom: Today row rating word at least 60 wide", wd >= 60, wd)
        for h in ("#day/2027-04-14", "#about", "#season", "#setup"):
            page.goto(base + h)
            page.reload()
            page.wait_for_timeout(300)
            if h == "#season":
                page.click("#rpForm button[type=submit]")
                page.wait_for_selector("#rpOut .row")
                wd = page.locator("#rpOut .row .w").first.bounding_box()["width"]
                check("6 200% zoom: Past years row rating word at least 60 wide", wd >= 60, wd)
            if h == "#setup":
                page.wait_for_selector(".leaflet-container")
            ws.append(width(page))
            over[h] = page.evaluate(OVERFLOW)
        check("6 200% zoom: no horizontal scroll on five pages", all(w <= 195 for w in ws), ws)
        check("6 200% zoom: no element past the right edge on any page", not any(over.values()), {k: v for k, v in over.items() if v})
        ctx.close()

        # 10: forecast runs out: the unrated days say No rating, not No blossoms
        ctx = new_ctx(browser, weather=null_tail)
        page = seeded(ctx)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        words = page.locator("#nextRows .row .w").all_inner_texts()
        check("10 days without weather say No rating", words[-2:] == ["No rating", "No rating"] and "No blossoms" not in words, words)
        ctx.close()

        # 11: last year's dates, and a season left open over two months: a message, a Setup button, no weather fetch
        for name, group, text in (
            ("last year", {"firstBloom": "2026-04-01", "petalFall": "2026-04-25"}, "These are last year's bloom dates. Set this year's first bloom when the first flower opens."),
            ("stale", {"firstBloom": "2027-02-01", "petalFall": None}, "Bloom started over two months ago. Set the petal fall date, or this year's first bloom, in Setup."),
        ):
            fetched = []
            ctx = new_ctx(browser, weather=lambda r, f=fetched: (f.append(r.request.url), fake_weather(r)))
            seed = json.loads(json.dumps(SEED))
            seed["groups"][0].update(group)
            page = seeded(ctx, seed)
            page.goto(base)
            page.wait_for_selector("#todayStatus a.btn[href='#setup']")
            page.wait_for_timeout(300)
            msg = page.inner_text("#todayStatus .msg")
            check(f"11 {name}: message and Setup button, no weather fetch", msg == text and not fetched and page.is_hidden("#todayGrid"), [msg, fetched])
            ctx.close()
        browser.close()

    srv.shutdown()
    bad = sorted(h for h in hosts if h not in ALLOWED and not h.startswith("127.0.0.1:"))
    check("only localhost, Open-Meteo and OSM tiles were requested", not bad, bad)
    fails = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(fails)}/{len(results)} checks passed")
    return 1 if fails else 0


sys.exit(main())
