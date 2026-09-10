# Traffic data status

## Verdict

**No reliable historical Delhi NCR traffic volume / speed / congestion archive is
ingested by this project.**

## Investigation summary

| Candidate | Outcome |
| --- | --- |
| Google Maps / HERE / TomTom historical traffic | Commercial / terms restrict bulk historical export for this academic pipeline; not ingested |
| Delhi Open Data traffic counts | No complete multi-year hourly series aligned to 2016–2019 station hours found for default pipeline |
| Uber Movement | Limited cities/years; not wired |

## What the model uses instead

**TRAFFIC PROXIES** (feature names contain `_proxy`; `traffic_data_status=PROXY`):

- Rush-hour indicators
- Weekday / weekend
- Road-density rank by location (`data/external/road_density_proxy.yaml`)
- Interactions with wind / humidity (still proxies)

## Rule

Never present proxy features as measured traffic. Model metadata and the dashboard
must keep the PROXY label.
