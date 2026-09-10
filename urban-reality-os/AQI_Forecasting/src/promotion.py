"""Candidate model promotion with explicit gates (never blind overwrite)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from src.config import load_config, resolve_path
from src.utils import load_json, save_json, setup_logging

LOGGER = setup_logging("promotion")


def _h1_valid_mae(registry: dict[str, Any], family: str | None = None) -> float | None:
    fam = family or registry.get("production_model")
    if not fam:
        return None
    rows = [
        m
        for m in registry.get("models", [])
        if m.get("name") == fam and m.get("horizon") == 1 and m.get("metrics_valid")
    ]
    if not rows:
        return None
    return rows[0]["metrics_valid"].get("mae")


def decide_promotion(
    previous: dict[str, Any] | None,
    candidate: dict[str, Any],
    *,
    require_improvement: bool = True,
    data_role: str | None = None,
) -> dict[str, Any]:
    """Return a promotion decision without mutating disk state."""
    role = data_role or (load_config().get("data") or {}).get("role", "DEVELOPMENT_INTERIM")
    decision: dict[str, Any] = {
        "decided_at": datetime.now(timezone.utc).isoformat(),
        "data_role": role,
        "require_improvement": require_improvement,
        "previous_production": (previous or {}).get("production_model"),
        "candidate_production": candidate.get("production_model"),
        "promote": False,
        "reason": "",
        "blockers": [],
    }

    if role == "DEVELOPMENT_INTERIM" and require_improvement:
        # Still allow local candidate comparison, but flag that final ops promotion is blocked.
        decision["blockers"].append(
            "data_role=DEVELOPMENT_INTERIM — do not treat promotion as final operational cutover "
            "until a longer validated archive is supplied."
        )

    if not previous or not previous.get("production_model"):
        decision["promote"] = True
        decision["reason"] = "No previous production model; accepting candidate."
        return decision

    old_mae = _h1_valid_mae(previous)
    new_mae = _h1_valid_mae(candidate)
    decision["previous_h1_valid_mae"] = old_mae
    decision["candidate_h1_valid_mae"] = new_mae

    if old_mae is None or new_mae is None:
        decision["promote"] = False
        decision["reason"] = "Missing h=1 validation MAE on previous or candidate; refusing blind promote."
        decision["blockers"].append("missing_mae")
        return decision

    if require_improvement and new_mae >= old_mae:
        decision["promote"] = False
        decision["reason"] = (
            f"Candidate h=1 valid MAE {new_mae:.4f} is not better than previous {old_mae:.4f}."
        )
        decision["retained_production"] = previous.get("production_model")
        return decision

    decision["promote"] = True
    decision["reason"] = (
        f"Candidate h=1 valid MAE {new_mae:.4f} improves on previous {old_mae:.4f}."
        if require_improvement
        else "Improvement not required; candidate accepted."
    )
    return decision


def apply_promotion(
    previous: dict[str, Any] | None,
    candidate: dict[str, Any],
    *,
    registry_path=None,
) -> dict[str, Any]:
    """Apply decide_promotion and write registry + promotion report."""
    cfg = load_config()
    path = registry_path or (resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json")
    decision = decide_promotion(previous, candidate)
    out = dict(candidate)
    out["promotion"] = decision
    if not decision["promote"] and previous and previous.get("production_model"):
        out["production_model"] = previous["production_model"]
        out["previous_retained"] = True
    save_json(out, path)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    save_json(decision, reports / "promotion_decision.json")
    LOGGER.info("Promotion decision: promote=%s (%s)", decision["promote"], decision["reason"])
    return out
