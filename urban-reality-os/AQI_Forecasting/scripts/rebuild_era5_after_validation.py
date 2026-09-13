"""Rebuild ERA5 station features only after archive validation succeeds.

Creates a versioned manifest; does not delete raw .nc files.
Processed parquet is replaced only after a successful build, with prior
manifest retained under data/processed/era5/versions/.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.utils import save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("rebuild_era5_gated")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--force",
        action="store_true",
        help="Rebuild even if validation reports missing months (NOT for production).",
    )
    parser.add_argument(
        "--also-training-table",
        action="store_true",
        help="Also run scripts/build_training_dataset.py after features.",
    )
    args = parser.parse_args()

    val_path = ROOT / "reports/era5_readiness/validation_summary.json"
    if not val_path.exists():
        LOGGER.error("Run python scripts/validate_era5_archive_coverage.py first")
        return 2
    summary = json.loads(val_path.read_text(encoding="utf-8"))
    if not summary.get("ready_to_rebuild_features") and not args.force:
        LOGGER.error(
            "Archive validation not ready: %s. Supply missing months, re-validate, then rebuild. "
            "Use --force only for experimental rebuilds on incomplete archives.",
            summary.get("blocker"),
        )
        return 2

    # Snapshot prior processed artifact metadata
    proc = ROOT / "data/processed/era5"
    versions = proc / "versions"
    versions.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    prior = proc / "station_hourly.parquet"
    if prior.exists():
        dest = versions / f"station_hourly_{stamp}.parquet"
        shutil.copy2(prior, dest)
        LOGGER.info("Retained prior processed table → %s", dest)

    import importlib.util

    def _load_script(name: str, filename: str):
        path = ROOT / "scripts" / filename
        spec = importlib.util.spec_from_file_location(name, path)
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)
        return mod

    build_mod = _load_script("build_era5_features", "build_era5_features.py")
    out = build_mod.build_era5_features()
    manifest = {
        "version_id": stamp,
        "forced": bool(args.force),
        "validation_summary": summary,
        "output": str(out),
        "built_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    save_json(manifest, proc / "build_version.json")
    save_json(manifest, versions / f"build_version_{stamp}.json")
    LOGGER.info("Rebuild complete version=%s", stamp)

    if args.also_training_table:
        train_mod = _load_script("build_training_dataset", "build_training_dataset.py")
        tpath = train_mod.build_training_dataset(rebuild_features=False)
        LOGGER.info("Training table → %s", tpath)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
