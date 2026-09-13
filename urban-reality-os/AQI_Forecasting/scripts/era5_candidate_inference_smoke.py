"""Operational inference smoke for the ERA5 candidate family (does not promote)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import resolve_path  # noqa: E402
from src.era5.modes import Era5OperationalUnavailable, assert_era5_origin_ready_for_inference  # noqa: E402
from src.forecast import _load_model, _predict_frame  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("era5_candidate_inference_smoke")
FAMILY = "lightgbm_era5"


def main() -> int:
    reports = resolve_path("reports/era5_readiness")
    reports.mkdir(parents=True, exist_ok=True)
    out: dict = {"family": FAMILY, "ok": False, "steps": []}

    try:
        bundle = _load_model(FAMILY, 24)
        feats = list(bundle["features"])
        out["steps"].append({"load_h24": True, "n_features": len(feats)})

        # Prefer a real ERA5-covered origin from processed table if present
        era_path = resolve_path("data/processed/era5/station_hourly.parquet")
        model_path = resolve_path("data/processed/model_table.parquet")
        frame = None
        if era_path.exists() and model_path.exists():
            era = pd.read_parquet(era_path)
            era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
            tip = era.sort_values("timestamp").iloc[[-1]]
            sid, ts = tip["station_id"].iloc[0], tip["timestamp"].iloc[0]
            mt = pd.read_parquet(model_path)
            mt["timestamp"] = ensure_ist(mt["timestamp"]).dt.floor("h")
            # drop legacy era5 then join tip era5 cols
            drop = [c for c in mt.columns if str(c).startswith("era5_")]
            mt = mt.drop(columns=drop, errors="ignore")
            row = mt[(mt["station_id"] == sid) & (mt["timestamp"] == ts)]
            if row.empty:
                # nearest same station
                sub = mt[mt["station_id"] == sid].sort_values("timestamp")
                row = sub.iloc[[-1]] if len(sub) else row
            if len(row):
                era_cols = [c for c in tip.columns if c not in ("station_id", "timestamp")]
                merged = row.copy()
                for c in era_cols:
                    merged[c] = tip.iloc[0][c]
                merged["era5_archive_coverage_flag"] = 1.0
                # ensure all model features exist
                for c in feats:
                    if c not in merged.columns:
                        merged[c] = np.nan
                frame = merged

        if frame is None:
            # synthetic covered row
            frame = pd.DataFrame([{c: 0.0 for c in feats}])
            for c in feats:
                if str(c).startswith("era5_"):
                    frame[c] = 1.0
            if "era5_temperature" in feats:
                frame["era5_temperature"] = 300.0
            if "era5_boundary_layer_height" in feats:
                frame["era5_boundary_layer_height"] = 700.0
            if "era5_archive_coverage_flag" in feats:
                frame["era5_archive_coverage_flag"] = 1.0

        pred = float(_predict_frame(bundle, frame)[0])
        out["steps"].append({"predict_covered": True, "pred": pred})

        bad = frame.copy()
        for c in bad.columns:
            if str(c).startswith("era5_"):
                bad[c] = np.nan
        raised = False
        try:
            assert_era5_origin_ready_for_inference(bad, feats)
        except Era5OperationalUnavailable:
            raised = True
        out["steps"].append({"missing_era5_raises": raised})
        out["ok"] = bool(np.isfinite(pred) and raised)
    except FileNotFoundError as exc:
        out["error"] = str(exc)
        out["ok"] = False
    except Exception as exc:  # noqa: BLE001
        out["error"] = str(exc)
        out["ok"] = False

    save_json(out, reports / "lightgbm_era5_inference_smoke.json")
    print(json.dumps(out, indent=2))
    return 0 if out.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
