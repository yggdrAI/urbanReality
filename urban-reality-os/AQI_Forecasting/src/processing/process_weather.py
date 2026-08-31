from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr

ROOT = Path(__file__).resolve().parents[2]
input_file = ROOT / "data" / "raw" / "weather" / "era5_2024_nov.nc"
output_file = ROOT / "data" / "processed" / "weather.parquet"

if not input_file.exists():
    raise FileNotFoundError(
        f"ERA5 weather file not found at {input_file}. "
        "Download or place the NetCDF file in data/raw/weather/ before running this script."
    )

# Load the ERA5 NetCDF dataset.
ds = xr.open_dataset(input_file, engine="netcdf4")
print(ds)

# Convert to a DataFrame and inspect the schema.
df = ds.to_dataframe().reset_index()
print(df.head())
print(df.columns)

column_map = {
    "valid_time": "timestamp_utc",
    "time": "timestamp_utc",
    "t2m": "temperature_k",
    "d2m": "dewpoint_k",
    "u10": "wind_u",
    "v10": "wind_v",
    "sp": "surface_pressure",
    "tp": "precipitation",
    "ssrd": "solar_radiation",
    "latitude": "latitude",
    "longitude": "longitude",
}
df = df.rename(columns=column_map)

# ERA5 timestamps are UTC, but we keep the field canonical and tz-normalized.
if "timestamp_utc" in df.columns:
    df["timestamp_utc"] = pd.to_datetime(df["timestamp_utc"], utc=True)

if "temperature_k" in df.columns:
    df["temperature_c"] = df["temperature_k"] - 273.15
if "dewpoint_k" in df.columns:
    df["dewpoint_c"] = df["dewpoint_k"] - 273.15

if "wind_u" in df.columns and "wind_v" in df.columns:
    df["wind_speed"] = np.sqrt(df["wind_u"] ** 2 + df["wind_v"] ** 2)
    df["wind_direction"] = (
        np.degrees(np.arctan2(-df["wind_u"], -df["wind_v"])) + 360
    ) % 360

if "surface_pressure" in df.columns and "temperature_k" in df.columns:
    pass

if "precipitation" not in df.columns:
    df["precipitation"] = np.nan
if "solar_radiation" not in df.columns:
    df["solar_radiation"] = np.nan

# Keep the columns that downstream consumers expect.
expected_columns = [
    "timestamp_utc",
    "latitude",
    "longitude",
    "temperature_k",
    "temperature_c",
    "dewpoint_k",
    "dewpoint_c",
    "wind_u",
    "wind_v",
    "wind_speed",
    "wind_direction",
    "surface_pressure",
    "precipitation",
    "solar_radiation",
]
for column in expected_columns:
    if column not in df.columns:
        df[column] = np.nan

# Convert Kelvin to Celsius.
if "temperature_k" in df.columns:
    df["temperature_c"] = df["temperature_k"] - 273.15
if "dewpoint_k" in df.columns:
    df["dewpoint_c"] = df["dewpoint_k"] - 273.15

# Convert Kelvin to Celsius.
df["temperature_c"] = df["temperature_k"] - 273.15
df["dewpoint_c"] = df["dewpoint_k"] - 273.15

# Wind metrics.
df["wind_speed"] = np.sqrt(df["wind_u"] ** 2 + df["wind_v"] ** 2)
df["wind_direction"] = (
    np.degrees(np.arctan2(-df["wind_u"], -df["wind_v"])) + 360
) % 360


def relative_humidity(temp_c, dewpoint_c):
    saturation = 6.112 * np.exp((17.67 * temp_c) / (temp_c + 243.5))
    actual = 6.112 * np.exp((17.67 * dewpoint_c) / (dewpoint_c + 243.5))
    return 100 * actual / saturation


df["relative_humidity"] = relative_humidity(df["temperature_c"], df["dewpoint_c"])
df["relative_humidity"] = df["relative_humidity"].clip(0, 100)

# Save the processed weather features for downstream merging.
output_file.parent.mkdir(parents=True, exist_ok=True)
df.to_parquet(output_file, index=False)
print("Saved:", output_file)
print(df.head())
