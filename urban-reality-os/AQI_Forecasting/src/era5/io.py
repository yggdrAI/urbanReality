"""Open ERA5 NetCDF files, including CDS ZIP-wrapped ``.nc`` containers."""

from __future__ import annotations

import hashlib
import zipfile
from pathlib import Path

import xarray as xr

from src.config import resolve_path
from src.era5 import ERA5_CACHE_REL
from src.utils import setup_logging

LOGGER = setup_logging("era5.io")


def _cache_dir_for(path: Path) -> Path:
    key = hashlib.sha1(f"{path.resolve()}|{path.stat().st_mtime_ns}|{path.stat().st_size}".encode()).hexdigest()[:16]
    return resolve_path(ERA5_CACHE_REL) / key


def is_zip_wrapped_nc(path: Path) -> bool:
    try:
        return zipfile.is_zipfile(path)
    except OSError:
        return False


def unwrap_nc_members(path: Path) -> list[Path]:
    """Return paths to real NetCDF member files (cached extract for ZIP wrappers).

    Original ``path`` is never moved or renamed.
    """
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(path)
    if not is_zip_wrapped_nc(path):
        return [path]

    dest = _cache_dir_for(path)
    dest.mkdir(parents=True, exist_ok=True)
    marker = dest / "_ok"
    members: list[Path] = []
    with zipfile.ZipFile(path) as zf:
        names = [n for n in zf.namelist() if n.lower().endswith((".nc", ".nc4")) and not n.endswith("/")]
        if not names:
            raise ValueError(f"ZIP-wrapped ERA5 file has no .nc members: {path}")
        if marker.exists() and all((dest / Path(n).name).exists() for n in names):
            return [dest / Path(n).name for n in names]
        for name in names:
            out = dest / Path(name).name
            if not out.exists():
                out.write_bytes(zf.read(name))
            members.append(out)
    marker.write_text("ok", encoding="utf-8")
    return members


def open_era5_datasets(path: Path) -> list[tuple[str, xr.Dataset]]:
    """Open all NetCDF datasets contained in ``path`` (plain or ZIP-wrapped)."""
    opened: list[tuple[str, xr.Dataset]] = []
    for member in unwrap_nc_members(path):
        ds = xr.open_dataset(member, engine="netcdf4")
        opened.append((member.name, ds))
    return opened


def close_all(datasets: list[tuple[str, xr.Dataset]]) -> None:
    for _name, ds in datasets:
        try:
            ds.close()
        except Exception:  # noqa: BLE001
            pass
