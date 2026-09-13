"""Horizon-specific feature recipe helpers (staging candidates only)."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import yaml

from src.config import resolve_path
from src.era5.schema import canonical_era5_feature_names, strip_all_era5_names


RECIPES_REL = "config/horizon_feature_recipes.yaml"


@lru_cache(maxsize=1)
def load_horizon_recipes() -> dict[str, Any]:
    path = resolve_path(RECIPES_REL)
    with path.open(encoding="utf-8") as fh:
        return yaml.safe_load(fh) or {}


def _match(name: str, exact: set[str], prefixes: list[str], contains: list[str] | None = None) -> bool:
    if name in exact:
        return True
    if any(name.startswith(p) for p in prefixes):
        return True
    if contains and any(tok in name for tok in contains):
        return True
    return False


def classify_recipe_group(name: str, recipes: dict[str, Any] | None = None) -> str:
    recipes = recipes or load_horizon_recipes()
    g = recipes.get("groups") or {}
    if str(name).startswith("era5_"):
        return "era5"
    if "_x_" in name:
        return "interactions"
    if _match(name, set(g.get("pollution_exact") or []), list(g.get("pollution_prefixes") or [])):
        return "pollution"
    if _match(name, set(g.get("temporal_exact") or []), []):
        return "temporal"
    if _match(name, set(g.get("weather_exact") or []), list(g.get("weather_prefixes") or [])):
        return "weather"
    if _match(
        name,
        set(g.get("spatial_selected_exact") or []),
        list(g.get("spatial_selected_prefixes") or []),
    ):
        return "spatial"
    return "other"


def build_feature_list(
    available_cols: list[str],
    *,
    horizon: int,
    include_era5: bool,
    include_future_weather: bool,
    include_spatial: bool,
    include_interactions: bool,
    production_baseline: bool = False,
) -> list[str]:
    """Assemble ordered feature list for a recipe or full production baseline."""
    recipes = load_horizon_recipes()
    g = recipes.get("groups") or {}
    blocked = set(g.get("blocked_exact") or [])
    blocked_pref = list(g.get("blocked_prefixes") or [])

    if production_baseline:
        # All numeric production features except targets/ids; strip none of legacy era5 if present
        out = []
        for c in available_cols:
            if c in blocked or any(c.startswith(p) for p in blocked_pref):
                continue
            out.append(c)
        return out

    keep: list[str] = []
    for c in available_cols:
        if c in blocked or any(c.startswith(p) for p in blocked_pref):
            continue
        grp = classify_recipe_group(c, recipes)
        if grp == "pollution" or grp == "temporal":
            keep.append(c)
        elif grp == "weather" and include_future_weather:
            keep.append(c)
        elif grp == "era5" and include_era5:
            keep.append(c)
        elif grp == "spatial" and include_spatial:
            keep.append(c)
        elif grp == "interactions" and include_interactions:
            keep.append(c)
    # Canonical ERA5 order preference when present
    if include_era5:
        canon = [c for c in canonical_era5_feature_names() if c in available_cols and c not in keep]
        keep.extend(canon)
    # Stable unique
    seen: set[str] = set()
    ordered: list[str] = []
    for c in keep:
        if c not in seen:
            seen.add(c)
            ordered.append(c)
    if not include_era5:
        ordered = strip_all_era5_names(ordered)
    return ordered


def ablation_specs(horizon: int) -> dict[str, dict[str, bool]]:
    """Validation-only ablation configs (never select on test)."""
    if horizon == 12:
        return {
            "A_PT": dict(include_era5=False, include_future_weather=False, include_spatial=False, include_interactions=False),
            "B_PT_W": dict(include_era5=False, include_future_weather=True, include_spatial=False, include_interactions=False),
            "C_PT_W_S": dict(include_era5=False, include_future_weather=True, include_spatial=True, include_interactions=False),
            "D_production_family": dict(production_baseline=True),
        }
    # 48 / 72
    return {
        "A_PT": dict(include_era5=False, include_future_weather=False, include_spatial=False, include_interactions=False),
        "B_PT_ERA5": dict(include_era5=True, include_future_weather=False, include_spatial=False, include_interactions=False),
        "C_PT_W": dict(include_era5=False, include_future_weather=True, include_spatial=False, include_interactions=False),
        "D_PT_ERA5_W": dict(include_era5=True, include_future_weather=True, include_spatial=False, include_interactions=False),
        "E_PT_ERA5_W_S": dict(include_era5=True, include_future_weather=True, include_spatial=True, include_interactions=False),
        "F_full_recipe": dict(
            include_era5=True,
            include_future_weather=True,
            include_spatial=True,
            include_interactions=(horizon == 72),
        ),
    }


def primary_recipe_flags(horizon: int) -> dict[str, bool]:
    recipes = load_horizon_recipes()
    horizons = recipes.get("horizons") or {}
    spec = horizons.get(horizon) or horizons.get(str(horizon)) or {}
    return {
        "include_era5": bool(spec.get("include_era5")),
        "include_future_weather": bool(spec.get("include_future_weather")),
        "include_spatial": bool(spec.get("include_spatial_selected")),
        "include_interactions": bool(spec.get("include_interactions")),
    }
