"""Download only missing ERA5 months matching the canonical NCR archive format.

Does NOT run bulk download unless ``--execute`` is passed.
Skips months that already validate as present. Resumable via manifest.

Credentials: CDS_URL + CDS_KEY from environment / .env (never hardcoded).
"""

from __future__ import annotations

import argparse
import calendar
import json
import os
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import env  # noqa: E402
from src.era5.io import close_all, is_zip_wrapped_nc, open_era5_datasets  # noqa: E402
from src.utils import save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("download_missing_era5")


def _load_cfg() -> dict:
    return yaml.safe_load((ROOT / "config/era5_acquisition.yaml").read_text(encoding="utf-8"))


def _cds_client():
    import cdsapi

    url = env("CDS_URL", "https://cds.climate.copernicus.eu/api")
    key = env("CDS_KEY")
    # cdsapi also reads ~/.cdsapirc if key not passed
    kwargs = {}
    if url:
        kwargs["url"] = url
    if key:
        kwargs["key"] = key
    return cdsapi.Client(**kwargs) if kwargs else cdsapi.Client()


def _days_in_month(year: int, month: int) -> list[str]:
    n = calendar.monthrange(year, month)[1]
    return [f"{d:02d}" for d in range(1, n + 1)]


def _hours() -> list[str]:
    return [f"{h:02d}:00" for h in range(24)]


def _output_path(cfg: dict, year: int, month: int) -> Path:
    folder = cfg["folder_template"].format(year=year)
    fname = cfg["file_template"].format(year=year, month=month)
    return ROOT / cfg["archive_root"] / folder / fname


def validate_month_file(path: Path, cfg: dict, year: int, month: int) -> dict:
    """Validate structural + temporal + spatial coverage; raise on failure if configured."""
    result = {"path": str(path.as_posix()), "ok": False, "checks": {}}
    if not path.exists() or path.stat().st_size < 1000:
        result["error"] = "missing_or_too_small"
        return result
    if not is_zip_wrapped_nc(path) and not path.suffix.lower() in {".nc", ".nc4"}:
        result["error"] = "unexpected_container"
        return result

    expected_instant = set(cfg["expected_netcdf_variables"]["instant"])
    expected_accum = set(cfg["expected_netcdf_variables"]["accum"])
    datasets = open_era5_datasets(path)
    found: set[str] = set()
    t_min = t_max = None
    n_times = 0
    lat_min = lat_max = lon_min = lon_max = None
    try:
        for _name, ds in datasets:
            found.update(ds.data_vars)
            tname = "valid_time" if "valid_time" in ds.coords or "valid_time" in ds.variables else "time"
            times = pd.to_datetime(np.asarray(ds[tname].values), utc=True)
            n_times = max(n_times, len(times))
            if len(times):
                t_min = times.min() if t_min is None else min(t_min, times.min())
                t_max = times.max() if t_max is None else max(t_max, times.max())
            lat = np.asarray(ds["latitude"].values, dtype=float)
            lon = np.asarray(ds["longitude"].values, dtype=float)
            lat_min = float(lat.min()) if lat_min is None else min(lat_min, float(lat.min()))
            lat_max = float(lat.max()) if lat_max is None else max(lat_max, float(lat.max()))
            lon_min = float(lon.min()) if lon_min is None else min(lon_min, float(lon.min()))
            lon_max = float(lon.max()) if lon_max is None else max(lon_max, float(lon.max()))
    finally:
        close_all(datasets)

    missing_vars = (expected_instant | expected_accum) - found
    expected_hours = calendar.monthrange(year, month)[1] * 24
    month_start = pd.Timestamp(year=year, month=month, day=1, tz="UTC")
    month_end = month_start + pd.offsets.MonthEnd(0) + pd.Timedelta(hours=23)
    area = cfg["area_n_w_s_e"]
    spatial_ok = (
        lat_min is not None
        and abs(lat_min - area[2]) < 0.26
        and abs(lat_max - area[0]) < 0.26
        and abs(lon_min - area[1]) < 0.26
        and abs(lon_max - area[3]) < 0.26
    )
    temporal_ok = (
        t_min is not None
        and t_max is not None
        and t_min <= month_start + pd.Timedelta(hours=1)
        and t_max >= month_end - pd.Timedelta(hours=1)
        and n_times >= int(0.95 * expected_hours)
    )
    result["checks"] = {
        "variables_found": sorted(found),
        "variables_missing": sorted(missing_vars),
        "n_times": n_times,
        "expected_hours": expected_hours,
        "time_first_utc": str(t_min) if t_min is not None else None,
        "time_last_utc": str(t_max) if t_max is not None else None,
        "lat_range": [lat_min, lat_max],
        "lon_range": [lon_min, lon_max],
        "spatial_ok": spatial_ok,
        "temporal_ok": temporal_ok,
        "zip_wrapped": is_zip_wrapped_nc(path),
    }
    result["ok"] = not missing_vars and spatial_ok and temporal_ok
    if not result["ok"]:
        result["error"] = "validation_failed"
    return result


def build_request(cfg: dict, year: int, month: int) -> dict:
    return {
        "product_type": [cfg["product_type"]],
        "variable": list(cfg["variables"]),
        "year": [str(year)],
        "month": [f"{month:02d}"],
        "day": _days_in_month(year, month),
        "time": _hours(),
        "area": list(cfg["area_n_w_s_e"]),
        "grid": list(cfg.get("grid") or ["0.25", "0.25"]),
        "data_format": cfg.get("data_format", "netcdf"),
    }


def download_one(cfg: dict, year: int, month: int, client) -> dict:
    out = _output_path(cfg, year, month)
    out.parent.mkdir(parents=True, exist_ok=True)
    if cfg.get("skip_if_exists", True) and out.exists():
        val = validate_month_file(out, cfg, year, month)
        if val["ok"]:
            return {"year": year, "month": month, "status": "skipped_valid", "path": str(out), "validation": val}
        LOGGER.warning("Existing file failed validation; will re-download: %s (%s)", out, val.get("error"))

    tmp = out.with_suffix(out.suffix + ".partial")
    if tmp.exists():
        tmp.unlink()
    request = build_request(cfg, year, month)
    LOGGER.info("CDS retrieve %s-%02d → %s", year, month, out)
    client.retrieve(cfg["dataset"], request, str(tmp))

    # Normalize to ZIP-wrapped .nc filename like existing archive (keep as CDS returned)
    if zipfile.is_zipfile(tmp):
        # Keep as zip bytes under .nc name (canonical archive style)
        if out.exists():
            out.unlink()
        tmp.rename(out)
    else:
        # Wrap single NetCDF into a zip with expected member names if needed,
        # or store raw nc — existing pipeline accepts both.
        if out.exists():
            out.unlink()
        tmp.rename(out)

    val = validate_month_file(out, cfg, year, month)
    if cfg.get("fail_on_validation_error", True) and not val["ok"]:
        raise RuntimeError(f"Downloaded file failed validation: {out} → {json.dumps(val, default=str)}")
    return {"year": year, "month": month, "status": "downloaded", "path": str(out), "validation": val}


def plan_missing() -> list[dict]:
    miss_path = ROOT / "reports/era5_readiness/missing_months.json"
    if not miss_path.exists():
        raise FileNotFoundError(
            f"{miss_path} missing. Run: python scripts/report_era5_missing_months.py"
        )
    payload = json.loads(miss_path.read_text(encoding="utf-8"))
    cfg = _load_cfg()
    never = set(int(y) for y in (cfg.get("never_download_years") or [2019, 2020]))
    planned = payload.get("missing_download_requests") or []
    # Hard filter: never download intentionally excluded years
    filtered = [p for p in planned if int(p["year"]) not in never]
    return filtered


def main() -> None:
    parser = argparse.ArgumentParser(description="Download missing ERA5 NCR months (canonical format)")
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Actually call CDS. Without this flag, only prints the dry-run plan.",
    )
    parser.add_argument("--limit", type=int, default=0, help="Max months to download (0=all missing)")
    parser.add_argument("--year", type=int, default=None, help="Only this year")
    parser.add_argument("--month", type=int, default=None, help="Only this month (requires --year)")
    args = parser.parse_args()

    cfg = _load_cfg()
    never = set(int(y) for y in (cfg.get("never_download_years") or [2019, 2020]))
    if args.year is not None and args.year in never:
        raise SystemExit(
            f"Refusing to download {args.year}: intentionally excluded from ERA5 experiment "
            f"(never_download_years={sorted(never)})."
        )

    planned = plan_missing()
    if args.year is not None:
        planned = [p for p in planned if p["year"] == args.year]
        if args.month is not None:
            planned = [p for p in planned if int(p["month"]) == args.month]
    if args.limit and args.limit > 0:
        planned = planned[: args.limit]

    manifest = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "execute": bool(args.execute),
        "n_planned": len(planned),
        "planned": planned,
        "never_download_years": sorted(never),
        "note": (
            "2019–2020 are intentionally excluded from the ERA5-enhanced experiment "
            "and are never planned for download by this script."
        ),
        "config": "config/era5_acquisition.yaml",
        "results": [],
    }

    if not planned:
        print("ERA5 experiment archive complete.")
        print(json.dumps({"dry_run": not args.execute, "n_planned": 0, "never_download_years": sorted(never)}, indent=2))
        save_json(manifest, ROOT / "reports/era5_readiness/download_plan_dry_run.json")
        return

    if not args.execute:
        print(json.dumps({"dry_run": True, "n_planned": len(planned), "planned": planned, "never_download_years": sorted(never)}, indent=2))
        print("\nNo download performed. Re-run with --execute when ready.")
        print("Note: 2019/2020 are never required/downloaded for this experiment.")
        save_json(manifest, ROOT / "reports/era5_readiness/download_plan_dry_run.json")
        return

    if not env("CDS_KEY") and not (Path.home() / ".cdsapirc").exists():
        raise RuntimeError(
            "CDS credentials not found. Set CDS_KEY (and optional CDS_URL) in .env "
            "or configure ~/.cdsapirc. Do not hardcode keys."
        )

    client = _cds_client()
    for item in planned:
        year, month = int(item["year"]), int(item["month"])
        if year in never:
            LOGGER.warning("Skipping excluded year %s", year)
            continue
        try:
            result = download_one(cfg, year, month, client)
            manifest["results"].append(result)
            LOGGER.info("%s", result["status"])
        except Exception as exc:  # noqa: BLE001
            manifest["results"].append(
                {"year": year, "month": month, "status": "error", "error": str(exc)}
            )
            save_json(manifest, ROOT / "reports/era5_readiness/download_manifest.json")
            raise

    save_json(manifest, ROOT / "reports/era5_readiness/download_manifest.json")
    print(json.dumps({"downloaded_or_skipped": len(manifest["results"]), "manifest": "reports/era5_readiness/download_manifest.json"}, indent=2))


if __name__ == "__main__":
    main()
