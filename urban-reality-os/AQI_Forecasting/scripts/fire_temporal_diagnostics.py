"""Exploratory fire → AQI temporal diagnostics (lags / correlations).

NOT causation. Leakage-safe rolling windows use past values only for fire_activity_*.
Writes reports/fire_impact/temporal_diagnostics.json|.md
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import pandas as pd

from src.config import resolve_path
from src.factors.fire_impact_live import build_station_fire_aqi_series, exploratory_correlations
from src.utils import setup_logging

LOGGER = setup_logging("fire_temporal_diagnostics")

LAGS_H = (6, 12, 24, 48, 72)
VALIDATION_STATIONS = ("DEL_DWK", "DEL_LOD", "DEL_BAW", "DEL_AV", "DEL_PB", "DEL_ALI")


def run_temporal_diagnostics(
    *,
    stations: tuple[str, ...] = VALIDATION_STATIONS,
    max_rows_per_station: int = 5000,
) -> dict:
    path = resolve_path("data/processed/model_table.parquet")
    out_dir = resolve_path("reports/fire_impact")
    out_dir.mkdir(parents=True, exist_ok=True)

    report: dict = {
        "kind": "DIAGNOSTIC",
        "disclaimer": "Exploratory correlations only — correlation is not causation.",
        "stations": {},
        "status": "pending",
    }

    if not path.exists():
        report["status"] = "skipped"
        report["reason"] = f"Missing {path}"
        (out_dir / "temporal_diagnostics.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        return report

    import pyarrow.parquet as pq

    names = set(pq.read_schema(path).names)
    cols = ["timestamp", "station_id", "aqi"]
    for c in (
        "wind_direction",
        "wind_speed",
        "upwind_fire_count_200km_24h",
        "upwind_fire_frp_weighted_24h",
        "fire_count_100km_24h",
        "fire_frp_sum_100km_24h",
        "fire_influence_index",
        "aerosol_index",
    ):
        if c in names:
            cols.append(c)

    df = pd.read_parquet(path, columns=cols)
    df = df[df["station_id"].isin(stations)]

    for sid in stations:
        series = build_station_fire_aqi_series(df, sid, lags_h=LAGS_H)
        if series.empty:
            report["stations"][sid] = {"status": "no_rows"}
            continue
        if len(series) > max_rows_per_station:
            series = series.iloc[-max_rows_per_station:].reset_index(drop=True)

        corr_payload = exploratory_correlations(series)
        lead_corrs = {}
        for h in LAGS_H:
            lead = series.get(f"AQI_lead_{h}h")
            fire = series.get(f"fire_activity_{h}h")
            if lead is None or fire is None:
                continue
            pair = pd.DataFrame({"aqi_lead": lead, "fire": fire}).dropna()
            if len(pair) < 30:
                continue
            if float(pair["fire"].std() or 0) == 0.0 or float(pair["aqi_lead"].std() or 0) == 0.0:
                continue
            r = float(pair["aqi_lead"].corr(pair["fire"]))
            if r == r:  # finite
                lead_corrs[f"corr(fire_activity_{h}h, AQI_lead_{h}h)"] = r

        report["stations"][sid] = {
            "n_rows": int(len(series)),
            "time_start": str(series["timestamp"].min()),
            "time_end": str(series["timestamp"].max()),
            "feature_correlations_with_AQI": corr_payload.get("correlations", {}),
            "exploratory_lead_correlations": lead_corrs,
            "disclaimer": corr_payload.get("disclaimer"),
        }

    report["status"] = "complete"
    (out_dir / "temporal_diagnostics.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    lines = [
        "# Fire → AQI temporal diagnostics",
        "",
        "**Correlation is not causation.**",
        "",
    ]
    for sid, block in report["stations"].items():
        lines.append(f"## {sid}")
        if block.get("status") == "no_rows":
            lines.append("No rows.")
            continue
        lines.append(f"Rows: {block['n_rows']} · {block['time_start']} → {block['time_end']}")
        lines.append("")
        lines.append("| Pair | r |")
        lines.append("|------|--:|")
        for k, v in (block.get("exploratory_lead_correlations") or {}).items():
            lines.append(f"| {k} | {v:.3f} |")
        lines.append("")
    (out_dir / "temporal_diagnostics.md").write_text("\n".join(lines), encoding="utf-8")
    LOGGER.info("Wrote temporal diagnostics for %s stations", len(report["stations"]))
    return report


if __name__ == "__main__":
    print(json.dumps({"status": run_temporal_diagnostics()["status"]}, indent=2))
