from datetime import datetime


def predict_future(features: dict, scores: dict) -> list:
    pop_area = float(features.get("populationDensity", 4000)) * 25.0
    g = 0.016
    y0 = datetime.utcnow().year
    out = []
    for year in (2030, 2035, 2040):
        if year <= y0:
            continue
        t = year - y0
        future_pop = int(round(pop_area * (1 + g) ** t))
        liv = max(0, min(100, int(scores.get("livability", 50) - t * 0.4)))
        risk = max(0, min(100, int(scores.get("risk", 50) + t * 0.35)))
        out.append(
            {
                "year": year,
                "population": future_pop,
                "livability": liv,
                "risk": risk,
            }
        )
    if not out:
        for i, year in enumerate((y0 + 5, y0 + 10, y0 + 15), start=1):
            out.append(
                {
                    "year": year,
                    "population": int(round(pop_area * (1 + g) ** (i * 5))),
                    "livability": max(0, min(100, int(scores.get("livability", 50) - i * 2))),
                    "risk": max(0, min(100, int(scores.get("risk", 50) + i * 2))),
                }
            )
    return out
