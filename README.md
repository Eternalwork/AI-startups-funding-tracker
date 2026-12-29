# AI startups funding tracker

A live tracker of disclosed funding rounds for AI-native startups since 1 July 2026. Rounds are grouped by sector, AI infrastructure layer, stage and country.

- `index.html` is the whole website in one file, with the data, fonts and charts built in. Open it in any browser, or serve it from any web server.
- `build/` holds what makes `index.html`: the page code, the base database, the daily additions, and `build.py`. To rebuild, run `python3 build/build.py`.

The page is rebuilt and pushed here after each daily data update.
