from pathlib import Path

import pandas as pd
import xarray as xr

# ============================================================
# PROJECT PATHS
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parents[2]

RAW_DIR = PROJECT_ROOT / "data" / "raw" / "weather"
PROCESSED_DIR = PROJECT_ROOT / "data" / "processed"

PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

# ============================================================
# FILES
# ============================================================

PBL_INPUT = RAW_DIR / "era5_pbl_2024_nov.nc"
PRECIP_INPUT = RAW_DIR / "era5_precip_2024_nov.nc"

PBL_OUTPUT = PROCESSED_DIR / "pbl.parquet"
PRECIP_OUTPUT = PROCESSED_DIR / "precip.parquet"

# ============================================================
# PROCESS PBL
# ============================================================

print("=" * 60)
print("PROCESSING BOUNDARY LAYER HEIGHT")
print("=" * 60)

ds_pbl = xr.open_dataset(PBL_INPUT)

print("Variables:", list(ds_pbl.data_vars))
print("Dimensions:", ds_pbl.dims)

pbl_df = (
    ds_pbl["blh"]
    .to_dataframe(name="pbl_height_m")
    .reset_index()
)

# Keep only useful columns
pbl_df = pbl_df[
    [
        "valid_time",
        "latitude",
        "longitude",
        "pbl_height_m",
    ]
]

# Rename timestamp
pbl_df = pbl_df.rename(
    columns={
        "valid_time": "timestamp_utc"
    }
)

# Ensure UTC-aware timestamp
pbl_df["timestamp_utc"] = pd.to_datetime(
    pbl_df["timestamp_utc"],
    utc=True
)

# Sort
pbl_df = pbl_df.sort_values(
    ["timestamp_utc", "latitude", "longitude"]
).reset_index(drop=True)

# Save
pbl_df.to_parquet(
    PBL_OUTPUT,
    index=False
)

print("\nPBL output:")
print("Rows:", len(pbl_df))
print("Columns:", list(pbl_df.columns))
print("Missing:")
print(pbl_df.isna().sum())
print("Saved:", PBL_OUTPUT)

# ============================================================
# PROCESS PRECIPITATION
# ============================================================

print("\n" + "=" * 60)
print("PROCESSING PRECIPITATION")
print("=" * 60)

ds_precip = xr.open_dataset(PRECIP_INPUT)

print("Variables:", list(ds_precip.data_vars))
print("Dimensions:", ds_precip.dims)

precip_df = (
    ds_precip["tp"]
    .to_dataframe(name="precipitation_m")
    .reset_index()
)

# Keep useful columns
precip_df = precip_df[
    [
        "valid_time",
        "latitude",
        "longitude",
        "precipitation_m",
    ]
]

# Rename timestamp
precip_df = precip_df.rename(
    columns={
        "valid_time": "timestamp_utc"
    }
)

# Ensure UTC-aware timestamp
precip_df["timestamp_utc"] = pd.to_datetime(
    precip_df["timestamp_utc"],
    utc=True
)

# Convert metres to millimetres
precip_df["precipitation_mm"] = (
    precip_df["precipitation_m"] * 1000.0
)

# Sort
precip_df = precip_df.sort_values(
    ["timestamp_utc", "latitude", "longitude"]
).reset_index(drop=True)

# Save
precip_df.to_parquet(
    PRECIP_OUTPUT,
    index=False
)

print("\nPrecipitation output:")
print("Rows:", len(precip_df))
print("Columns:", list(precip_df.columns))
print("Missing:")
print(precip_df.isna().sum())
print(
    "Precipitation range (mm):",
    precip_df["precipitation_mm"].min(),
    "to",
    precip_df["precipitation_mm"].max()
)
print("Saved:", PRECIP_OUTPUT)

# ============================================================
# CLOSE DATASETS
# ============================================================

ds_pbl.close()
ds_precip.close()

print("\n" + "=" * 60)
print("PROCESSING COMPLETE")
print("=" * 60)
