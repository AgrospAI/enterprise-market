# Development reload performance

`npm start` uses Turbopack. Restart an existing development server to switch
bundlers. `npm run start:webpack` runs the previous Webpack setup for comparison
or compatibility troubleshooting. Production builds still use Webpack.

To measure five CSS saves through to computed styles in headless Chromium:

```bash
# With the development server already running:
npm run profile:hmr -- http://localhost:8008
# If Playwright Chromium is not installed:
npx playwright install chromium
```

The probe temporarily appends a CSS custom property to the global stylesheet,
restores it afterward, and reports save-to-browser timings, full reloads, and
browser exceptions. Avoid editing that stylesheet during the measurement.

On December 1, 2026, using Next.js 15.5.25 on this workstation, the same
five-save home-page probe produced:

| Configuration                         |   Median |           Range |
| ------------------------------------- | -------: | --------------: |
| Existing Webpack                      | 7,304 ms | 6,824–10,163 ms |
| Webpack after CSS compatibility fixes | 6,370 ms |  5,731–7,636 ms |
| Turbopack with compatibility fixes    |    99 ms |       64–332 ms |
| Turbopack repeat with reusable probe  |   260 ms |      236–427 ms |

The first Turbopack trial rejected loose ESM externals and late CSS imports.
The retained changes omit loose externals for Turbopack, configure its SVG
loader, place global CSS imports first, and serve CSS background SVGs from
`public/icons` so they bypass the component loader. No dependencies were upgraded.
A repeat with the reusable probe measured a 260 ms median with zero full-page
reloads and zero browser exceptions. Separate CSS module and React component
updates appeared in 85 ms and 193 ms, also without a full reload or browser
exception. These are warm CSS reload timings, not cold startup measurements;
backend requests and wallet interactions can still have separate delays.

For an isolated comparison server, set `NEXT_DEV_DIST_DIR` to a separate ignored
cache directory, e.g. `.artifacts/hmr/turbo`, and run
`npx next dev --turbopack -p 8019`. Use the same route and avoid running two
profiling probes simultaneously.
