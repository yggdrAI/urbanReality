# Urban Reality OS engineering audit

Baseline f741f28 plus local simulation, build and interaction work. The checkout contains untracked work and reports. Preserve it. The root npm wrapper delegates to urban-reality-os. The legacy launcher uses an unavailable drive. The active HTML entry is server/src/main.jsx.

## Rendering and interaction
MapView owns map lifecycle and UI roots, backed by Zustand slices, event bus, frame controller, hooks and engine singletons. MapLibre is primary. DigitalTwinEngine coordinates Cesium, building and simulation code uses Three, deck.gl renders H3 and analytics. Avoid adding a second map. Cesium mounts even when inactive. AQI and comparison code load eagerly. MapView is 2983.94 kB minified in the baseline Vite build. MapLibre is 1046.79 kB and deck 1053.26 kB. Build took 20.20 s. Large chunks require profiling beyond the build.
TopSearch aborts requests too late, has no keyboard selection and uses a public address service on each pause. Multiple legacy search and panel surfaces exist. Drawer fire action is a placeholder. Tour uses moveend and watchdog timers without a user pause. TimeSlider drives year and sky with illustrative coefficients. DisasterEngine uses random motion. No scientific claims can be made about it.

## Data and operations
AqiMapWorkspace and AqiForecastPanel consume FastAPI through the Vite proxy. The Python station map omits h3 even though the store accepts it. A historical forecast can return HTTP 200. Parallel station jobs race on a shared parquet temporary path. Live CPCB and OpenAQ failures occurred during startup. Distinguish unavailable values from zero. MapLibre surfaces need independent clustering without aggregating heat inputs. Existing H3 and NASA adapters provide environmental overlays. Gemini uses an AQI tool service and supplied context. Generated prose still requires validation.
Express on 5000 owns auth, user, city and environment routes. The Gemini server on 3001 has separate routes. MongoDB can silently fall back to volatile storage. Signup returns OTP status while the UI expects a session. Google UI generates a mock token. Reset responses expose reset material. Client build variables must be considered public. Vercel config serves static assets with a SPA rewrite, so live APIs require separate routing.

## Verification baseline
Node test script covers adapters, H3, simulations and model utilities. 150 passed and 2 skipped. Python suite includes forecast, ingestion, API and promotion tests. Prior reports and browser probes contain machine-specific paths. Validate the active frontend using 127.0.0.1. Authentication, provider availability and visual correctness cannot be inferred from root HTTP status.
