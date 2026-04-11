-- PostGIS schema for urban intelligence backend
-- Run: psql $DATABASE_URL -f schema.sql

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS locations (
  id          SERIAL PRIMARY KEY,
  geom        GEOGRAPHY(Point, 4326),
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  place_name  TEXT,
  state       TEXT,
  population  INT,
  aqi         INT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS locations_geom_gix ON locations USING GIST (geom);

CREATE TABLE IF NOT EXISTS analysis_snapshots (
  id           BIGSERIAL PRIMARY KEY,
  lat          DOUBLE PRECISION NOT NULL,
  lng          DOUBLE PRECISION NOT NULL,
  place_name   TEXT,
  state        TEXT,
  features     JSONB NOT NULL DEFAULT '{}',
  scores       JSONB NOT NULL DEFAULT '{}',
  predictions  JSONB NOT NULL DEFAULT '[]',
  source       TEXT,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS analysis_snapshots_ll ON analysis_snapshots (lat, lng);
CREATE INDEX IF NOT EXISTS analysis_snapshots_created ON analysis_snapshots (created_at DESC);
