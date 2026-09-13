"""Extended metrics for horizon candidate evaluation."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.aqi_calculator import AQI_CATEGORIES, category_from_aqi
from src.train import regression_metrics
from src.utils import season_from_month


HIGH_AQI_THRESHOLD = 201  # Poor and above


def category_accuracy(y_true: np.ndarray, y_pred: np.ndarray) -> float | None:
    if len(y_true) == 0:
        return None
    ok = 0
    n = 0
    for yt, yp in zip(y_true, y_pred):
        if not (np.isfinite(yt) and np.isfinite(yp)):
            continue
        ct, _ = category_from_aqi(float(yt))
        cp, _ = category_from_aqi(float(yp))
        if ct is None or cp is None:
            continue
        n += 1
        ok += int(ct == cp)
    return float(ok / n) if n else None


def high_aqi_detection(y_true: np.ndarray, y_pred: np.ndarray, thr: float = HIGH_AQI_THRESHOLD) -> dict[str, float | None]:
    yt = np.asarray(y_true, dtype=float)
    yp = np.asarray(y_pred, dtype=float)
    mask = np.isfinite(yt) & np.isfinite(yp)
    yt, yp = yt[mask], yp[mask]
    if len(yt) == 0:
        return {"precision": None, "recall": None, "f1": None, "false_alarm_rate": None, "n": 0}
    true_pos = (yt >= thr) & (yp >= thr)
    false_pos = (yt < thr) & (yp >= thr)
    false_neg = (yt >= thr) & (yp < thr)
    true_neg = (yt < thr) & (yp < thr)
    tp, fp, fn, tn = int(true_pos.sum()), int(false_pos.sum()), int(false_neg.sum()), int(true_neg.sum())
    precision = tp / (tp + fp) if (tp + fp) else None
    recall = tp / (tp + fn) if (tp + fn) else None
    if precision is None or recall is None or (precision + recall) == 0:
        f1 = None
    else:
        f1 = 2 * precision * recall / (precision + recall)
    far = fp / (fp + tn) if (fp + tn) else None
    return {
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "false_alarm_rate": far,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "n": int(len(yt)),
        "threshold": thr,
    }


def by_aqi_category_mae(y_true: np.ndarray, y_pred: np.ndarray) -> list[dict[str, Any]]:
    rows = []
    for lo, hi, name, _color in AQI_CATEGORIES:
        mask = (y_true >= lo) & (y_true <= hi) & np.isfinite(y_true) & np.isfinite(y_pred)
        if not np.any(mask):
            continue
        m = regression_metrics(y_true[mask], y_pred[mask])
        m["category"] = name
        m["aqi_lo"] = lo
        m["aqi_hi"] = hi
        rows.append(m)
    return rows


def per_station_frame(station_ids: pd.Series, y_true: np.ndarray, y_pred: np.ndarray) -> pd.DataFrame:
    tmp = pd.DataFrame({"station_id": station_ids.to_numpy(), "y_true": y_true, "y_pred": y_pred})
    rows = []
    for sid, g in tmp.groupby("station_id", sort=False):
        m = regression_metrics(g["y_true"].to_numpy(), g["y_pred"].to_numpy())
        m["station_id"] = str(sid)
        rows.append(m)
    return pd.DataFrame(rows)


def seasonal_metrics(timestamps: pd.Series, y_true: np.ndarray, y_pred: np.ndarray) -> list[dict[str, Any]]:
    months = pd.to_datetime(timestamps).dt.month.reset_index(drop=True)
    seasons = months.map(season_from_month)
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    rows = []
    for season in sorted(set(seasons.dropna().tolist())):
        mask = (seasons == season).to_numpy()
        if not np.any(mask):
            continue
        m = regression_metrics(y_true[mask], y_pred[mask])
        m["season"] = str(season)
        rows.append(m)
    return rows


def full_eval_bundle(
    *,
    y_true: np.ndarray,
    y_pred: np.ndarray,
    station_ids: pd.Series | None = None,
    timestamps: pd.Series | None = None,
) -> dict[str, Any]:
    base = regression_metrics(y_true, y_pred)
    out: dict[str, Any] = {
        **base,
        "category_accuracy": category_accuracy(y_true, y_pred),
        "high_aqi": high_aqi_detection(y_true, y_pred),
        "by_aqi_category": by_aqi_category_mae(y_true, y_pred),
    }
    if station_ids is not None:
        ps = per_station_frame(station_ids, y_true, y_pred)
        out["per_station"] = ps.to_dict(orient="records")
        out["per_station_summary"] = {
            "n_stations": int(len(ps)),
            "median_mae": float(ps["mae"].median()) if len(ps) else None,
            "worst_stations": ps.sort_values("mae", ascending=False).head(5).to_dict(orient="records")
            if len(ps)
            else [],
        }
    if timestamps is not None:
        out["seasonal"] = seasonal_metrics(timestamps, y_true, y_pred)
    return out


def improvement_pct(baseline: float | None, candidate: float | None) -> float | None:
    if baseline is None or candidate is None or baseline == 0:
        return None
    return float(100.0 * (baseline - candidate) / baseline)
