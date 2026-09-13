"""ERA5 multi-year archive integration (station-level features).

Authoritative raw source: ``data/raw/era5_Data/`` (year folders + monthly .nc).
CDS downloads are often ZIP containers with ``.nc`` extension — opened via a
disk cache without renaming or moving the originals.
"""

from __future__ import annotations

ERA5_ARCHIVE_REL = "data/raw/era5_Data"
ERA5_PROCESSED_REL = "data/processed/era5"
ERA5_CACHE_REL = "data/cache/era5_unwrap"

# Preferred meteorological features → candidate NetCDF short names / CF hints.
PREFERRED_VARIABLES: dict[str, dict] = {
    "t2m": {
        "feature": "temperature",
        "candidates": ["t2m", "2t"],
        "long_name_substrings": ["2 metre temperature", "2m temperature"],
        "standard_names": ["air_temperature"],
        "expected_units": ["K"],
    },
    "d2m": {
        "feature": "dewpoint_temperature",
        "candidates": ["d2m", "2d"],
        "long_name_substrings": ["2 metre dewpoint", "dewpoint"],
        "standard_names": ["dew_point_temperature"],
        "expected_units": ["K"],
    },
    "u10": {
        "feature": "wind_u",
        "candidates": ["u10", "10u"],
        "long_name_substrings": ["10 metre u", "10m u"],
        "standard_names": ["eastward_wind"],
        "expected_units": ["m s**-1", "m/s"],
    },
    "v10": {
        "feature": "wind_v",
        "candidates": ["v10", "10v"],
        "long_name_substrings": ["10 metre v", "10m v"],
        "standard_names": ["northward_wind"],
        "expected_units": ["m s**-1", "m/s"],
    },
    "blh": {
        "feature": "boundary_layer_height",
        "candidates": ["blh"],
        "long_name_substrings": ["boundary layer height"],
        "standard_names": [],
        "expected_units": ["m"],
    },
    "sp": {
        "feature": "surface_pressure",
        "candidates": ["sp"],
        "long_name_substrings": ["surface pressure"],
        "standard_names": ["surface_air_pressure"],
        "expected_units": ["Pa"],
    },
    "tp": {
        "feature": "precipitation",
        "candidates": ["tp"],
        "long_name_substrings": ["total precipitation"],
        "standard_names": ["precipitation_amount", "lwe_thickness_of_precipitation_amount"],
        "expected_units": ["m"],
    },
    "ssrd": {
        "feature": "solar_radiation",
        "candidates": ["ssrd"],
        "long_name_substrings": ["short-wave", "solar radiation"],
        "standard_names": ["surface_downwelling_shortwave_flux_in_air"],
        "expected_units": ["J m**-2"],
    },
    "tcc": {
        "feature": "cloud_cover",
        "candidates": ["tcc"],
        "long_name_substrings": ["total cloud cover"],
        "standard_names": ["cloud_area_fraction"],
        "expected_units": ["(0 - 1)", "1"],
    },
}

OUTPUT_BASE_COLUMNS = [
    "station_id",
    "timestamp",
    "era5_lat",
    "era5_lon",
    "temperature",
    "wind_u",
    "wind_v",
    "wind_speed",
    "wind_direction",
    "boundary_layer_height",
    "surface_pressure",
    "precipitation",
    "solar_radiation",
    "cloud_cover",
]

# Causal lag hours (past-only). Column style: <base>_lag_<h>h after prefix → era5_wind_speed_lag_1h
CAUSAL_LAG_SPEC: dict[str, list[int]] = {
    "wind_speed": [1, 3, 6, 24],
    "temperature": [3, 6, 24],
    "boundary_layer_height": [1, 3, 6, 24],
}

# Causal rolling windows (past-inclusive through t). Column: <base>_roll_<h>h
CAUSAL_ROLL_SPEC: dict[str, list[int]] = {
    "wind_speed": [3, 6, 24],
    "boundary_layer_height": [3, 6, 24],
    "precipitation": [6, 24],
}
