from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

CANONICAL_COLUMNS = [
    "timestamp_utc",
    "station_id",
    "station_name",
    "latitude",
    "longitude",
    "pm25",
    "pm10",
    "o3",
    "no2",
    "so2",
    "co",
    "no",
    "nox",
]


def normalize_pollution_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Normalize pollution rows into the project-wide canonical raw format.

    Raw CPCB/OpenAQ inputs may arrive as CSV, JSON, or API payloads. This function
    converts local timestamps into UTC and standardizes the schema before any
    downstream cross-checking or merging logic is applied.
    """
    clean = df.copy()

    if "timestamp" not in clean.columns and "datetime" in clean.columns:
        clean = clean.rename(columns={"datetime": "timestamp"})

    if "timestamp" not in clean.columns:
        raise KeyError("Input pollution data must include a 'timestamp' column.")

    # Prefer consistent handling for India-local station data.
    clean["timestamp"] = pd.to_datetime(clean["timestamp"], errors="coerce")
    tz_aware = clean["timestamp"].dt.tz is not None

    if tz_aware:
        clean["timestamp_utc"] = clean["timestamp"].dt.tz_convert("UTC")
    else:
        clean["timestamp_utc"] = clean["timestamp"].dt.tz_localize("Asia/Kolkata").dt.tz_convert("UTC")

    if "station_id" not in clean.columns:
        clean["station_id"] = clean.get("site_id", clean.get("station", "unknown"))

    if "station_name" not in clean.columns:
        clean["station_name"] = clean.get("site_name", clean.get("station_name", clean.get("name", "Unknown station")))

    for col in ["latitude", "longitude"]:
        if col not in clean.columns:
            clean[col] = pd.NA

    for col in ["pm25", "pm10", "o3", "no2", "so2", "co", "no", "nox"]:
        if col not in clean.columns:
            clean[col] = pd.NA

    clean["latitude"] = pd.to_numeric(clean["latitude"], errors="coerce")
    clean["longitude"] = pd.to_numeric(clean["longitude"], errors="coerce")
    for col in ["pm25", "pm10", "o3", "no2", "so2", "co", "no", "nox"]:
        clean[col] = pd.to_numeric(clean[col], errors="coerce")

    # Keep the canonical raw-pollution schema in one consistent order.
    result = clean.loc[:, [
        "timestamp_utc",
        "station_id",
        "station_name",
        "latitude",
        "longitude",
        "pm25",
        "pm10",
        "o3",
        "no2",
        "so2",
        "co",
        "no",
        "nox",
    ]].copy()

    result["timestamp_utc"] = pd.to_datetime(result["timestamp_utc"], utc=True)
    return result


def load_pollution_file(path: str | Path) -> pd.DataFrame:
    path = Path(path)
    if path.suffix.lower() == ".csv":
        return pd.read_csv(path)
    if path.suffix.lower() in {".json", ".geojson"}:
        with path.open("r", encoding="utf-8") as fh:
            payload = json.load(fh)
        if isinstance(payload, list):
            return pd.DataFrame(payload)
        if isinstance(payload, dict):
            records = payload.get("results") or payload.get("data") or payload.get("features")
            if isinstance(records, list):
                if records and isinstance(records[0], dict) and "properties" in records[0]:
                    flattened = []
                    for item in records:
                        props = item.get("properties", {})
                        merged = {**item.get("geometry", {}), **props}
                        flattened.append(merged)
                    return pd.DataFrame(flattened)
                return pd.DataFrame(records)
    raise ValueError(f"Unsupported pollution file type for: {path}")


if __name__ == "__main__":
    ROOT = Path(__file__).resolve().parents[2]
    output_file = ROOT / "data" / "processed" / "pollution.parquet"
    output_file.parent.mkdir(parents=True, exist_ok=True)

    sample = pd.DataFrame([
        {
            "timestamp": "2024-11-01 10:00:00",
            "station_id": "DL001",
            "station_name": "Anand Vihar",
            "latitude": 28.6469,
            "longitude": 77.3152,
            "pm25": 286,
            "pm10": 412,
            "o3": 31,
            "no2": 74,
            "so2": 12,
            "co": 0.9,
            "no": 58,
            "nox": 132,
        }
    ])
    normalized = normalize_pollution_frame(sample)
    normalized.to_parquet(output_file, index=False)
    print("Saved:", output_file)
    print(normalized.to_string(index=False))
