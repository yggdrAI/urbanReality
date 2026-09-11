"""Autoregressive AQI lag/roll updates for recursive multi-hour rollouts.

Direct horizon models are trained on origin-time features. The 1-hour model,
when applied recursively, must see lag/rolling columns that match the growing
prediction sequence — not frozen origin values.
"""

from __future__ import annotations

import re

import numpy as np
import pandas as pd

_LAG_RE = re.compile(r"^aqi_lag_(\d+)h$")
_ROLL_RE = re.compile(r"^aqi_roll_(\d+)h_(mean|std|min|max|median)$")


def max_aqi_lag_hours(columns: list[str] | pd.Index) -> int:
    lags = []
    for c in columns:
        m = _LAG_RE.match(str(c))
        if m:
            lags.append(int(m.group(1)))
    return max(lags) if lags else 0


def build_aqi_history_from_row(frame: pd.DataFrame) -> list[float | None]:
    """History ending at origin time t: ``[..., aqi(t-k), ..., aqi(t-1), aqi(t)]``.

    Sparse lag columns (1, 2, 3, 6, …) are placed at the correct offsets; gaps
    stay ``None`` so lag indexing remains hour-aligned.
    """
    if frame.empty:
        return []
    s = frame.iloc[0]
    max_lag = max_aqi_lag_hours(frame.columns)
    hist: list[float | None] = [None] * max_lag
    for lag in range(1, max_lag + 1):
        col = f"aqi_lag_{lag}h"
        if col not in s.index:
            continue
        val = s[col]
        if pd.notna(val):
            hist[max_lag - lag] = float(val)
    cur = s["aqi"] if "aqi" in s.index else None
    hist.append(float(cur) if pd.notna(cur) else None)
    return hist


def append_aqi_prediction(history: list[float | None], pred: float) -> list[float | None]:
    return list(history) + [float(pred)]


def apply_aqi_history_to_features(frame: pd.DataFrame, history: list[float | None]) -> pd.DataFrame:
    """Set ``aqi``, ``aqi_lag_*``, and ``aqi_roll_*`` from a history ending at 'now'."""
    out = frame.copy()
    if not history or history[-1] is None:
        return out

    out.loc[:, "aqi"] = float(history[-1])

    for col in list(out.columns):
        m_lag = _LAG_RE.match(str(col))
        if m_lag:
            lag = int(m_lag.group(1))
            if len(history) > lag and history[-1 - lag] is not None:
                out.loc[:, col] = float(history[-1 - lag])
            continue

        m_roll = _ROLL_RE.match(str(col))
        if not m_roll:
            continue
        window = int(m_roll.group(1))
        stat = m_roll.group(2)
        window_vals = [v for v in history[-window:] if v is not None and np.isfinite(v)]
        if not window_vals:
            continue
        arr = np.asarray(window_vals, dtype=float)
        if stat == "mean":
            out.loc[:, col] = float(arr.mean())
        elif stat == "std":
            out.loc[:, col] = float(arr.std(ddof=0)) if len(arr) > 1 else 0.0
        elif stat == "min":
            out.loc[:, col] = float(arr.min())
        elif stat == "max":
            out.loc[:, col] = float(arr.max())
        elif stat == "median":
            out.loc[:, col] = float(np.median(arr))

    if "aqi" in out.columns and "pbl_height" in out.columns and "aqi_x_pbl" in out.columns:
        out.loc[:, "aqi_x_pbl"] = out["aqi"] * pd.to_numeric(out["pbl_height"], errors="coerce")
    return out
