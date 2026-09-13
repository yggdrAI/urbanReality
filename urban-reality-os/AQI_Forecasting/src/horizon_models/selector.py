"""Staging-only horizon model selector (does not touch production routing)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib

from src.config import load_config, resolve_path


def candidates_root() -> Path:
    cfg = load_config()
    return resolve_path(cfg["paths"]["models_dir"]) / "trained" / "horizon_candidates"


def load_horizon_candidate(horizon: int, *, enabled: bool = False) -> dict[str, Any] | None:
    """Load staged candidate if present.

    ``enabled`` must be True for callers that intend experimental inference.
    Production forecast paths should leave enabled=False.
    """
    if not enabled:
        return None
    root = candidates_root() / f"h{horizon}"
    meta_path = root / "metadata.json"
    model_path = root / f"candidate_h{horizon}.joblib"
    if not meta_path.exists() or not model_path.exists():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if meta.get("promoted_to_production"):
        # Even if flagged, this helper is staging-only.
        pass
    bundle = joblib.load(model_path)
    return {"metadata": meta, "bundle": bundle, "path": str(model_path)}


def staging_forecast_payload(
    *,
    horizon: int,
    predicted_aqi: float,
    category: str | None,
    model_version: str,
    interval: dict[str, float] | None = None,
    dominant_factors: list[dict[str, Any]] | None = None,
    experimental: bool = True,
) -> dict[str, Any]:
    return {
        "horizon": int(horizon),
        "predicted_aqi": predicted_aqi,
        "category": category,
        "confidence_or_interval": interval,
        "model_version": model_version,
        "dominant_factors": dominant_factors or [],
        "experimental": experimental,
        "production_traffic": False,
    }
