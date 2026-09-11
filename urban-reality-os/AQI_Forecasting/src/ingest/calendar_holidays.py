"""Central-gov Delhi/New Delhi holiday notification reference → calendar features.

Raw CSV is immutable. Scope is **not** universal NCR — features are labelled
``central_gov_delhi_holiday_*`` and must not be described as city-wide closures.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path, timezone_name
from src.utils import ensure_ist, setup_logging, write_parquet

LOGGER = setup_logging("ingest.calendar_holidays")

RAW_CSV = "data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv"
PDF_GLOB = "Holidays*.pdf"


def raw_calendar_dir() -> Path:
    return resolve_path("data/raw/calendar")


def load_holiday_reference(path: Path | None = None) -> pd.DataFrame:
    path = path or resolve_path(RAW_CSV)
    df = pd.read_csv(path)
    df["date"] = pd.to_datetime(df["date"], errors="coerce").dt.normalize()
    if "observed" in df.columns:
        df["observed_date"] = pd.to_datetime(df["observed"], errors="coerce").dt.normalize()
    else:
        df["observed_date"] = pd.NaT
    return df


def inventory_holidays(path: Path | None = None) -> dict[str, Any]:
    df = load_holiday_reference(path)
    return {
        "path": str(path or resolve_path(RAW_CSV)),
        "rows": int(len(df)),
        "columns": list(df.columns),
        "date_min": str(df["date"].min().date()) if df["date"].notna().any() else None,
        "date_max": str(df["date"].max().date()) if df["date"].notna().any() else None,
        "scopes": df["scope"].value_counts(dropna=False).to_dict() if "scope" in df.columns else {},
        "record_status": df["record_status"].value_counts(dropna=False).to_dict()
        if "record_status" in df.columns
        else {},
        "source_host_status": df["source_host_status"].value_counts(dropna=False).to_dict()
        if "source_host_status" in df.columns
        else {},
        "duplicate_date_name": int(df.duplicated(["date", "holiday_name"]).sum())
        if {"date", "holiday_name"}.issubset(df.columns)
        else None,
        "scope_warning": "Central government offices in Delhi/New Delhi — NOT all NCR offices",
        "raw_immutable": True,
    }


def find_holiday_pdf() -> Path | None:
    d = raw_calendar_dir()
    if not d.exists():
        return None
    hits = sorted(d.glob(PDF_GLOB))
    return hits[0] if hits else None


def validate_pdf_against_csv() -> dict[str, Any]:
    """Attempt PDF vs CSV validation for 2026.

    The 2026 notification PDF in this repo is image-based (no extractable text with
    pypdf). Automated date comparison is therefore BLOCKED without OCR.
    """
    pdf = find_holiday_pdf()
    csv_path = resolve_path(RAW_CSV)
    ref = load_holiday_reference(csv_path)
    y2026 = ref[ref["date"].dt.year == 2026].copy()
    result: dict[str, Any] = {
        "pdf_path": str(pdf) if pdf else None,
        "pdf_found": pdf is not None,
        "pdf_bytes": int(pdf.stat().st_size) if pdf else 0,
        "csv_2026_rows": int(len(y2026)),
        "csv_2026_dates": [str(d.date()) for d in y2026["date"].dropna().sort_values()],
        "csv_2026_names": y2026["holiday_name"].astype(str).tolist(),
        "text_extraction": "failed_or_empty",
        "validation_status": "BLOCKED_NO_OCR",
        "note": (
            "PDF appears scanned/image-based; pypdf extracted negligible text. "
            "Do not silently overwrite CSV. Manual/OCR validation required before "
            "claiming PDF↔CSV agreement."
        ),
        "discrepancies": [],
    }
    if pdf is None:
        result["validation_status"] = "MISSING_PDF"
        result["note"] = "Expected Holidays_2026*.pdf under data/raw/calendar/ — not found."
        return result

    try:
        from pypdf import PdfReader

        reader = PdfReader(str(pdf))
        text = "\n".join((page.extract_text() or "") for page in reader.pages)
        interim = resolve_path("data/interim/calendar")
        interim.mkdir(parents=True, exist_ok=True)
        (interim / "holidays_2026_pdf_extracted.txt").write_text(text, encoding="utf-8")
        result["pdf_pages"] = len(reader.pages)
        result["extracted_chars"] = len(text.strip())
        if len(text.strip()) < 50:
            result["text_extraction"] = "image_based_or_empty"
            result["validation_status"] = "BLOCKED_NO_OCR"
        else:
            result["text_extraction"] = "ok"
            # Soft check: count how many CSV 2026 holiday name tokens appear in PDF text
            found = []
            missing = []
            low = text.lower()
            for _, row in y2026.iterrows():
                name = str(row["holiday_name"])
                # crude token presence
                key = re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()
                if key and key.split()[0] in low:
                    found.append(name)
                else:
                    missing.append(name)
            result["names_found_in_pdf_text"] = found
            result["names_missing_from_pdf_text"] = missing
            result["validation_status"] = "PARTIAL_TEXT_MATCH" if found else "UNVERIFIED"
            result["discrepancies"] = missing
    except Exception as exc:  # noqa: BLE001
        result["validation_status"] = "BLOCKED_PDF_ERROR"
        result["error"] = str(exc)
    return result


def build_holiday_feature_table(ref: pd.DataFrame | None = None) -> pd.DataFrame:
    """One row per notification date with scope-aware flags (not NCR-universal)."""
    ref = load_holiday_reference() if ref is None else ref.copy()
    ref = ref.dropna(subset=["date"])
    # Effective date: observed if present else notification date
    ref["effective_date"] = ref["observed_date"].fillna(ref["date"])
    ref["is_central_gov_delhi_notification"] = 1
    ref["applies_all_ncr"] = 0  # explicit: does NOT generalize
    ref["scope_is_du_only"] = (
        ref["scope"].astype(str).str.contains("University of Delhi", case=False, na=False)
    ).astype(int)
    keep = [
        "date",
        "effective_date",
        "holiday_name",
        "scope",
        "observed_date",
        "record_status",
        "amendment_warning",
        "official_source_url",
        "is_central_gov_delhi_notification",
        "applies_all_ncr",
        "scope_is_du_only",
    ]
    return ref[[c for c in keep if c in ref.columns]].drop_duplicates().sort_values("effective_date")


def add_official_holiday_features(df: pd.DataFrame) -> pd.DataFrame:
    """Attach scope-limited holiday features using notification dates known by year.

    Leakage note: annual gazetted lists are typically published the prior year;
    we use the notification ``date``/``effective_date`` as civil-calendar features.
    ``amendment_warning`` rows remain flagged — we do not invent amendment corrections.
    """
    out = df.copy()
    path = resolve_path("data/processed/calendar/central_gov_delhi_holidays.parquet")
    if not path.exists():
        LOGGER.warning("Holiday feature table missing; skipping official holiday features.")
        out["is_central_gov_delhi_holiday"] = 0
        out["central_gov_delhi_holiday_scope_limited"] = 1
        out["days_to_central_gov_delhi_holiday"] = np.nan
        out["days_after_central_gov_delhi_holiday"] = np.nan
        out["holiday_calendar_data_status"] = "UNAVAILABLE"
        return out

    hol = pd.read_parquet(path)
    hol["effective_date"] = pd.to_datetime(hol["effective_date"]).dt.normalize()
    ts = pd.to_datetime(out["timestamp"])
    if getattr(ts.dt, "tz", None) is not None:
        local = ts.dt.tz_convert(timezone_name())
    else:
        local = ts.dt.tz_localize(timezone_name())
    # Civil dates in Asia/Kolkata (tz-naive midnight for joins; unify datetime64[ns])
    cal_date = pd.to_datetime(local.dt.strftime("%Y-%m-%d"))
    holiday_days = set(pd.to_datetime(hol["effective_date"]).dt.normalize().dt.date.tolist())
    out["is_central_gov_delhi_holiday"] = cal_date.dt.date.map(lambda d: int(d in holiday_days)).astype(float)
    out["central_gov_delhi_holiday_scope_limited"] = 1.0
    out["applies_all_ncr_holiday"] = 0.0

    hol_sorted = pd.DataFrame(
        {
            "holiday_date": pd.to_datetime(
                pd.to_datetime(hol["effective_date"]).dt.strftime("%Y-%m-%d").unique()
            )
        }
    ).sort_values("holiday_date")
    base = pd.DataFrame({"date": pd.to_datetime(sorted(cal_date.unique()))}).sort_values("date")
    fwd = pd.merge_asof(
        base,
        hol_sorted.rename(columns={"holiday_date": "next_h"}),
        left_on="date",
        right_on="next_h",
        direction="forward",
    )
    bwd = pd.merge_asof(
        base,
        hol_sorted.rename(columns={"holiday_date": "prev_h"}),
        left_on="date",
        right_on="prev_h",
        direction="backward",
    )
    prox = base.merge(fwd, on="date").merge(bwd, on="date")
    prox["days_to_central_gov_delhi_holiday"] = (prox["next_h"] - prox["date"]).dt.days.astype(float)
    prox["days_after_central_gov_delhi_holiday"] = (prox["date"] - prox["prev_h"]).dt.days.astype(float)
    out = out.copy()
    out["_cal_date"] = cal_date
    out = out.merge(
        prox[["date", "days_to_central_gov_delhi_holiday", "days_after_central_gov_delhi_holiday"]],
        left_on="_cal_date",
        right_on="date",
        how="left",
    )
    out = out.drop(columns=["_cal_date", "date"], errors="ignore")
    out["holiday_calendar_data_status"] = "AVAILABLE_SCOPE_LIMITED"
    LOGGER.info(
        "Added central-gov Delhi holiday features (scope-limited; not all-NCR). holiday_hours=%s",
        int(out["is_central_gov_delhi_holiday"].fillna(0).sum()),
    )
    return out


def write_calendar_outputs() -> dict[str, Any]:
    inv = inventory_holidays()
    pdf_val = validate_pdf_against_csv()
    feat = build_holiday_feature_table()
    out_dir = resolve_path("data/processed/calendar")
    out_dir.mkdir(parents=True, exist_ok=True)
    write_parquet(feat, out_dir / "central_gov_delhi_holidays.parquet")
    feat.to_csv(out_dir / "central_gov_delhi_holidays.csv", index=False)
    report = {
        "inventory": inv,
        "pdf_validation": pdf_val,
        "n_feature_rows": int(len(feat)),
        "outputs": {
            "parquet": str(out_dir / "central_gov_delhi_holidays.parquet"),
            "csv": str(out_dir / "central_gov_delhi_holidays.csv"),
        },
    }
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "calendar_holiday_ingest.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Wrote holiday calendar features (%s rows). PDF validation=%s", len(feat), pdf_val.get("validation_status"))
    return report


if __name__ == "__main__":
    write_calendar_outputs()
