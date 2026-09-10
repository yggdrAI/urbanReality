"""Publication-quality figures from processed data and evaluation outputs."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.aqi_calculator import AQI_CATEGORIES
from src.config import load_config, resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("visualize")


def _setup_mpl():
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update(
        {
            "figure.dpi": 140,
            "savefig.dpi": 160,
            "font.size": 10,
            "axes.titlesize": 12,
            "axes.grid": True,
            "grid.alpha": 0.25,
        }
    )
    return plt


def write_report_figures() -> None:
    plt = _setup_mpl()
    cfg = load_config()
    fig_dir = resolve_path(cfg["paths"]["reports_dir"]) / "figures"
    fig_dir.mkdir(parents=True, exist_ok=True)
    processed = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not processed.exists():
        LOGGER.warning("Processed dataset missing; skip figures.")
        return
    df = pd.read_parquet(processed, columns=None)
    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True).dt.tz_convert(cfg["project"]["timezone"])

    daily = (
        df.dropna(subset=["aqi"])
        .groupby(df["timestamp"].dt.floor("D"))["aqi"]
        .median()
        .rename("aqi")
    )
    fig, ax = plt.subplots(figsize=(11, 4))
    ax.plot(daily.index, daily.values, color="#cc0033", linewidth=1.0)
    for lo, hi, name, color in AQI_CATEGORIES:
        ax.axhspan(lo, hi, color=color, alpha=0.12, zorder=0)
    ax.set_title("Delhi NCR median station AQI (daily)")
    ax.set_ylabel("AQI")
    fig.tight_layout()
    fig.savefig(fig_dir / "aqi_timeseries_daily.png")
    plt.close(fig)

    pollutants = [c for c in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3"] if c in df.columns]
    if pollutants:
        fig, axes = plt.subplots(2, 4, figsize=(12, 6))
        axes = axes.ravel()
        for i, col in enumerate(pollutants):
            axes[i].hist(df[col].dropna(), bins=40, color="#336699", alpha=0.85)
            axes[i].set_title(col)
        for j in range(len(pollutants), len(axes)):
            axes[j].axis("off")
        fig.suptitle("Pollutant distributions (hourly, all stations)")
        fig.tight_layout()
        fig.savefig(fig_dir / "pollutant_distributions.png")
        plt.close(fig)

        corr = df[pollutants + (["aqi"] if "aqi" in df.columns else [])].corr()
        fig, ax = plt.subplots(figsize=(7, 6))
        im = ax.imshow(corr, cmap="coolwarm", vmin=-1, vmax=1)
        ax.set_xticks(range(len(corr.columns)))
        ax.set_yticks(range(len(corr.columns)))
        ax.set_xticklabels(corr.columns, rotation=45, ha="right")
        ax.set_yticklabels(corr.columns)
        fig.colorbar(im, ax=ax, fraction=0.046)
        ax.set_title("Pollutant / AQI correlation")
        fig.tight_layout()
        fig.savefig(fig_dir / "pollutant_correlation.png")
        plt.close(fig)

    if "hour" not in df.columns:
        df["hour"] = df["timestamp"].dt.hour
        df["month"] = df["timestamp"].dt.month
        df["dayofweek"] = df["timestamp"].dt.dayofweek
    hourly = df.groupby("hour")["aqi"].median()
    fig, ax = plt.subplots(figsize=(8, 4))
    ax.plot(hourly.index, hourly.values, marker="o", color="#660099")
    ax.set_xlabel("Hour of day (Asia/Kolkata)")
    ax.set_ylabel("Median AQI")
    ax.set_title("Diurnal AQI pattern")
    fig.tight_layout()
    fig.savefig(fig_dir / "hourly_pattern.png")
    plt.close(fig)

    monthly = df.groupby(df["timestamp"].dt.month)["aqi"].median()
    fig, ax = plt.subplots(figsize=(8, 4))
    ax.bar(monthly.index, monthly.values, color="#ff9933")
    ax.set_xticks(range(1, 13))
    ax.set_xlabel("Month")
    ax.set_ylabel("Median AQI")
    ax.set_title("Monthly AQI pattern")
    fig.tight_layout()
    fig.savefig(fig_dir / "monthly_pattern.png")
    plt.close(fig)

    df["is_weekend"] = df["timestamp"].dt.dayofweek >= 5
    wk = df.groupby("is_weekend")["aqi"].median()
    fig, ax = plt.subplots(figsize=(5, 4))
    ax.bar(["Weekday", "Weekend"], [wk.get(False, np.nan), wk.get(True, np.nan)], color=["#336699", "#cc0033"])
    ax.set_ylabel("Median AQI")
    ax.set_title("Weekday vs weekend")
    fig.tight_layout()
    fig.savefig(fig_dir / "weekday_weekend.png")
    plt.close(fig)

    station_med = (
        df.groupby(["station_id", "station_name"], dropna=False)["aqi"].median().sort_values(ascending=False).head(15)
    )
    fig, ax = plt.subplots(figsize=(9, 5))
    labels = [f"{i[0]}" for i in station_med.index]
    ax.barh(labels[::-1], station_med.values[::-1], color="#7e0023")
    ax.set_xlabel("Median AQI")
    ax.set_title("Highest-median stations in the training file")
    fig.tight_layout()
    fig.savefig(fig_dir / "station_comparison.png")
    plt.close(fig)

    if "temperature" in df.columns:
        sample = df.dropna(subset=["temperature", "aqi"]).sample(n=min(8000, int(df["aqi"].notna().sum())), random_state=42)
        fig, ax = plt.subplots(figsize=(6, 5))
        ax.scatter(sample["temperature"], sample["aqi"], s=6, alpha=0.25, c="#cc0033")
        ax.set_xlabel("Temperature (°C)")
        ax.set_ylabel("AQI")
        ax.set_title("Temperature vs AQI (sample)")
        fig.tight_layout()
        fig.savefig(fig_dir / "weather_temperature_aqi.png")
        plt.close(fig)

    cmp_path = resolve_path(cfg["paths"]["reports_dir"]) / "model_comparison.csv"
    if cmp_path.exists():
        cmp = pd.read_csv(cmp_path)
        fig, ax = plt.subplots(figsize=(9, 5))
        for model, grp in cmp.groupby("model"):
            ax.plot(grp["horizon"], grp["mae"], marker="o", label=model)
        ax.set_xlabel("Forecast horizon (hours)")
        ax.set_ylabel("Test MAE")
        ax.set_title("Forecast error by horizon")
        ax.legend(fontsize=8, ncol=2)
        fig.tight_layout()
        fig.savefig(fig_dir / "horizon_error.png")
        plt.close(fig)

    fc_path = resolve_path(cfg["paths"]["processed_dir"]) / "forecasts.csv"
    if fc_path.exists():
        fc = pd.read_csv(fc_path)
        sample_station = fc["station"].iloc[0]
        one = fc[fc["station"] == sample_station]
        fig, ax = plt.subplots(figsize=(11, 4))
        x = np.arange(len(one))
        ax.plot(x, one["predicted_aqi"], color="#1b1b1b", label="Predicted AQI")
        if "lower_bound" in one.columns:
            ax.fill_between(x, one["lower_bound"], one["upper_bound"], color="#336699", alpha=0.25, label="Conformal interval")
        for lo, hi, name, color in AQI_CATEGORIES:
            ax.axhspan(lo, hi, color=color, alpha=0.10, zorder=0)
        ax.set_title(f"72-hour AQI forecast — {sample_station}")
        ax.set_xlabel("Forecast hour")
        ax.set_ylabel("AQI")
        ax.legend()
        fig.tight_layout()
        fig.savefig(fig_dir / "forecast_curve.png")
        plt.close(fig)

    LOGGER.info("Wrote figures to %s", fig_dir)


if __name__ == "__main__":
    write_report_figures()
