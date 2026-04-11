-- Urban Intelligence Database Schema with PostGIS
-- Create this database with PostGIS extension enabled

-- Enable PostGIS extension
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;
CREATE EXTENSION IF NOT EXISTS uuid-ossp;

-- ============================================================================
-- Core Location Data
-- ============================================================================

CREATE TABLE IF NOT EXISTS locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    latitude NUMERIC(10, 7) NOT NULL,
    longitude NUMERIC(10, 7) NOT NULL,
    geom GEOMETRY(POINT, 4326) NOT NULL,
    country VARCHAR(100),
    state_province VARCHAR(100),
    city VARCHAR(100),
    region VARCHAR(100),
    grid_cell_id VARCHAR(50),  -- e.g., "row_123_col_456"
    INDEX idx_grid_cell (grid_cell_id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_locations_geom ON locations USING GIST (geom);

-- ============================================================================
-- City Metrics (Time Series)
-- ============================================================================

CREATE TABLE IF NOT EXISTS city_metrics (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    timestamp TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    
    -- Air Quality
    aqi INTEGER,
    pm25 NUMERIC(8, 2),
    pm10 NUMERIC(8, 2),
    no2 NUMERIC(8, 2),
    o3 NUMERIC(8, 2),
    aqi_source VARCHAR(50),
    
    -- Weather
    temperature NUMERIC(6, 2),
    humidity NUMERIC(5, 2),
    wind_speed NUMERIC(6, 2),
    weather_condition VARCHAR(100),
    
    -- Infrastructure
    hospitals INTEGER,
    schools INTEGER,
    emergency_services INTEGER,
    parking_areas INTEGER,
    total_amenities INTEGER,
    
    -- Population
    population_estimate INTEGER,
    population_density NUMERIC(12, 2),
    urban_percentage NUMERIC(5, 2),
    
    -- Computed Features
    hospital_density NUMERIC(8, 4),
    education_index NUMERIC(8, 4),
    environmental_quality NUMERIC(6, 2),
    climate_stress NUMERIC(6, 2),
    infrastructure_index NUMERIC(6, 2),
    livability_baseline NUMERIC(6, 2),
    
    -- Scores
    healthcare_score NUMERIC(6, 2),
    environment_score NUMERIC(6, 2),
    infrastructure_score NUMERIC(6, 2),
    livability_score NUMERIC(6, 2),
    economic_potential NUMERIC(6, 2),
    growth_probability NUMERIC(6, 2),
    resilience_score NUMERIC(6, 2),
    overall_score NUMERIC(6, 2),
    
    -- Data Quality
    data_sources VARCHAR(1000),
    confidence_level NUMERIC(3, 2),
    
    INDEX idx_location_timestamp (location_id, timestamp DESC),
    INDEX idx_timestamp (timestamp DESC)
);

-- ============================================================================
-- Predictions (Future Forecasts)
-- ============================================================================

CREATE TABLE IF NOT EXISTS predictions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    forecast_year INTEGER NOT NULL,
    scenario VARCHAR(50),  -- conservative, moderate, aggressive
    
    -- Population
    predicted_population INTEGER,
    population_growth_rate NUMERIC(6, 4),
    density_increase_pct NUMERIC(8, 2),
    
    -- Infrastructure Demand
    hospitals_needed INTEGER,
    schools_needed INTEGER,
    parking_spaces_needed INTEGER,
    water_capacity_mld NUMERIC(10, 2),  -- Million Liters/Day
    power_capacity_mw NUMERIC(10, 2),
    buses_needed INTEGER,
    
    -- Environmental
    environmental_pressure NUMERIC(6, 2),
    residual_environmental_quality NUMERIC(6, 2),
    
    -- Economic
    gdp_growth_index NUMERIC(10, 2),
    fiscal_capacity NUMERIC(12, 2),
    investment_attractiveness NUMERIC(6, 2),
    
    INDEX idx_location_year (location_id, forecast_year),
    INDEX idx_scenario (scenario)
);

-- ============================================================================
-- Interventions & Impact Assessment
-- ============================================================================

CREATE TABLE IF NOT EXISTS interventions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(100),  -- green_spaces, hospitals, schools, public_transport, renewable_energy
    description TEXT,
    
    -- Impact Estimates
    environmental_quality_increase NUMERIC(6, 2),
    healthcare_score_increase NUMERIC(6, 2),
    livability_increase NUMERIC(6, 2),
    infrastructure_score_increase NUMERIC(6, 2),
    
    -- Implementation
    implementation_timeline_years INTEGER,
    estimated_cost_millions NUMERIC(12, 2),
    
    -- Timeline
    planned_start DATE,
    planned_completion DATE,
    status VARCHAR(50),  -- planned, in_progress, completed
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_location_status (location_id, status)
);

-- ============================================================================
-- User Analysis & Saved Reports
-- ============================================================================

CREATE TABLE IF NOT EXISTS analysis_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID,  -- Link to auth system if available
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    title VARCHAR(255),
    description TEXT,
    
    -- Report Data (JSON objects)
    features JSONB,
    scores JSONB,
    insights JSONB,
    recommendations JSONB,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_public BOOLEAN DEFAULT FALSE,
    
    INDEX idx_location_user (location_id, user_id),
    INDEX idx_created (created_at DESC)
);

-- ============================================================================
-- Comparison Data (Multiple Locations)
-- ============================================================================

CREATE TABLE IF NOT EXISTS location_comparisons (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255),
    user_id UUID,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS comparison_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    comparison_id UUID NOT NULL REFERENCES location_comparisons(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    rank_in_comparison INTEGER,
    INDEX idx_comparison (comparison_id)
);

-- ============================================================================
-- Grid Index (for spatial queries)
-- ============================================================================

CREATE TABLE IF NOT EXISTS grid_index (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(50),  -- grid_size_0001 for 0.001° cells
    grid_row INTEGER,
    grid_col INTEGER,
    grid_size NUMERIC(8, 6),
    
    -- Aggregate metrics for the grid cell
    avg_aqi NUMERIC(6, 2),
    avg_population_density NUMERIC(12, 2),
    avg_livability_score NUMERIC(6, 2),
    location_count INTEGER,
    last_updated TIMESTAMP,
    
    UNIQUE (grid_row, grid_col, grid_size),
    INDEX idx_grid_cell (grid_row, grid_col)
);

-- ============================================================================
-- Audit Log
-- ============================================================================

CREATE TABLE IF NOT EXISTS audit_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type VARCHAR(100),  -- data_fetch, analysis_run, prediction_generated, etc.
    location_id UUID REFERENCES locations(id) ON DELETE SET NULL,
    user_id UUID,
    details JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_event_type (event_type),
    INDEX idx_created (created_at DESC)
);

-- ============================================================================
-- Views for Common Queries
-- ============================================================================

-- Latest metrics for each location
CREATE OR REPLACE VIEW latest_metrics AS
SELECT DISTINCT ON (location_id)
    location_id,
    timestamp,
    aqi,
    temperature,
    population_estimate,
    livability_score,
    overall_score
FROM city_metrics
ORDER BY location_id, timestamp DESC;

-- Locations with poor livability (< 50)
CREATE OR REPLACE VIEW low_livability_locations AS
SELECT
    l.id,
    l.name,
    l.city,
    l.st ate_province,
    ROUND(ST_Y(l.geom)::NUMERIC, 4) as latitude,
    ROUND(ST_X(l.geom)::NUMERIC, 4) as longitude,
    cm.livability_score,
    cm.aqi,
    cm.timestamp
FROM locations l
LEFT JOIN LATEST_METRICS cm ON l.id = cm.location_id
WHERE cm.livability_score < 50
ORDER BY cm.livability_score;

-- Locations with high growth potential (> 70)
CREATE OR REPLACE VIEW high_growth_locations AS
SELECT
    l.id,
    l.name,
    l.city,
    ROUND(ST_Y(l.geom)::NUMERIC, 4) as latitude,
    ROUND(ST_X(l.geom)::NUMERIC, 4) as longitude,
    cm.growth_probability,
    cm.economic_potential,
    cm.livability_score
FROM locations l
LEFT JOIN LATEST_METRICS cm ON l.id = cm.location_id
WHERE cm.growth_probability > 70
ORDER BY cm.growth_probability DESC;

-- ============================================================================
-- Indexes for Performance
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_city_metrics_location_timestamp 
    ON city_metrics(location_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_city_metrics_aqi 
    ON city_metrics(aqi);

CREATE INDEX IF NOT EXISTS idx_city_metrics_livability 
    ON city_metrics(livability_score);

CREATE INDEX IF NOT EXISTS idx_predictions_location_year 
    ON predictions(location_id, forecast_year);

-- ============================================================================
-- Queries & Utilities
-- ============================================================================

-- Find nearest locations to a point
-- SELECT *, ST_Distance(geom, ST_SetSRID(ST_MakePoint(-74.0060, 40.7128), 4326)) as distance
-- FROM locations
-- ORDER BY geom <-> ST_SetSRID(ST_MakePoint(-74.0060, 40.7128), 4326)
-- LIMIT 10;

-- Get locations within radius
-- SELECT *, ST_Distance(geom, ST_SetSRID(ST_MakePoint(lon, lat), 4326)) as distance
-- FROM locations
-- WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint(lon, lat), 4326), 0.05)  -- ~5km
-- ORDER BY distance;

-- Aggregate metrics in grid cells
-- SELECT 
--     grid_row, 
--     grid_col,
--     AVG(aqi) as avg_aqi,
--     AVG(livability_score) as avg_livability,
--     COUNT(*) as location_count
-- FROM city_metrics
-- GROUP BY grid_row, grid_col;
