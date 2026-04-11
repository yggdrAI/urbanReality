def compute_features(raw: dict, geo: dict) -> dict:
    population = float(raw.get("populationEstimate") or 100_000)
    osm = raw.get("osm") or []

    h = schools = police = fire = 0
    for el in osm:
        tags = el.get("tags") or {}
        am = tags.get("amenity")
        if am == "hospital":
            h += 1
        elif am == "school":
            schools += 1
        elif am == "police":
            police += 1
        elif am == "fire_station":
            fire += 1

    hospital_density = (h / population * 100_000) if population > 0 else 0.0
    infra = police * 2 + fire * 2.5 + schools

    aqi = raw.get("aqi")
    if aqi is None:
        w = raw.get("weather") or {}
        t = w.get("tempC")
        aqi = 60 + float(t or 26) * 1.2 if t is not None else 90.0
    aqi = float(aqi)

    w = raw.get("weather") or {}
    rain = float(w.get("rainMm") or 0)
    climo = raw.get("climo") or {}
    temp_c = w.get("tempC")
    if temp_c is None and climo.get("tAvgC") is not None:
        temp_c = float(climo["tAvgC"])

    return {
        "populationDensity": int(population / 25),
        "hospitalDensity": round(hospital_density, 3),
        "roadDensityProxy": round(min(1.0, infra / max(8.0, population / 120_000)), 3),
        "greenCoverProxy": 22,
        "airQualityIndex": int(round(aqi)),
        "nightLightProxy": 0.45,
        "avgTemperature": round(float(temp_c), 1) if temp_c is not None else None,
        "rainfall": round(rain, 2),
        "elevationProxy": 120,
        "waterProximityProxy": 0.35,
        "osmHospitalCount": h,
        "osmSchoolCount": schools,
        "city": geo.get("city"),
        "state": geo.get("state"),
    }
