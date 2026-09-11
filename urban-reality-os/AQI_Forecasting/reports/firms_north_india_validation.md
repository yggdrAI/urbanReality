# FIRMS North-India validation report

## Naming

This dataset is **FIRMS active-fire detections** (VIIRS-SNPP). It is **not** labelled as confirmed crop-residue burning; crop-burning influence is a derived predictive signal only.

## Source region (interim filter)

- Longitude 72.0–82.0, Latitude 24.5–34.0
- Includes Delhi-NCR and upwind North India; raw India-wide CSVs left untouched.

## Timezone

`acq_date` + zero-padded `acq_time` parsed as **UTC**.

## Confidence

**No confidence threshold** was applied when writing interim parquet files. `confidence` and `type` are preserved.

## Coverage years

- Expected: 2016–2024
- Successful: [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]
- Complete: True

- Total filtered rows: 1,353,023

## Artifacts

- Inventory: `reports/firms_raw_inventory.csv` / `.json`
- Manifest: `data/interim/fires/firms_coverage_manifest.csv`
- Per-year: `data/interim/fires/firms_north_india_YYYY.parquet`

## Per-year summary

| Year | Raw | Valid | Filtered | Status |
| --- | ---: | ---: | ---: | --- |
| 2016 | 681,943 | 681,943 | 204,299 | ok |
| 2017 | 604,151 | 604,151 | 138,968 | ok |
| 2018 | 650,470 | 650,470 | 155,931 | ok |
| 2019 | 537,746 | 537,746 | 141,829 | ok |
| 2020 | 489,632 | 489,632 | 156,091 | ok |
| 2021 | 771,938 | 771,938 | 182,939 | ok |
| 2022 | 591,594 | 591,594 | 143,737 | ok |
| 2023 | 579,733 | 579,733 | 104,011 | ok |
| 2024 | 552,312 | 552,312 | 125,218 | ok |
