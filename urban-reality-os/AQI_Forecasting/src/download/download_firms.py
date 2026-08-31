import os
from pathlib import Path

import pandas as pd
import requests
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]

load_dotenv()

MAP_KEY = os.getenv("NASA_FIRMS_MAP_KEY")

if not MAP_KEY:
    raise ValueError("NASA_FIRMS_MAP_KEY not found in .env")

# Delhi/Punjab/Haryana region
west = 73.0
south = 26.0
east = 80.5
north = 32.5

area = f"{west},{south},{east},{north}"

# Example: 1 day sample request
# For historical training, this should later be expanded carefully with a rate-limited loop.
days = 1

url = (
    f"https://firms.modaps.eosdis.nasa.gov/"
    f"api/area/csv/{MAP_KEY}/"
    f"VIIRS_NOAA20_NRT/{area}/{days}"
)

print("Downloading FIRMS data...")
response = requests.get(url, timeout=60)
response.raise_for_status()

output = ROOT / "data" / "raw" / "fires" / "firms_sample.csv"
output.parent.mkdir(parents=True, exist_ok=True)

with open(output, "wb") as f:
    f.write(response.content)


df = pd.read_csv(output)

print("Rows:", len(df))
print(df.head())
