# Data pipeline (placeholder)

Scheduled jobs (Airflow / cron) can land here:

- **ingestion/** — pull CPCB, IMD, Census, Bhuvan exports into S3 or Postgres.
- **normalization/** — grid to district keys, unit harmonization.
- **caching/** — warm Redis tiles for hot metros.

The live **api-server** already performs on-demand fetch + Redis cache per lat/lng bucket.
