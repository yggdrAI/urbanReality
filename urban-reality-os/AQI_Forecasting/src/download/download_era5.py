import os
import zipfile
from pathlib import Path

import cdsapi

ROOT = Path(__file__).resolve().parents[2]
YEAR = "2024"

output_dir = ROOT / "data" / "raw" / "weather"
output_dir.mkdir(parents=True, exist_ok=True)

client = cdsapi.Client()

request = {
    "product_type": ["reanalysis"],
    "variable": [
        "2m_temperature",
        "2m_dewpoint_temperature",
        "10m_u_component_of_wind",
        "10m_v_component_of_wind",
        "surface_pressure",
        "total_precipitation",
        "surface_solar_radiation_downwards",
    ],
    "year": [YEAR],
    "month": [
        "11"
    ],
    "day": [
        "01", "02", "03", "04", "05",
        "06", "07", "08", "09", "10",
        "11", "12", "13", "14", "15",
        "16", "17", "18", "19", "20",
        "21", "22", "23", "24", "25",
        "26", "27", "28", "29", "30",
        "31"
    ],
    "time": [
        "00:00", "01:00", "02:00",
        "03:00", "04:00", "05:00",
        "06:00", "07:00", "08:00",
        "09:00", "10:00", "11:00",
        "12:00", "13:00", "14:00",
        "15:00", "16:00", "17:00",
        "18:00", "19:00", "20:00",
        "21:00", "22:00", "23:00"
    ],
    "area": [
        32.5,
        73.0,
        26.0,
        80.5,
    ],
    "data_format": "netcdf",
}

target_path = output_dir / f"era5_{YEAR}_nov.nc"
zip_path = output_dir / f"era5_{YEAR}_nov.nc.zip"

if target_path.exists():
    target_path.unlink()
if zip_path.exists():
    zip_path.unlink()

client.retrieve(
    "reanalysis-era5-single-levels",
    request,
    str(zip_path),
)

if zipfile.is_zipfile(zip_path):
    with zipfile.ZipFile(zip_path) as archive:
        nc_members = [name for name in archive.namelist() if name.lower().endswith(".nc")]
        if not nc_members:
            raise ValueError(f"No .nc file found inside the downloaded zip archive: {zip_path}")
        extracted_name = Path(nc_members[0]).name
        extracted_path = output_dir / extracted_name
        if extracted_path.exists():
            extracted_path.unlink()
        archive.extract(nc_members[0], output_dir)

    if extracted_path.exists() and extracted_path != target_path:
        if target_path.exists():
            target_path.unlink()
        extracted_path.rename(target_path)

    zip_path.unlink(missing_ok=True)
    print("Downloaded and extracted:", target_path)
else:
    zip_path.rename(target_path)
    print("Downloaded:", target_path)
