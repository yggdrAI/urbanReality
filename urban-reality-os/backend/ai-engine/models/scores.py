def _norm(val: float, lo: float, hi: float) -> float:
    if hi == lo:
        return 50.0
    x = (val - lo) / (hi - lo) * 100.0
    return max(0.0, min(100.0, x))


def compute_scores(features: dict) -> dict:
    healthcare = _norm(float(features.get("hospitalDensity", 0)), 0.0, 2.8)
    environment = 100.0 - _norm(float(features.get("airQualityIndex", 90)), 20.0, 280.0)
    livability = round(0.45 * healthcare + 0.35 * environment + 0.2 * 55.0)
    livability = max(0, min(100, livability))

    rain = float(features.get("rainfall") or 0)
    flood01 = min(1.0, rain / 85.0 + 0.15)
    temp = features.get("avgTemperature")
    if temp is not None:
        heat = _norm(float(temp) - 25.0, 0.0, 18.0)
    else:
        heat = _norm(float(features.get("airQualityIndex", 90)), 30.0, 200.0)

    risk = round(flood01 * 42 + heat * 0.35 + (100.0 - healthcare) * 0.23)
    risk = max(0, min(100, risk))

    return {
        "livability": livability,
        "risk": risk,
        "healthcare": round(healthcare, 1),
        "environment": round(environment, 1),
    }
