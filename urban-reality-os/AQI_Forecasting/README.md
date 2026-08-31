# Delhi AQI

This project is structured for collecting, processing, and analyzing Delhi air quality, weather, and fire-related data.

## Project structure

- `data/raw/pollution/` - raw pollution datasets
- `data/raw/weather/` - raw weather datasets
- `data/raw/fires/` - raw fire-related datasets
- `data/processed/` - cleaned and merged processed data
- `src/download/` - data download scripts
- `src/processing/` - preprocessing and feature engineering code
- `src/features/` - feature generation and modeling support
- `notebooks/` - exploratory notebooks
- `models/` - trained model artifacts
- `.env` - local environment configuration

## Setup

1. Create a virtual environment:
   python -m venv .venv
2. Activate it:
   - Windows: `.venv\Scripts\activate`
3. Install dependencies:
   pip install -r requirements.txt

## Notes

Add scripts and notebooks here as the analysis pipeline develops.
