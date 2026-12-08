"""Browser smoke test. Run: uvx --from playwright python tests/e2e/smoke.py
Serves the repo on a free localhost port, stubs every outside host, freezes the clock, prints PASS/FAIL per check."""
import datetime
import functools
import http.server
import json
import pathlib
import re
import sys
import tempfile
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
ALLOWED = {"api.open-meteo.com", "historical-forecast-api.open-meteo.com", "geocoding-api.open-meteo.com", "tile.openstreetmap.org",
           "rt.ambientweather.net", "api.ecowitt.net", "swd.weatherflow.com", "api.netatmo.com", "api.weather.com"}
CORS = {"Access-Control-Allow-Origin": "*"}

results = []
hosts = set()

# A station near the Santa Rosa airport. Its readings are the STS fixture (NOAA ASOS one-minute data via the Iowa
# Environmental Mesonet) repeated over the two weeks before NOW, in Ambient's field names (tempf, dailyrainin, dateutc, leafwetness1).
STATION_HOME = {"lat": 38.509, "lon": -122.813}
AMBIENT_MAC = "AA:BB:CC:DD:EE:FF"
STATION = {"source": "ambient", "creds": {"apiKey": "k-api", "applicationKey": "k-app"},
           "device": {"id": AMBIENT_MAC, "label": "Backyard", **STATION_HOME}}
WET_DAY = "2027-04-11"  # the leaf sensor reads wet before dawn on this local day
HIGH_DAY = "2027-04-11"
PDT = datetime.timezone(datetime.timedelta(hours=-7))


def station_records():
    """Ambient records (oldest first) from 2027-03-30 local midnight up to NOW, 5 minutes apart."""
    text = (ROOT / "tests/fixtures/stations/sts-2026-03-30.js").read_text()
    rows = [(int(a), float(b), float(c)) for a, b, c in re.findall(r"\[(\d+), (-?[\d.]+), (-?[\d.]+)\]", text)]
    t0 = rows[0][0]
    span = 2 * 86400000
    day_ms = 86400000
    now_ms = int(datetime.datetime.fromisoformat(NOW.replace("Z", "+00:00")).timestamp() * 1000)
    shift0 = int(datetime.datetime(2027, 3, 30, 7, tzinfo=datetime.timezone.utc).timestamp() * 1000) - t0
    recs = []
    k = 0
    while t0 + shift0 + k * span <= now_ms:
        for t, f, r in rows:
            if t - t0 >= span:
                continue
            ms = t + shift0 + k * span
            if ms <= now_ms:
                recs.append({"dateutc": ms, "tempf": f, "rain": r})
        k += 1
    daily = {}
    out = []
    for r in recs:
        local = datetime.datetime.fromtimestamp(r["dateutc"] / 1000, PDT)
        day = local.date().isoformat()
        daily[day] = daily.get(day, 0) + r["rain"]
        wet = 90 if (day == WET_DAY and local.hour < 7 and local.hour >= 2) else 10
        out.append({"dateutc": r["dateutc"], "date": local.isoformat(), "tempf": r["tempf"],
                    "dailyrainin": round(daily[day], 2), "leafwetness1": wet})
    return out


RECORDS = station_records()


def ambient_stub(route):
    """rt.ambientweather.net/v1/devices/<mac>?endDate=&limit=: newest first, at most `limit` records.
    /v1/devices (no MAC): the account's one device, for Setup's Test connection."""
    u = urlparse(route.request.url)
    if u.path.rstrip("/") == "/v1/devices":
        dev = [{"macAddress": AMBIENT_MAC, "info": {"name": "Backyard", "coords": {"coords": STATION_HOME}}}]
        route.fulfill(status=200, content_type="application/json", body=json.dumps(dev), headers=CORS)
        return
    q = parse_qs(u.query)
    end, limit = int(q["endDate"][0]), int(q["limit"][0])
    page = [r for r in RECORDS if r["dateutc"] <= end][-limit:][::-1]
    route.fulfill(status=200, content_type="application/json", body=json.dumps(page), headers=CORS)


def check(name, ok, detail=""):
    results.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if (detail and not ok) else ""))


def fake_hourly(route, q):
    """Hourly temperatures (F) for start_date..end_date: cool nights, mild days, a warmer spell every 10th day."""
    start = datetime.date.fromisoformat(q["start_date"][0])
    n = (datetime.date.fromisoformat(q["end_date"][0]) - start).days + 1
    times, temps = [], []
    for i in range(n):
        d = start + datetime.timedelta(days=i)
        for h in range(24):
            times.append(f"{d.isoformat()}T{h:02d}:00")
            temps.append(round(40 + (12 if d.toordinal() % 10 == 0 else 0) + 10 * (1 if 10 <= h <= 17 else 0) - 4 * (1 if h < 6 else 0), 1))
    body = {"latitude": 38.4, "longitude": -122.8, "timezone": "America/Los_Angeles",
            "hourly": {"time": times, "temperature_2m": temps}}
    route.fulfill(status=200, content_type="application/json", body=json.dumps(body), headers=CORS)


def fake_weather(route):
    """Build the daily range the request asks for, from its query string."""
    q = parse_qs(urlparse(route.request.url).query)
    if "hourly" in q:
        return fake_hourly(route, q)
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


def new_ctx(browser, weather=fake_weather, ambient=ambient_stub, **kw):
    kw.setdefault("viewport", {"width": 390, "height": 844})
    ctx = browser.new_context(**kw)
    ctx.route(re.compile(r"https://(api|historical-forecast-api)\.open-meteo\.com/.*"), weather)
    ctx.route(re.compile(r"https://geocoding-api\.open-meteo\.com/.*"),
              lambda r: r.fulfill(status=200, content_type="application/json", body=(FIX / "geocode.json").read_text(), headers=CORS))
    ctx.route(re.compile(r"https://rt\.ambientweather\.net/.*"), ambient)
    ctx.route(re.compile(r"https://tile\.openstreetmap\.org/.*"), lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))
    ctx.on("request", lambda req: hosts.add(urlparse(req.url).netloc))
    return ctx


def with_station(station=STATION, sprays=None):
    seed = json.loads(json.dumps(SEED))
    seed["station"] = station
    if sprays:
        seed["groups"][0]["sprays"] = sprays
    return seed


def seeded(ctx, seed=SEED, now=NOW):
    ctx.add_init_script(f"if (!localStorage.getItem('fbf.settings')) localStorage.setItem('fbf.settings', {json.dumps(json.dumps(seed))});")
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat(now.replace("Z", "+00:00")))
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
        links = page.eval_on_selector_all('link[rel="manifest"], link[rel="icon"], link[rel="apple-touch-icon"]', "els => els.map(e => e.href)")
        icons = [base + i["src"] for i in page.request.get(base + "manifest.webmanifest").json()["icons"]]
        served = {u: page.request.get(u).status for u in links + icons}
        check("1 the manifest, tab icon, iPhone icon and the three home-screen icons are all served",
              len(links) == 3 and len(icons) == 3 and all(v == 200 for v in served.values()), served)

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
        check("7 replay without a green tip shows the hint",
              "Enter a green tip date" in page.inner_text("#rpOut"), page.inner_text("#rpOut"))
        page.fill("#rpGreen", "2026-03-01")
        page.click("#rpForm button[type=submit]")
        page.wait_for_function("document.querySelector('#rpSymptoms') && /would have shown|Old cankers/.test(document.querySelector('#rpSymptoms').textContent)")
        check("7 replay with a green tip shows 'Canker and shoot blight'",
              "Canker and shoot blight" in page.inner_text("#rpSymptoms") and ("would have shown" in page.inner_text("#rpSymptoms") or "Old cankers" in page.inner_text("#rpSymptoms")), page.inner_text("#rpSymptoms"))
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
        check("4 Setup has a green tip field", page.locator("#gt-0").count() == 1)
        page.fill("#gt-0", "2027-05-01")
        check("4 a green tip after first bloom is refused and marks the Green tip field",
              page.inner_text("#ge-0") == "Green tip is after first bloom" and page.get_attribute("#gt-0", "aria-invalid") == "true"
              and page.get_attribute("#gp-0", "aria-invalid") is None, page.inner_text("#ge-0"))
        page.fill("#gt-0", "2026-11-01")
        note = page.inner_text("#groups .plant [data-note]")
        check("4 a green tip over 120 days before first bloom says it isn't used",
              note == "Green tip isn't used: it is more than 120 days before first bloom." and page.get_attribute("#gt-0", "aria-invalid") is None, note)
        page.fill("#gt-0", "2028-03-01")
        g0 = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).groups[0]")
        note = page.inner_text("#groups .plant [data-note]")
        check("4 next year's green tip saves and clears last season's bloom dates, with a note",
              g0["greenTip"] == "2028-03-01" and g0["firstBloom"] is None and g0["petalFall"] is None and page.input_value("#gb-0") == ""
              and page.inner_text("#ge-0") == "" and note == "The old bloom dates were last season's and have been cleared.", [g0, note])
        page.fill("#gt-0", "")
        page.fill("#gb-0", "2027-04-25")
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

        # 12: a station (Ambient stub, STS readings): the chart's two lines, the station's dew, sprays, the error line
        asked = []
        ctx = new_ctx(browser, ambient=lambda r: (asked.append(r.request.url), ambient_stub(r)))
        page = seeded(ctx, with_station())
        errs = watch(page)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        page.click("#chartBox summary")
        check("12 the station was asked for readings", any("rt.ambientweather.net" in u for u in asked), asked[:2])
        check("12 chart draws the standard and the measured line",
              page.locator("#todayChart path.std").count() == 1 and page.locator("#todayChart path.measured").count() == 1)
        key = page.inner_text("#todayChart .key")
        check("12 chart key names the measured line and the 200 mark", "Measured from your station" in key and "200: many growers spray before rain" in key, key)
        check("12 no station error line on Today", page.inner_text("#stationNote") == "", page.inner_text("#stationNote"))

        # (a) the leaf sensor read wet: a read-only note, and the member's own dew box stays unticked
        page.goto(base + f"#day/{WET_DAY}")
        page.wait_for_selector("#dayCard .card")
        page.wait_for_function("document.querySelector('#daySource').textContent.includes('your station')")
        check("12 station leaf sensor: read-only note shown, dew box unchecked",
              page.is_visible("#dewNote") and page.inner_text("#dewNote") == "Your station's leaf sensor read wet this day." and not page.is_checked("#dew"),
              [page.is_visible("#dewNote"), page.is_checked("#dew")])
        check("12 day detail says the numbers came from the station", page.inner_text("#daySource") == "Numbers from: your station", page.inner_text("#daySource"))
        check("12 day detail has the measured line", page.inner_text("#dayMeasured").startswith("Measured from your station: EIP "), page.inner_text("#dayMeasured"))

        # (b) a low above that day's high: an error, nothing saved
        hi = float(page.input_value("#mx"))
        page.fill("#mn", str(int(hi) + 10))
        page.click("#fixForm button[type=submit]")
        saved = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).overrides")
        check("12 a low above the high shows an error and saves nothing", page.inner_text("#mn-err") == "Low is above the high" and saved == {}, [page.inner_text("#mn-err"), saved])

        # A spray on a bloom day: that day's card, and the next day's EIP, change
        spray_day, next_day = "2027-04-05", "2027-04-06"
        page.goto(base + f"#day/{next_day}")
        page.wait_for_selector("#dayCard .card")
        eip_before = re.search(r"(\d+)% of the level", page.inner_text("#dayReasons"))
        page.goto(base + f"#day/{spray_day}")
        page.wait_for_selector("#dayCard .card")
        page.check("#sprayed")
        page.click("#sprayForm button[type=submit]")
        page.wait_for_function("document.querySelector('#sprayNote').textContent.includes('Saved')")
        check("12 the sprayed day's card says Sprayed 100%", "Sprayed 100%" in page.inner_text("#dayCard"), page.inner_text("#dayCard"))
        line = page.inner_text("#dayReasons")
        check("12 the spray line shows the EIP before and after", re.search(r"Sprayed \(100%\): EIP \d+ → \d+; the count starts again tomorrow", line) is not None, line)
        page.goto(base + f"#day/{next_day}")
        page.wait_for_selector("#dayCard .card")
        eip_after = re.search(r"(\d+)% of the level", page.inner_text("#dayReasons"))
        check("12 the next day's EIP changed", eip_before and eip_after and eip_before.group(1) != eip_after.group(1), [eip_before and eip_before.group(1), eip_after and eip_after.group(1)])
        check("12 no console or page errors (station)", not errs, errs)
        ctx.close()

        # the vendor is down: the page still rates, with one plain line
        ctx = new_ctx(browser, ambient=lambda r: r.fulfill(status=500, body="down", headers=CORS))
        page = seeded(ctx, with_station())
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        note = page.inner_text("#stationNote")
        check("12 station down: still rates, one error line", "Couldn't reach your station; using the weather service for those days" in note and page.inner_text("#todayCard") != "", note)
        check("12 station down: no measured line on the chart", page.locator("#todayChart path.measured").count() == 0)
        ctx.close()

        # (c) a station not finished in Setup: a gentle note with a link to Setup, not the error line
        asked = []
        ctx = new_ctx(browser, ambient=lambda r: (asked.append(r.request.url), ambient_stub(r)))
        page = seeded(ctx, with_station({**STATION, "device": None}))
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        note = page.inner_text("#stationNote")
        check("12 no device picked: gentle note linking to Setup, no error line",
              "isn't set up yet" in note and "Couldn't reach" not in note and page.locator("#stationNote a[href='#setup']").count() == 1, note)
        check("12 no device picked: the station was not asked", not asked, asked)
        ctx.close()

        # 13: Setup's station panel: wording, focus after each choice, the station's distance from the pin
        ctx = new_ctx(browser)
        page = seeded(ctx)
        errs = watch(page)
        page.goto(base + "#setup")
        page.wait_for_selector("#station button[data-src='netatmo']")
        tag = page.inner_text("#station button[data-src='netatmo'] .src")
        check("13 untested sources say what untested means", tag == "Untested: not yet tried with a real account", tag)
        active = "() => { const a = document.activeElement; return a ? (a.dataset.src || (a.dataset.dev !== undefined ? 'dev' + a.dataset.dev : a.id || a.tagName)) : null; }"
        page.click("#station button[data-src='ambient']")
        check("13 picking a source keeps focus on that source", page.evaluate(active) == "ambient", page.evaluate(active))
        page.fill("#stf-apiKey", "k-api")
        page.fill("#stf-applicationKey", "k-app")
        page.click("#stTest")
        page.wait_for_selector("#station button[data-dev='0']")
        page.click("#station button[data-dev='0']")
        check("13 picking a device keeps focus on that device", page.evaluate(active) == "dev0", page.evaluate(active))
        msgs = page.locator("#station .msg").all_inner_texts()
        check("13 the station's distance from the pin is shown", any(m.startswith("Your station is 12 km from your pin.") for m in msgs), msgs)
        page.once("dialog", lambda d: d.accept())
        page.click("#stForget")
        page.wait_for_function("JSON.parse(localStorage.getItem('fbf.settings')).station === null")
        check("13 Forget returns focus to the source list", page.evaluate(active) == "ambient", page.evaluate(active))
        check("13 no console or page errors (station setup)", not errs, errs)
        ctx.close()
        # 14: the tool switch and the Chill view
        MID_WINTER = "2027-01-20T20:00:00Z"  # 2027-01-20 12:00 Pacific: the Nov 1 winter is still running
        ctx = new_ctx(browser, viewport={"width": 360, "height": 780})
        page = seeded(ctx)
        errs = watch(page)
        page.goto(base)
        page.wait_for_selector("#todayGrid:not([hidden])")
        tools = page.locator("nav.tools[aria-label='Tools'] a")
        check("14 tool switch on Today: Fire blight, Chill, Codling moth", tools.all_inner_texts() == ["Fire blight", "Chill", "Codling moth"], tools.all_inner_texts())
        check("14 Fire blight is current on Today", page.get_attribute("nav.tools a[href='#today']", "aria-current") == "page")
        check("14 Chill is not current on Today", page.get_attribute("nav.tools a[href='#chill']", "aria-current") is None)
        for h, name in (("#season", "Past years"), ("#setup", "Setup"), ("#about", "About")):
            page.evaluate(f"location.hash = '{h}'")
            page.wait_for_selector(f"#v-{h[1:]}.on")
            check(f"14 Fire blight is current on {name}", page.get_attribute("nav.tools a[href='#today']", "aria-current") == "page")
        page.evaluate("location.hash = 'day/2027-04-10'")
        page.wait_for_selector("#v-day.on")
        check("14 Fire blight is current on the day view", page.get_attribute("nav.tools a[href='#today']", "aria-current") == "page")
        page.evaluate("location.hash = 'today'")
        page.wait_for_selector("#todayGrid:not([hidden])")
        page.click("nav.tools a[href='#chill']")
        page.wait_for_selector("#chOut .big")
        check("14 start-date months are August to December, default November 1",
              page.locator("#chMonth option").all_inner_texts() == ["August", "September", "October", "November", "December"]
              and page.input_value("#chMonth") == "11" and page.input_value("#chDay") == "1")
        check("14 no nested live regions in the Chill output", page.locator("#chOut [role=status], #chOut [aria-live]").count() == 0)
        head = page.inner_text("#chOut .big")
        check("14 Chill: finished winter headline with one-decimal portions",
              re.fullmatch(r"Chill portions last winter \(Nov 1 to Feb 28\): \d+\.\d", head) is not None, head)
        check("14 Chill is current on #chill", page.get_attribute("nav.tools a[href='#chill']", "aria-current") == "page"
              and page.get_attribute("nav.tools a[href='#today']", "aria-current") is None)
        body = page.inner_text("#chOut")
        check("14 Chill: units line, source line and chart", "Chill hours (32 to 45°F):" in body and "Utah units:" in body
              and "From the weather service's hourly temperatures for your spot." in body and page.locator("#chOut svg.plot").count() == 1, body)
        check("14 Chill: finished winter has no 'by this date' sentence", "by this date" not in body, body)
        check("14 Chill: no horizontal scroll at 360", width(page) <= 360, width(page))
        check("14 Chill: nothing past the right edge", not page.evaluate(OVERFLOW), page.evaluate(OVERFLOW))
        small = [(el.inner_text(), el.bounding_box()["height"]) for el in page.locator(".tools a, #chForm select").all()
                 if el.bounding_box()["height"] < 44]
        check("14 tool switch and start-date controls are at least 44 tall", not small, small)
        tb = page.locator(".tools a").first.bounding_box()
        check("14 tool switch stays on one row at 360", page.locator(".tools a").nth(1).bounding_box()["y"] == tb["y"])
        with tempfile.TemporaryDirectory() as tmp:
            page.screenshot(path=str(pathlib.Path(tmp) / "chill-360.png"), full_page=True)
        page.select_option("#chDay", "30")
        page.wait_for_function("(document.querySelector('#chOut .big') || {textContent: ''}).textContent.includes('Nov 30')")
        page.select_option("#chMonth", "12")
        page.wait_for_function("(document.querySelector('#chOut .big') || {textContent: ''}).textContent.includes('Dec 30')")
        page.select_option("#chDay", "31")
        page.select_option("#chMonth", "11")  # November has 30 days: the day follows
        page.wait_for_function("(document.querySelector('#chOut .big') || {textContent: ''}).textContent.includes('Nov 30')")
        check("14 the day list follows the month", page.locator("#chDay option").count() == 30 and page.input_value("#chDay") == "30")
        saved = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).chill.start")
        check("14 changing the start date saves it and redraws", saved == "11-30", saved)
        page.click("nav.tools a[href='#today']")
        page.wait_for_selector("#todayGrid:not([hidden])")
        check("14 back on Today: Fire blight current, Chill not",
              page.get_attribute("nav.tools a[href='#today']", "aria-current") == "page"
              and page.get_attribute("nav.tools a[href='#chill']", "aria-current") is None)
        check("14 no console or page errors (chill)", not errs, errs)
        ctx.close()

        # 14b: a winter still running, with a station, and with last winter's request failing
        ctx = new_ctx(browser)
        page = seeded(ctx, SEED, MID_WINTER)
        errs = watch(page)
        page.goto(base + "#chill")
        page.wait_for_selector("#chOut .big")
        body = page.inner_text("#chOut")
        check("14b Chill in progress: headline since Nov 1", "Chill portions since Nov 1:" in page.inner_text("#chOut .big"), body)
        check("14b Chill in progress: by-this-date and total sentences, weather service only",
              re.search(r"Last winter by this date: \d+\.\d\. Last winter's total: \d+\.\d\.", body) and "weather service only" in body, body)
        check("14b Chill: dashed last winter line present", page.locator("#chOut path.prev").count() == 1 and page.locator("#chOut path.std").count() == 1)
        check("14b no console or page errors (chill in progress)", not errs, errs)
        # coming back to a tab left open on Chill (or Codling moth) draws it again, so the numbers are not yesterday's
        VISIBLE = "Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange'));"
        page.evaluate("document.querySelector('#chOut .big').textContent = 'STALE'")
        page.evaluate(VISIBLE)
        page.wait_for_function("!document.querySelector('#chOut').innerText.includes('STALE')")
        check("14b returning to the Chill tab redraws it", "Chill portions since Nov 1" in page.inner_text("#chOut .big"))
        ctx.close()

        def no_last_winter(route):
            if "hourly" in route.request.url and "start_date=2025-11-01" in route.request.url:
                route.fulfill(status=500, body="no")
            else:
                fake_weather(route)
        ctx = new_ctx(browser, weather=no_last_winter)
        page = seeded(ctx, with_station(), MID_WINTER)
        errs = watch(page)
        page.goto(base + "#chill")
        page.wait_for_function("/Your station supplied/.test(document.querySelector('#chOut').innerText)")
        body = page.inner_text("#chOut")
        check("14b Chill with a station: station days line", re.search(r"Your station supplied \d+ of 81 days; the weather service the rest\.", body), body)
        check("14b Chill without last winter: rest shows, no comparison", "Chill portions since Nov 1" in body and "Last winter" not in body, body)
        check("14b no console errors beyond the failed request", not [e for e in errs if "500" not in e], errs)
        ctx.close()

        # 14c: leaving Chill while its station read is still going (April clock, station set): Today and the Day card
        # must never pick up the other view's "Reading your station" progress once their own content has rendered
        def leave_mid_read(tool, progress_id, seed, dest, box):
            """Hold the tool's first station request, leave for `dest`, let that page finish, then release the
            held request so the tool's read goes on in the background. Returns the text of `box` afterwards."""
            held = []

            def hold_first(route):
                if not held and "/devices/" in route.request.url:
                    held.append(route)
                else:
                    ambient_stub(route)
            ctx = new_ctx(browser, ambient=hold_first)
            page = seeded(ctx, seed)
            errs = watch(page)
            page.goto(base + "#" + tool)
            page.wait_for_function("/Reading your station/.test(document.querySelector('#%s')?.innerText || '')" % progress_id)
            while not held:
                page.wait_for_timeout(100)
            page.evaluate(f"location.hash = '{dest}'")
            ready = "#todayCard" if dest == "today" else "#dayCard"
            page.wait_for_function("document.querySelector('%s').innerText.trim() !== '' && !/Reading your station|Getting the weather/.test(document.querySelector('%s').innerText)" % (ready, ready))
            ambient_stub(held[0])
            page.wait_for_timeout(5000)
            txt = page.inner_text(box)
            ctx.close()
            return not errs and "Reading your station" not in txt, errs, txt

        for dest, box in (("today", "#todayStatus"), (f"day/{WET_DAY}", "#dayCard")):
            ok, errs, txt = leave_mid_read("chill", "chProgress", with_station(), dest, box)
            check(f"14c leaving Chill mid-read for {dest.split('/')[0]}: {box} never shows its progress, no errors", ok, [errs, txt])

        # 15: the Codling moth view, from a first biofix three days before the frozen "today"; rough days from last year
        def moth_seed(station=None, biofix=("2027-04-03", None, None)):
            seed = json.loads(json.dumps(SEED))
            seed["moth"] = {"biofix": list(biofix)}
            if station:
                seed["station"] = station
            return seed
        ctx = new_ctx(browser, viewport={"width": 360, "height": 800})
        page = seeded(ctx, moth_seed())
        errs = watch(page)
        page.goto(base + "#today")
        page.wait_for_selector("#todayGrid:not([hidden])")
        page.click("nav.tools a[href='#moth']")
        page.wait_for_selector("#mtOut .gen")
        body = page.inner_text("#mtOut")
        check("15 Codling moth: Eggs begin to hatch with a date", re.search(r"[A-Z][a-z]{2} \d{1,2}: Eggs begin to hatch \(160 degree-days\)\.", body), body)
        check("15 Codling moth: first biofix and degree-days so far", "First biofix: Apr 3" in body and re.search(r"\d+ degree-days so far", body), body)
        check("15 Codling moth: rough dates carry the last-year suffix", "(rough estimate from last year's weather)" in body, body)
        page.evaluate("document.querySelector('#mtOut .big').textContent = 'STALE'")
        page.evaluate(VISIBLE)
        page.wait_for_function("!document.querySelector('#mtOut').innerText.includes('STALE')")
        check("15 returning to the Codling moth tab redraws it", "degree-days" in page.inner_text("#mtOut .big"))
        check("15 Codling moth: UC footer and link", "This is not spray advice: follow UC IPM and the product label." in body
              and page.locator("#mtOut a[href='https://ipm.ucanr.edu/agriculture/apple/codling-moth/']").count() == 1)
        check("15 Codling moth is current on #moth only", page.get_attribute("nav.tools a[href='#moth']", "aria-current") == "page"
              and page.get_attribute("nav.tools a[href='#today']", "aria-current") is None
              and page.get_attribute("nav.tools a[href='#chill']", "aria-current") is None)
        check("15 Codling moth: form shows the saved date", page.input_value("#mtB1") == "2027-04-03" and page.input_value("#mtB2") == "")
        check("15 Codling moth: no nested live regions", page.locator("#mtOut [role=status], #mtOut [aria-live]").count() == 0)
        check("15 Codling moth: no horizontal scroll at 360", width(page) <= 360, width(page))
        check("15 Codling moth: nothing past the right edge", not page.evaluate(OVERFLOW), page.evaluate(OVERFLOW))
        small = [(el.inner_text(), el.bounding_box()["height"]) for el in page.locator(".tools a, #mtForm input, #mtForm button").all()
                 if el.bounding_box()["height"] < 44]
        check("15 tool switch and moth form controls are at least 44 tall", not small, small)
        tb = page.locator(".tools a").first.bounding_box()
        check("15 tool switch of three stays on one row at 360", all(page.locator(".tools a").nth(i).bounding_box()["y"] == tb["y"] for i in (1, 2)))
        with tempfile.TemporaryDirectory() as tmp:
            page.screenshot(path=str(pathlib.Path(tmp) / "moth-360.png"), full_page=True)
        page.fill("#mtB2", "2027-04-03")
        page.click("#mtForm button[type=submit]")
        page.wait_for_function("document.querySelector('#mtOut').innerText.includes('before the first biofix')")
        saved = page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).moth.biofix")
        check("15 Codling moth: a second date not later is refused with the message and still saved as typed",
              "The second flight date is before the first biofix." in page.inner_text("#mtOut") and saved == ["2027-04-03", "2027-04-03", None], saved)
        page.fill("#mtB2", "2028-01-05")
        page.click("#mtForm button[type=submit]")
        page.wait_for_function("document.querySelector('#mtOut').innerText.includes('same year')")
        check("15 Codling moth: another-year second date shows the same-year message",
              "Use dates from the same year as the first biofix." in page.inner_text("#mtOut"), page.inner_text("#mtOut"))
        page.fill("#mtB1", "2027-04-20")
        page.fill("#mtB2", "")
        page.click("#mtForm button[type=submit]")
        page.wait_for_function("document.querySelector('#mtOut').innerText.includes('still ahead')")
        check("15 Codling moth: a first date after the forecast says still ahead", "That date is still ahead." in page.inner_text("#mtOut"))
        page.click("#mtClear")
        page.wait_for_function("document.querySelector('#mtOut').innerText.includes('hang traps in mid-March')")
        check("15 Codling moth: Clear dates empties all three", page.evaluate("JSON.parse(localStorage.getItem('fbf.settings')).moth.biofix") == [None, None, None]
              and page.input_value("#mtB1") == "")
        page.click("nav.tools a[href='#today']")
        page.wait_for_selector("#todayGrid:not([hidden])")
        check("15 back on Today: Fire blight current, Codling moth not", page.get_attribute("nav.tools a[href='#today']", "aria-current") == "page"
              and page.get_attribute("nav.tools a[href='#moth']", "aria-current") is None)
        check("15 no console or page errors (codling moth)", not errs, errs)
        ctx.close()

        # 15b: with a station; a past year replays that summer; leaving mid-load is clean
        ctx = new_ctx(browser)
        page = seeded(ctx, moth_seed(STATION))
        errs = watch(page)
        page.goto(base + "#moth")
        page.wait_for_function("document.querySelector('#mtOut').innerText.includes('Eggs begin to hatch') && document.querySelector('#mtProgress') && document.querySelector('#mtProgress').hidden")
        body = page.inner_text("#mtOut")
        check("15b Codling moth with a station: station days line, no error note",
              re.search(r"Your station supplied \d+ of \d+ days; the weather service supplied the rest\.", body)
              and "Couldn't reach your station" not in body, body)
        check("15b no console or page errors (moth with station)", not errs, errs)
        ctx.close()

        ctx = new_ctx(browser)
        page = seeded(ctx, moth_seed(biofix=("2026-04-10", "2026-06-25", None)))
        errs = watch(page)
        page.goto(base + "#moth")
        page.wait_for_selector("#mtOut .gen")
        body = page.inner_text("#mtOut")
        check("15b a past year says its season", "2026 season" in body, body)
        check("15b a past year replays that summer: no forecast or rough labels, second flight began Jun 25",
              "Second flight began: Jun 25" in body and "(forecast)" not in body and "rough estimate" not in body, body)
        check("15b no console or page errors (moth past year)", not errs, errs)
        ctx.close()

        for dest, box in (("today", "#todayStatus"), (f"day/{WET_DAY}", "#dayCard")):
            ok, errs, txt = leave_mid_read("moth", "mtProgress", moth_seed(STATION), dest, box)
            check(f"15c leaving Codling moth mid-read for {dest.split('/')[0]}: {box} never shows its progress, no errors", ok, [errs, txt])
        browser.close()

    srv.shutdown()
    bad = sorted(h for h in hosts if h not in ALLOWED and not h.startswith("127.0.0.1:"))
    check("only localhost, Open-Meteo, OSM tiles and the configured station vendor were requested", not bad, bad)
    fails = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(fails)}/{len(results)} checks passed")
    return 1 if fails else 0


sys.exit(main())
