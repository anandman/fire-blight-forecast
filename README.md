# Fire Blight Forecast

A phone-first web page that rates fire blight blossom risk, day by day, for apple and pear trees. Each bloom day gets one of four ratings (Low, Moderate, High, Infection) from four plain checks, and the page says when to look for blossom blight afterwards. It also shows UC's own North Coast rule beside each day.

Live: https://fire-blight-forecast.vercel.app/

It is for backyard growers, built for members of the CRFG Redwood Empire chapter. There is no build step: plain ES modules, a vendored copy of Leaflet and the Atkinson Hyperlegible font.

## Credit

The rating follows the published blossom-blight method of Turechek and Biggs (2015):

Turechek, W. W., and Biggs, A. R. 2015. Maryblyt v. 7.1 for Windows: An improved fire blight forecasting program for apples and pears. Plant Health Progress 16:16-22. doi:10.1094/PHP-RS-14-0046.

The paper's Tables 1-2 are transcribed in `tests/fixtures/` as test data, with the citation. The engine reproduces all 48 published rows (one row has a typo in the paper, which is noted in the fixture).

## California caveat

That method comes from the eastern US. UC IPM says such models "have not yet been adequately validated under California conditions". Treat the ratings as a guide, not a guarantee, and follow UC IPM's fire blight page and product labels for what to do.

## Data and privacy

- Weather and place search: [Open-Meteo.com](https://open-meteo.com/).
- Map tiles: (c) [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- Your location goes from your device straight to Open-Meteo. Nothing goes to us. Map pictures come from OpenStreetMap. Everything you enter stays on your device.

## Run locally

    python3 -m http.server

Then open http://localhost:8000/.

## Test

    npm test
    uvx --from playwright python tests/e2e/smoke.py

`npm test` runs the unit tests. The smoke test drives the page in Chromium with the weather, geocoding and map tiles stubbed, and fails if the page asks any other host for anything.

## Licence

Code: MIT (see `LICENSE`). Vendored files keep their own licences: Leaflet (BSD-2-Clause, `vendor/leaflet/LICENSE`) and Atkinson Hyperlegible (SIL Open Font License, `vendor/fonts/OFL.txt`). The test data in `tests/fixtures/` is transcribed from the cited paper.

Not affiliated with or endorsed by UC, CRFG or the authors of the published method.
