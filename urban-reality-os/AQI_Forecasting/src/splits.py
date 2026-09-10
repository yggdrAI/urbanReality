"""Chronological / walk-forward splits. Never shuffle time series."""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd
from sklearn.model_selection import TimeSeriesSplit

from src.config import load_config


@dataclass
class TimeSplit:
    train: pd.DataFrame
    valid: pd.DataFrame
    test: pd.DataFrame
    cutoff_train: pd.Timestamp
    cutoff_valid: pd.Timestamp


def chronological_split(df: pd.DataFrame, ts_col: str = "timestamp") -> TimeSplit:
    cfg = load_config()["split"]
    work = df.sort_values(ts_col).reset_index(drop=True)
    times = work[ts_col].dropna().sort_values().unique()
    n = len(times)
    i_train = int(n * cfg["train_ratio"])
    i_valid = int(n * (cfg["train_ratio"] + cfg["valid_ratio"]))
    t_train = pd.Timestamp(times[max(i_train - 1, 0)])
    t_valid = pd.Timestamp(times[max(i_valid - 1, 0)])
    train = work[work[ts_col] <= t_train]
    valid = work[(work[ts_col] > t_train) & (work[ts_col] <= t_valid)]
    test = work[work[ts_col] > t_valid]
    return TimeSplit(train, valid, test, t_train, t_valid)


def walk_forward_splits(df: pd.DataFrame, ts_col: str = "timestamp"):
    cfg = load_config()["split"]
    times = df[ts_col].dropna().sort_values().unique()
    n_splits = int(cfg["walk_forward_splits"])
    tscv = TimeSeriesSplit(n_splits=n_splits)
    index = pd.RangeIndex(len(times))
    for fold, (tr, te) in enumerate(tscv.split(index), start=1):
        t_tr = pd.Timestamp(times[tr[-1]])
        t_te0 = pd.Timestamp(times[te[0]])
        t_te1 = pd.Timestamp(times[te[-1]])
        yield fold, t_tr, t_te0, t_te1
