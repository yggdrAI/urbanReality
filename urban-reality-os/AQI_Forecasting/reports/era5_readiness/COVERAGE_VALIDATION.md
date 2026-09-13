# ERA5 archive coverage validation

## A. ERA5 experiment coverage (2021–2025)

| year | pollution rows | ERA5 rows | overlap | coverage % |
|------|----------------|-----------|---------|------------|
| 2021 | 332880 | 332880 | 332880 | 100.0 |
| 2022 | 332880 | 332880 | 332880 | 100.0 |
| 2023 | 332880 | 332880 | 332880 | 100.0 |
| 2024 | 333792 | 333792 | 333792 | 100.0 |
| 2025 | 332849 | 167808 | 167777 | 50.41 |

## B. Older ERA5 (2017)

Retained on disk; not part of the SIH ERA5-enhanced experiment.

## C. Intentionally excluded (2019–2020)

ERA5 is **intentionally excluded** from the ERA5-enhanced experiment for these years.
Pollution data remains available for baseline / non-ERA5 analyses.
**Do not download 2019 or 2020 ERA5 for this experiment.**

- required_core_complete: **True**
- experiment_archive_complete: **False**
- ready_to_rebuild_features: **True**
- missing (experiment window): `['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']`
- missing required core: `[]`
- trailing optional gaps: `['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']`
