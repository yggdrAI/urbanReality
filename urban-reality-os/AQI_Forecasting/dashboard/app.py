"""Streamlit dashboard for Delhi NCR 72-hour AQI forecasts."""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from streamlit_folium import st_folium

from dashboard.components.map import CATEGORY_COLOR, station_map
from src.aqi_calculator import AQI_CATEGORIES
from src.config import load_config, load_locations, resolve_path
from src.utils import load_json

st.set_page_config(page_title="Delhi NCR Air Quality Forecast", layout="wide")
cfg = load_config()
LOCATIONS = load_locations()["locations"]


@st.cache_data
def load_hourly() -> pd.DataFrame:
    path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not path.exists():
        return pd.DataFrame()
    return pd.read_parquet(path)


@st.cache_data
def load_forecasts() -> pd.DataFrame:
    path = resolve_path(cfg["paths"]["processed_dir"]) / "forecasts.csv"
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path)


@st.cache_data
def load_explain() -> dict:
    path = resolve_path(cfg["paths"]["reports_dir"]) / "explainability" / "global_importance.json"
    if not path.exists():
        return {}
    return load_json(path)


hourly = load_hourly()
forecasts = load_forecasts()
explain = load_explain()

st.title("Delhi NCR Air Quality Forecast")
st.caption(
    "Indian National AQI (CPCB). 72-hour hourly forecast. "
    "Prediction intervals are conformal residuals — not Bayesian confidence. "
    "Canonical API: `/api/v1` (legacy unversioned routes are deprecated aliases)."
)

# Data role / freshness (honest INTERIM labelling)
data_role = (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM")
st.info(
    f"**Data role: {data_role}.** Metrics and maps on this dashboard use the interim "
    "2016–2019-02-23 extract unless a longer archive is configured. "
    "Do not treat displayed skill as final operational 72-hour performance."
)

fresh_path = resolve_path(cfg["paths"]["reports_dir"]) / "factor_availability.json"
# Prefer live freshness summary if API artifacts / handler logic available offline
try:
    from api.handlers import data_freshness_summary

    freshness = data_freshness_summary()
    with st.expander("Data freshness / source status", expanded=False):
        st.json(freshness)
except Exception:
    st.caption("Start the API (`python -m api.app`) for live freshness endpoints under `/api/v1/data-freshness`.")

col_l, col_s = st.columns(2)
location_ids = list(LOCATIONS.keys())
location_id = col_l.selectbox(
    "Location",
    location_ids,
    index=location_ids.index(cfg["dashboard"]["default_location"])
    if cfg["dashboard"]["default_location"] in location_ids
    else 0,
    format_func=lambda x: LOCATIONS[x]["name"],
)
stations = LOCATIONS[location_id]["stations"]
station_ids = [s["id"] for s in stations]
default_station = cfg["dashboard"]["default_station"]
station_id = col_s.selectbox(
    "Monitoring station",
    station_ids,
    index=station_ids.index(default_station) if default_station in station_ids else 0,
    format_func=lambda sid: next(s["name"] for s in stations if s["id"] == sid),
)

latest = pd.DataFrame()
if not hourly.empty:
    subset = hourly[hourly["station_id"] == station_id].sort_values("timestamp")
    if not subset.empty:
        latest = subset.tail(1)

fc = pd.DataFrame()
if not forecasts.empty:
    fc = forecasts[forecasts["station"] == station_id].sort_values("forecast_hour")

c1, c2, c3, c4 = st.columns(4)
if latest.empty:
    c1.metric("Current AQI", "n/a")
    st.warning("Processed data not found. Run `python -m src.pipeline --fast`.")
else:
    aqi_val = latest["aqi"].iloc[0]
    cat = latest["aqi_category"].iloc[0] if "aqi_category" in latest.columns else None
    c1.metric("Current AQI", f"{aqi_val:.0f}" if pd.notna(aqi_val) else "n/a", cat)
    c2.metric("Dominant pollutant", str(latest["dominant_pollutant"].iloc[0]) if "dominant_pollutant" in latest.columns else "n/a")
    c3.metric("Station", station_id)
    c4.metric("Latest timestamp", str(latest["timestamp"].iloc[0])[:16])
    st.caption("If this timestamp is far in the past, live CPCB fetch is not configured. See docs/DATA_SOURCES.md.")

st.subheader("72-hour forecast")
if fc.empty:
    st.info("No forecast file yet. Train models, then run `python -m src.forecast`.")
else:
    fig = go.Figure()
    fig.add_trace(
        go.Scatter(
            x=fc["timestamp"],
            y=fc["predicted_aqi"],
            mode="lines",
            name="Predicted AQI",
            line=dict(color="#1b1b1b", width=2),
        )
    )
    if "lower_bound" in fc.columns:
        fig.add_trace(
            go.Scatter(
                x=pd.concat([fc["timestamp"], fc["timestamp"][::-1]]),
                y=pd.concat([fc["upper_bound"], fc["lower_bound"][::-1]]),
                fill="toself",
                fillcolor="rgba(51,102,153,0.25)",
                line=dict(color="rgba(0,0,0,0)"),
                name="Conformal interval",
            )
        )
    for lo, hi, name, color in AQI_CATEGORIES:
        fig.add_hrect(y0=lo, y1=hi, fillcolor=color, opacity=0.08, line_width=0, annotation_text=name, annotation_position="top left")
    fig.update_layout(height=380, margin=dict(l=20, r=20, t=30, b=20), yaxis_title="AQI", xaxis_title="Time (Asia/Kolkata)")
    st.plotly_chart(fig, use_container_width=True)

    st.dataframe(
        fc[
            [
                c
                for c in [
                    "timestamp",
                    "forecast_hour",
                    "predicted_aqi",
                    "lower_bound",
                    "upper_bound",
                    "aqi_category",
                    "dominant_pollutant",
                    "method",
                    "weather_input_mode",
                    "weather_forecast_applied",
                ]
                if c in fc.columns
            ]
        ],
        use_container_width=True,
        height=280,
    )
    if "weather_forecast_applied" in fc.columns and fc["weather_forecast_applied"].any():
        st.caption("Forecast rows mark when Open-Meteo **current forecast** weather was injected into model features.")
    if "lower_bound" in fc.columns:
        st.caption("Shaded band = prediction interval from conformal absolute residuals (target ~90% on validation-like data).")

pcol, wcol = st.columns(2)
with pcol:
    st.subheader("Pollutants")
    if latest.empty:
        st.write("No pollutant snapshot.")
    else:
        rec = latest.iloc[0]
        for name in ["pm25", "pm10", "no2", "so2", "co", "o3"]:
            st.write(f"**{name.upper()}**: {rec[name]:.2f}" if name in rec and pd.notna(rec[name]) else f"**{name.upper()}**: n/a")
with wcol:
    st.subheader("Weather")
    if latest.empty:
        st.write("No weather snapshot.")
    else:
        rec = latest.iloc[0]
        for name, label in [
            ("temperature", "Temperature (°C)"),
            ("humidity", "Humidity (%)"),
            ("wind_speed", "Wind (m/s)"),
            ("pressure", "Pressure (hPa)"),
            ("precipitation", "Rain (mm)"),
        ]:
            st.write(f"**{label}**: {rec[name]:.2f}" if name in rec and pd.notna(rec[name]) else f"**{label}**: n/a")

# Fire / regional / traffic from model table when available
mt_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"


@st.cache_data
def load_model_table_latest(station: str) -> pd.DataFrame:
    if not mt_path.exists():
        return pd.DataFrame()
    cols_wanted = [
        "timestamp",
        "station_id",
        "location_id",
        "firms_coverage_flag",
        "fire_influence_index",
        "fire_count_200km_24h",
        "upwind_fire_frp_weighted_24h",
        "upwind_aqi",
        "upwind_pm25",
        "neighbor_aqi_idw",
        "pollution_gradient_neighbor",
        "traffic_intensity_proxy",
        "traffic_data_status",
        "dust_risk_proxy",
    ]
    df = pd.read_parquet(mt_path)
    keep = [c for c in cols_wanted if c in df.columns]
    sub = df.loc[df["station_id"] == station, keep].sort_values("timestamp")
    return sub.tail(1) if not sub.empty else sub


fcol, rcol, tcol = st.columns(3)
mt_latest = load_model_table_latest(station_id)
with fcol:
    st.subheader("Fire / stubble")
    if mt_latest.empty:
        st.write("Run feature pipeline for FIRMS features.")
    else:
        r = mt_latest.iloc[0]
        cov = r.get("firms_coverage_flag", 0)
        st.write(f"**FIRMS coverage flag**: {cov}")
        st.caption("Flag=0 ⇒ unknown (not observed-zero). Flag=1 ⇒ detections window covered.")
        for k, label in [
            ("fire_influence_index", "Fire influence index"),
            ("fire_count_200km_24h", "Fire count 200 km / 24h"),
            ("upwind_fire_frp_weighted_24h", "Upwind FRP weighted 24h"),
        ]:
            if k in r.index and pd.notna(r[k]):
                st.write(f"**{label}**: {float(r[k]):.3f}")
with rcol:
    st.subheader("Regional transport")
    if mt_latest.empty:
        st.write("No regional features.")
    else:
        r = mt_latest.iloc[0]
        for k, label in [
            ("upwind_aqi", "Upwind AQI"),
            ("upwind_pm25", "Upwind PM2.5"),
            ("neighbor_aqi_idw", "Neighbour AQI (IDW)"),
            ("pollution_gradient_neighbor", "Pollution gradient"),
        ]:
            if k in r.index and pd.notna(r[k]):
                st.write(f"**{label}**: {float(r[k]):.2f}")
with tcol:
    st.subheader("Traffic indicator")
    if mt_latest.empty or "traffic_intensity_proxy" not in mt_latest.columns:
        st.write("No traffic proxy features.")
    else:
        r = mt_latest.iloc[0]
        st.write(f"**traffic_intensity_proxy**: {float(r['traffic_intensity_proxy']):.3f}")
        status = r.get("traffic_data_status", "PROXY")
        st.warning(f"Status: **{status}** — not measured vehicle counts.")

st.subheader("NCR station map")
map_df = pd.DataFrame()
if not hourly.empty:
    last = hourly.sort_values("timestamp").groupby("station_id").tail(1)
    map_df = last.rename(columns={"station_id": "station"})
if not map_df.empty:
    st_folium(station_map(map_df), width=None, height=420)
else:
    st.write("Map needs processed station coordinates.")

st.subheader("What is driving this forecast? (local explanation)")
st.caption("Predictive associations for the selected station — not causal source apportionment.")
horizon_explain = st.selectbox("Explain horizon (hours)", [1, 6, 12, 24, 48, 72], index=0)
if st.button("Compute local drivers"):
    try:
        from src.explainability import explain_local

        local = explain_local(station_id, horizon=int(horizon_explain))
        st.metric("Model predicted AQI", f"{local.get('predicted_aqi', float('nan')):.1f}")
        st.write(local.get("note", ""))
        pos = local.get("top_positive_contributions") or {}
        if pos:
            st.write("Top contributions pushing AQI **up**")
            st.bar_chart(pd.DataFrame({"contribution": pos}))
        neg = local.get("top_negative_contributions") or {}
        if neg:
            st.write("Top contributions pushing AQI **down**")
            st.bar_chart(pd.DataFrame({"contribution": neg}))
    except Exception as exc:  # noqa: BLE001
        st.warning(f"Local explanation unavailable: {exc}")
else:
    local_path = (
        resolve_path(cfg["paths"]["reports_dir"])
        / "explainability"
        / "local"
        / f"{station_id}_h{horizon_explain}.json"
    )
    if local_path.exists():
        local = load_json(local_path)
        st.write(f"Cached local explanation (`{local_path.name}`)")
        st.json({k: local[k] for k in ("predicted_aqi", "method", "top_positive_contributions", "group_importance_pct", "note") if k in local})

st.subheader("Top factors influencing the 1-hour model")
imp = explain.get("top_shap_mean_abs") or explain.get("top_native_importance") or {}
if not imp:
    st.write("Run `python -m src.explainability` after training.")
else:
    imp_df = pd.DataFrame({"feature": list(imp.keys()), "importance": list(imp.values())})
    st.bar_chart(imp_df.set_index("feature"))
    st.caption(explain.get("note", ""))

st.subheader("Predictive importance by factor group")
st.caption(
    "Shares are normalised model feature importance (SHAP or native). "
    "They are **not** causal claims such as “traffic causes X% of AQI”."
)
groups = explain.get("group_importance_pct") or {}
if not groups:
    gi_path = resolve_path(cfg["paths"]["reports_dir"]) / "explainability" / "group_importance.json"
    if gi_path.exists():
        groups = load_json(gi_path).get("group_importance_pct") or {}
if groups:
    gdf = pd.DataFrame({"group": list(groups.keys()), "pct": list(groups.values())}).set_index("group")
    st.bar_chart(gdf)
    st.dataframe(gdf.rename(columns={"pct": "predictive_importance_pct"}), use_container_width=True)
else:
    st.write("Train and run explainability to populate group shares from the actual model.")

st.subheader("External factor availability")
av_path = resolve_path(cfg["paths"]["reports_dir"]) / "factor_availability.json"
if av_path.exists():
    st.dataframe(pd.DataFrame(load_json(av_path)), use_container_width=True, height=260)
else:
    from src.factors.availability import availability_table

    st.dataframe(pd.DataFrame(availability_table()), use_container_width=True, height=260)

st.subheader("Ablation (Models A–D)")
abl_csv = resolve_path(cfg["paths"]["reports_dir"]) / "ablation_comparison.csv"
abl_sel = resolve_path(cfg["paths"]["reports_dir"]) / "ablation_selection.json"
if abl_csv.exists():
    abl = pd.read_csv(abl_csv)
    if abl_sel.exists():
        sel = load_json(abl_sel)
        st.write(f"Validation winner: **{sel.get('winner_ablation_set')}** — {sel.get('selection_rule')}")
    pivot = abl.pivot_table(index="ablation_set", columns="horizon", values="test_mae")
    st.dataframe(pivot, use_container_width=True)
else:
    st.write("Run `python -m src.ablation` (or the full pipeline) for A–D comparison.")

st.subheader("MODEL SCENARIOS (what-if)")
st.warning(
    "These are counterfactual **model scores** after scaling selected features. "
    "They are not real-world forecasts and do not establish causation."
)
sc_path = resolve_path(cfg["paths"]["reports_dir"]) / "scenarios" / f"{station_id}_whatif.json"
if sc_path.exists():
    sc = load_json(sc_path)
    st.write(sc.get("disclaimer", ""))
    st.metric("Baseline predicted AQI (h=1)", sc.get("baseline_predicted_aqi_h1"))
    st.dataframe(pd.DataFrame(sc.get("scenarios") or []), use_container_width=True)
else:
    st.write("Run `python -m src.scenarios --station DEL_AV` after training.")

st.subheader("Validation extras (INTERIM)")
wf = resolve_path(cfg["paths"]["reports_dir"]) / "walk_forward_summary.csv"
ea = resolve_path(cfg["paths"]["reports_dir"]) / "error_analysis.csv"
ens = resolve_path(cfg["paths"]["reports_dir"]) / "ensemble_selection.json"
pathw = resolve_path(cfg["paths"]["reports_dir"]) / "pathway_selection.json"
v1, v2 = st.columns(2)
with v1:
    if wf.exists():
        st.write("Walk-forward summary (HGB fold means)")
        st.dataframe(pd.read_csv(wf).head(20), use_container_width=True, height=220)
    else:
        st.write("Run `python run_pipeline.py --stage walk_forward`.")
with v2:
    if ea.exists():
        err = pd.read_csv(ea)
        st.write("Error analysis (by horizon)")
        st.dataframe(err[err["group"] == "by_horizon"], use_container_width=True, height=220)
    else:
        st.write("Run `python run_pipeline.py --stage error_analysis`.")
if ens.exists():
    st.write("Ensemble decision:", load_json(ens))
if pathw.exists():
    st.write("Pollutant-pathway decision:", load_json(pathw))
