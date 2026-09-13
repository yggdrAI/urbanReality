"""Load the frozen canonical ERA5 feature schema (SSOT).

Authoritative file: ``config/era5_feature_schema.yaml``.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from src.config import resolve_path


SCHEMA_REL = "config/era5_feature_schema.yaml"


@lru_cache(maxsize=1)
def load_era5_feature_schema() -> dict[str, Any]:
    path = resolve_path(SCHEMA_REL)
    if not path.exists():
        raise FileNotFoundError(f"Missing ERA5 schema SSOT: {path}")
    with path.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh) or {}
    if not data.get("canonical_base_features"):
        raise ValueError(f"{path} missing canonical_base_features")
    return data


def schema_path() -> Path:
    return resolve_path(SCHEMA_REL)


def canonical_era5_feature_names(*, include_meta: bool = True, include_derived: bool = True) -> list[str]:
    """Expand yaml into concrete column names used in processed parquet / training."""
    sch = load_era5_feature_schema()
    names: list[str] = list(sch.get("canonical_base_features") or [])

    lag_spec = dict(sch.get("canonical_lag_features") or {})
    blh_alias = str(sch.get("blh_lag_alias") or "era5_blh")
    for base, hours in lag_spec.items():
        for h in hours or []:
            if base == "era5_boundary_layer_height":
                names.append(f"{blh_alias}_lag_{int(h)}h")
            else:
                names.append(f"{base}_lag_{int(h)}h")

    roll_spec = dict(sch.get("canonical_roll_features") or {})
    for base, hours in roll_spec.items():
        for h in hours or []:
            if base == "era5_boundary_layer_height":
                names.append(f"{blh_alias}_roll_{int(h)}h")
            else:
                names.append(f"{base}_roll_{int(h)}h")

    if include_derived:
        names.extend(list(sch.get("derived_features") or []))
    if include_meta:
        names.extend(list(sch.get("meta_features") or []))

    # Preserve order, drop dupes
    seen: set[str] = set()
    out: list[str] = []
    for n in names:
        if n not in seen:
            seen.add(n)
            out.append(n)
    return out


def production_legacy_aliases() -> dict[str, str]:
    return dict(load_era5_feature_schema().get("production_legacy_aliases") or {})


def is_legacy_era5_name(name: str) -> bool:
    return str(name) in production_legacy_aliases()


def strip_all_era5_names(cols: list[str]) -> list[str]:
    """Baseline production features without any era5_* (legacy or canonical)."""
    return [c for c in cols if not str(c).startswith("era5_")]
