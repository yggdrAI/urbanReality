"""Held-out test evaluation by forecast horizon. Writes comparison CSV/HTML."""

from __future__ import annotations

from html import escape
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from src.baselines import baseline_forecast_frame
from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import setup_logging

LOGGER = setup_logging("evaluate")


def _html_table(df: pd.DataFrame) -> str:
    rows = []
    header = "".join(f"<th>{escape(str(c))}</th>" for c in df.columns)
    for rec in df.itertuples(index=False):
        rows.append("<tr>" + "".join(f"<td>{escape(str(v))}</td>" for v in rec) + "</tr>")
    return f"<table><thead><tr>{header}</tr></thead><tbody>{''.join(rows)}</tbody></table>"


def evaluate_test() -> pd.DataFrame:
    cfg = load_config()
    df = load_feature_table()
    cols = feature_columns(df)
    split = chronological_split(df)
    test = split.test
    max_test = int(cfg["models"].get("max_test_eval_rows", 150_000))
    if len(test) > max_test:
        test = test.sort_values("timestamp").iloc[-max_test:].copy()
        LOGGER.info("Test eval subsampled chronologically to last %s rows", f"{len(test):,}")
    trained_dir = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    rows: list[dict] = []
    horizons = list(cfg["models"]["direct_horizons"])

    for horizon in horizons:
        te, X_te, y_te = _xy(test, cols, horizon)
        base = baseline_forecast_frame(te, horizon, window=cfg["models"]["moving_average_window"])
        for name in ["persistence", "seasonal_naive", "moving_average"]:
            m = regression_metrics(base["y_true"].to_numpy(), base[name].to_numpy())
            m.update({"model": name, "horizon": horizon, "split": "test"})
            rows.append(m)
        for path in sorted(trained_dir.glob(f"*_h{horizon}.joblib")):
            family = path.stem.rsplit("_h", 1)[0]
            enabled = set(cfg["models"].get("enabled") or [])
            if enabled and family not in enabled:
                continue
            bundle = joblib.load(path)
            model = bundle["model"]
            feat = [c for c in bundle["features"] if c in X_te.columns]
            if len(feat) < max(1, int(0.9 * len(bundle.get("features") or feat))):
                LOGGER.warning("Skipping %s — feature schema mismatch with current model_table", path.name)
                continue
            X_use = X_te[feat]
            if bundle.get("fillna"):
                X_use = X_use.fillna(pd.Series(bundle.get("medians", {})))
            pred = np.asarray(model.predict(X_use), dtype=float)
            m = regression_metrics(y_te, pred)
            m.update({"model": family, "horizon": horizon, "split": "test"})
            rows.append(m)

    result = pd.DataFrame(rows)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    csv_path = reports / "model_comparison.csv"
    result.to_csv(csv_path, index=False)
    pretty = result.copy()
    for c in ["mae", "rmse", "r2", "smape", "mape"]:
        if c in pretty.columns:
            pretty[c] = pretty[c].map(lambda x: None if pd.isna(x) else round(float(x), 3))
    html = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Model comparison</title>
<style>
body {{ font-family: Segoe UI, sans-serif; margin: 2rem; }}
table {{ border-collapse: collapse; }}
th, td {{ border: 1px solid #ccc; padding: 0.4rem 0.6rem; }}
th {{ background: #f3f3f3; }}
</style></head><body>
<h1>Test-set model comparison</h1>
<p>Chronological split. Metrics are computed only where both actual and predicted AQI are finite.
MAPE is omitted when actual AQI is near zero.</p>
{_html_table(pretty)}
</body></html>"""
    (reports / "model_comparison.html").write_text(html, encoding="utf-8")
    LOGGER.info("Wrote %s", csv_path)
    return result


if __name__ == "__main__":
    evaluate_test()
