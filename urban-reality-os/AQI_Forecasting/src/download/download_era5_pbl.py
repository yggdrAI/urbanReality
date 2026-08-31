from pathlib import Path
import zipfile
import shutil
import cdsapi

# ============================================================
# PROJECT PATHS
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parents[2]
RAW_WEATHER_DIR = PROJECT_ROOT / "data" / "raw" / "weather"
RAW_WEATHER_DIR.mkdir(parents=True, exist_ok=True)

FINAL_FILE = RAW_WEATHER_DIR / "era5_pbl_2024_nov.nc"
PRECIP_FILE = RAW_WEATHER_DIR / "era5_precip_2024_nov.nc"
DOWNLOAD_FILE = RAW_WEATHER_DIR / "era5_pbl_2024_nov_download"

# ============================================================
# DOWNLOAD FROM CDS
# ============================================================

client = cdsapi.Client()

print("Starting ERA5 PBL + precipitation download...")
print(f"Temporary file: {DOWNLOAD_FILE}")
print(f"Final file:     {FINAL_FILE}")

client.retrieve(
    "reanalysis-era5-single-levels",
    {
        "product_type": "reanalysis",
        "variable": [
            "boundary_layer_height",
            "total_precipitation",
        ],
        "year": "2024",
        "month": "11",
        "day": [
            "01", "02", "03", "04", "05",
            "06", "07", "08", "09", "10",
            "11", "12", "13", "14", "15",
            "16", "17", "18", "19", "20",
            "21", "22", "23", "24", "25",
            "26", "27", "28", "29", "30",
        ],
        "time": [
            "00:00", "01:00", "02:00", "03:00",
            "04:00", "05:00", "06:00", "07:00",
            "08:00", "09:00", "10:00", "11:00",
            "12:00", "13:00", "14:00", "15:00",
            "16:00", "17:00", "18:00", "19:00",
            "20:00", "21:00", "22:00", "23:00",
        ],
        "area": [
            32.5,
            73.0,
            26.0,
            80.5,
        ],
        "format": "netcdf",
    },
    str(DOWNLOAD_FILE),
)

# ============================================================
# IDENTIFY DOWNLOAD FORMAT
# ============================================================

print("\nDownload finished.")

with open(DOWNLOAD_FILE, "rb") as f:
    first_bytes = f.read(4)

print("First bytes:", first_bytes)

# ============================================================
# HANDLE ZIP RESPONSE
# ============================================================

if first_bytes == b"PK\x03\x04":
    print("CDS returned a ZIP archive.")
    print("Extracting...")

    extract_dir = RAW_WEATHER_DIR / "era5_pbl_extract"

    if extract_dir.exists():
        shutil.rmtree(extract_dir)

    extract_dir.mkdir(parents=True)

    with zipfile.ZipFile(DOWNLOAD_FILE, "r") as z:
        z.extractall(extract_dir)

    # ============================================================
    # FIND THE TWO NETCDF FILES
    # ============================================================

    nc_files = list(extract_dir.rglob("*.nc"))

    if not nc_files:
        raise RuntimeError(
            "ZIP was downloaded successfully, but no .nc files were found inside it."
        )

    print("\nNetCDF files found:")
    for f in nc_files:
        print(" -", f.name)

    # ============================================================
    # IDENTIFY ACCUMULATED PRECIPITATION FILE
    # ============================================================

    accum_files = [
        f for f in nc_files
        if "accum" in f.name.lower()
    ]

    # ============================================================
    # IDENTIFY INSTANTANEOUS FILE
    # ============================================================

    instant_files = [
        f for f in nc_files
        if "instant" in f.name.lower()
    ]

    if not accum_files:
        raise RuntimeError(
            "Could not find the accumulated precipitation NetCDF."
        )

    if not instant_files:
        raise RuntimeError(
            "Could not find the instantaneous NetCDF containing boundary-layer variables."
        )

    precip_source = accum_files[0]
    instant_source = instant_files[0]

    print("\nSelected files:")
    print("Precipitation:", precip_source)
    print("Instant/PBL:  ", instant_source)

    # ============================================================
    # SAVE THEM SEPARATELY
    # ============================================================

    shutil.copy2(precip_source, PRECIP_FILE)
    shutil.copy2(instant_source, FINAL_FILE)

    print("\nSaved precipitation file:")
    print(PRECIP_FILE)

    print("\nSaved PBL/instant file:")
    print(FINAL_FILE)

    shutil.rmtree(extract_dir)

# ============================================================
# HANDLE DIRECT NETCDF RESPONSE
# ============================================================

else:
    print("CDS returned a direct NetCDF file.")
    shutil.move(DOWNLOAD_FILE, FINAL_FILE)

# ============================================================
# CLEANUP
# ============================================================

if DOWNLOAD_FILE.exists():
    DOWNLOAD_FILE.unlink()

# ============================================================
# FINAL CHECK
# ============================================================

if not FINAL_FILE.exists() or not PRECIP_FILE.exists():
    raise RuntimeError(
        f"Expected final files were not created: {FINAL_FILE} and {PRECIP_FILE}"
    )

print()
print("==========================================")
print("ERA5 PBL DOWNLOAD COMPLETE")
print("==========================================")
print("PBL file:")
print(FINAL_FILE)
print("PBL size:", FINAL_FILE.stat().st_size, "bytes")
print("Precip file:")
print(PRECIP_FILE)
print("Precip size:", PRECIP_FILE.stat().st_size, "bytes")
