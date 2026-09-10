"""Folium map of NCR stations coloured by latest AQI category."""

from __future__ import annotations

import folium
import pandas as pd

from src.aqi_calculator import category_from_aqi
from src.config import load_locations

CATEGORY_COLOR = {
    "Good": "#009966",
    "Satisfactory": "#ffde33",
    "Moderately Polluted": "#ff9933",
    "Poor": "#cc0033",
    "Very Poor": "#660099",
    "Severe": "#7e0023",
}


def station_map(current: pd.DataFrame) -> folium.Map:
    fmap = folium.Map(location=[28.55, 77.25], zoom_start=9, tiles="CartoDB positron")
    locations = load_locations()["locations"]
    lookup = {}
    for loc in locations.values():
        for st in loc.get("stations", []):
            lookup[st["id"]] = st
    for rec in current.to_dict(orient="records"):
        sid = rec.get("station") or rec.get("station_id")
        meta = lookup.get(sid, {})
        lat = rec.get("latitude") or meta.get("latitude")
        lon = rec.get("longitude") or meta.get("longitude")
        if lat is None or lon is None:
            continue
        aqi = rec.get("aqi") or rec.get("predicted_aqi")
        cat = rec.get("aqi_category")
        if cat is None:
            cat, _ = category_from_aqi(aqi)
        color = CATEGORY_COLOR.get(cat or "", "#666666")
        folium.CircleMarker(
            location=[lat, lon],
            radius=8,
            color=color,
            fill=True,
            fill_color=color,
            fill_opacity=0.85,
            popup=folium.Popup(
                f"<b>{meta.get('name', sid)}</b><br>AQI: {aqi}<br>{cat}",
                max_width=240,
            ),
        ).add_to(fmap)
    return fmap
