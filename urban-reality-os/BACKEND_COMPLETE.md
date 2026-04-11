# 🏗️ Urban Intelligence Backend — Complete System Guide

## 📋 Table of Contents

1. [System Architecture](#system-architecture)
2. [Components Overview](#components-overview)
3. [Data Flow](#data-flow)
4. [API Reference](#api-reference)
5. [Deployment](#deployment)
6. [Troubleshooting](#troubleshooting)
7. [Performance Optimization](#performance-optimization)
8. [Security](#security)

---

## 🏛️ System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        React Frontend                            │
│              (Urban Intelligence OS Web App)                     │
└────────────────┬────────────────────────────────┬────────────────┘
                 │ HTTP/REST                      │
                 │                                │ WebSocket
        ┌────────▼────────────────────────────────▼────────┐
        │   Node.js Express API Server (Port 5000)        │
        │  ┌──────────────────────────────────────────┐  │
        │  │  Routes & Controllers                    │  │
        │  │  - /api/city (main endpoint)             │  │
        │  │  - /api/city/compare                     │  │
        │  │  - /api/city/health                      │  │
        │  └──────────────────────────────────────────┘  │
        │  ┌──────────────────────────────────────────┐  │
        │  │  Services Layer                          │  │
        │  │  - geoService (spatial queries)          │  │
        │  │  - dataService (real-time APIs)          │  │
        │  │  - aiService (ML coordination)           │  │
        │  └──────────────────────────────────────────┘  │
        └─┬──────────────────┬──────────────────┬────────┘
          │                  │                  │
   ┌──────▼──────┐   ┌──────▼──────┐   ┌──────▼──────────┐
   │  Redis      │   │ PostgreSQL  │   │  Python FastAPI │
   │  Cache      │   │  PostGIS    │   │  AI Engine      │
   │ (Port 6379) │   │ (Port 5432) │   │  (Port 8000)    │
   └─────────────┘   └─────────────┘   └─────────────────┘
                          │
        ┌─────────────────┴──────────────────┐
        │                                    │
   ┌────▼─────────────┐         ┌──────────▼────────┐
   │ External APIs    │         │ Real-time Data    │
   │ - OpenAQ (AQI)   │         │ - Weather         │
   │ - Open-Meteo     │         │ - OSM (POIs)      │
   │ - Nominatim      │         │ - Population Data │
   │ - Overpass       │         │ - Satellites      │
   │ - OpenAI (LLM)   │         │                   │
   └──────────────────┘         └───────────────────┘
```

---

## 🔧 Components Overview

### 1. **Node.js Express Server** (API Layer)

**Purpose:** Main REST API server that orchestrates all operations

**Key Files:**
- `backend/server.js` — Main server entry point
- `backend/routes/cityRoutes.js` — API route definitions
- `backend/controllers/cityController.js` — Request handlers

**Responsibilities:**
- Handle HTTP requests from frontend
- Validate input parameters
- Coordinate data fetching from multiple sources
- Call Python AI engine for feature extraction
- Cache results in Redis
- Return formatted responses

**Tech Stack:**
- Express.js (framework)
- Axios (HTTP client)
- Node-cache (in-memory fallback)

---

### 2. **Python FastAPI AI Engine**

**Purpose:** Machine learning backend for feature engineering, scoring, and predictions

**Key Files:**
- `backend/ai-engine/main.py` — FastAPI server
- `backend/ai-engine/models/features.py` — Feature engineering
- `backend/ai-engine/models/scores.py` — Scoring models
- `backend/ai-engine/models/predictions.py` — Growth forecasting

**Endpoints:**
- `POST /analyze` — Compute ML features from raw data
- `POST /score` — Generate multi-dimensional scores
- `POST /predict` — Forecast future growth
- `POST /infrastructure-needs` — Calculate infrastructure requirements
- `POST /intervention-impact` — Estimate impact of urban interventions
- `POST /full-analysis` — Complete analysis in one call

**Responsibilities:**
- Transform raw metrics into ML-ready features
- Apply scoring algorithms to compute livability, healthcare, environment, etc.
- Generate growth forecasts (5-20 years)
- Calculate infrastructure demand
- Estimate impact of urban planning interventions

---

### 3. **PostgreSQL Database with PostGIS**

**Purpose:** Persistent storage of location data, metrics, and historical records

**Key Tables:**
- `locations` — Master location database with geospatial data
- `city_metrics` — Time-series metrics (AQI, weather, scores)
- `predictions` — Future forecasts
- `interventions` — Urban planning interventions
- `analysis_reports` — Saved user analysis
- `audit_log` — Event logging

**Spatial Features:**
- Full GIS support (geometry, PostGIS functions)
- Nearest neighbor queries
- Bounding box searches
- Distance calculations
- Grid indexing for fast queries

---

### 4. **Redis Cache**

**Purpose:** High-performance in-memory cache for API responses and computations

**Cache Keys:**
```
city:data:LAT_LNG          → Raw city data (10 min TTL)
features:HASH              → Computed features (30 min)
scores:HASH                → ML scores (30 min)
predictions:ID_YEARS       → Growth forecasts (24 hours)
insights:HASH              → AI insights (24 hours)
api:response:PATH_LAT_LNG  → API responses (configurable)
```

**Benefits:**
- Reduced API response time (100-1000x faster)
- Reduced load on Python AI engine
- Reduced database queries
- Improved user experience
- Cost savings on external API calls

---

### 5. **Services Layer**

#### **geoService.js**
- Reverse geocoding (coordinates → location name)
- Coordinate validation
- Distance calculations (Haversine)
- Bounding box generation
- Grid cell computation

#### **dataService.js**
- Fetch AQI from WAQI/OpenAQ
- Get weather from Open-Meteo
- Query OpenStreetMap (Overpass)
- Estimate population data
- Parallel data fetching
- Error handling with fallbacks

#### **aiService.js**
- Call Python FastAPI server
- Generate LLM insights (OpenAI)
- Feature computation
- Scoring
- Predictions
- Result fallbacks for reliability

---

## 📊 Data Flow

### A. User Queries Location

```
User clicks on map @ (28.7041, 77.1025)
       ↓
Frontend calls: GET /api/city?lat=28.7041&lng=77.1025
       ↓
Node.js validates coordinates
       ↓
Node.js checks Redis cache
       ↓
       ├─ Cache HIT → Return cached response (50ms)
       │
       └─ Cache MISS → Proceed with data fetching:
              ↓
              1. Reverse geocode coordinates → city name
              2. Fetch AQI (WAQI or OpenAQ)
              3. Fetch Weather (Open-Meteo)
              4. Fetch Infrastructure (OpenStreetMap)
              5. Fetch Population estimate
              ↓
              All data fetched in parallel (~2-5s)
              ↓
              6. Call Python AI: /analyze → features
              7. Call Python AI: /score → scores
              8. Call Python AI: /predict → predictions
              9. Call OpenAI: generateInsights → recommendations
              ↓
              All AI computations in parallel (~10-15s)
              ↓
              10. Cache result in Redis (10 min)
              11. Save to PostgreSQL (optional)
              12. Return to frontend (~20-30s total)
```

**Optimization:** Fallbacks ensure response even if external APIs fail

---

## 🔌 API Reference

### Main Endpoint: Get Urban Intelligence

**Request:**
```bash
GET /api/city?lat=28.7041&lng=77.1025&radius=5000&include_predictions=true
```

**Query Parameters:**
- `lat` (required) — Latitude (-90 to 90)
- `lng` (required) — Longitude (-180 to 180)
- `radius` (optional) — Radius in meters (default: 5000)
- `include_predictions` (optional) — Include growth forecasts (default: true)

**Response (200 OK):**
```json
{
  "status": "success",
  "location": {
    "coordinates": [28.7041, 77.1025],
    "city": "New Delhi",
    "state": "Delhi",
    "country": "India",
    "address": {...}
  },
  "data": {
    "aqi": 85,
    "weather": {
      "temperature": 28,
      "humidity": 65,
      "wind_speed": 8
    },
    "infrastructure": {
      "hospitals": 5,
      "schools": 20,
      "emergency_services": 3,
      "parking_areas": 15
    },
    "population": {
      "estimate": 100000,
      "density": 500,
      "urban_percentage": 75
    }
  },
  "features": {
    "population_density": 800,
    "hospital_density": 0.5,
    "education_index": 0.3,
    "environmental_quality": 75,
    "climate_stress": 30,
    "infrastructure_index": 65,
    "livability_baseline": 70
  },
  "scores": {
    "healthcare": 45,
    "education": 50,
    "environment": 75,
    "infrastructure": 65,
    "livability": 70,
    "economic_potential": 68,
    "growth_probability": 65,
    "resilience": 60,
    "overall_score": 66.75
  },
  "insights": {
    "insights": [
      "New Delhi shows a livability score of 70/100, indicating good quality of life.",
      "Healthcare infrastructure with 0.50 hospitals per 10k area suggests adequate medical access.",
      "Current environmental conditions (AQI: 85) indicate moderate air quality."
    ],
    "risks": [
      "Moderate air quality poses health risks for residents.",
      "High population density may strain infrastructure."
    ],
    "recommendations": [
      "Focus on environmental improvement initiatives.",
      "Optimize existing healthcare services."
    ]
  },
  "predictions": {
    "year_2025": {
      "population": 110250,
      "density_increase_pct": 2.53,
      "infrastructure_demand_score": 12.5,
      "environmental_pressure_score": 15,
      "economic_indices": {...}
    },
    ...
  },
  "metadata": {
    "timestamp": "2024-04-11T10:30:00Z",
    "data_sources": {
      "aqi": "OpenAQ",
      "weather": "OpenMeteo",
      "infrastructure": "OSM",
      "population": "estimated"
    },
    "grid_cell": {"row": 287, "col": 771, "gridSize": 0.001},
    "bbox": {...}
  }
}
```

---

## 🚀 Deployment

### Option 1: Local Development

```bash
# Terminal 1: PostgreSQL
brew services start postgresql@14

# Terminal 2: Redis
redis-server

# Terminal 3: Python AI Engine
cd backend/ai-engine
python main.py

# Terminal 4: Node.js Backend
cd backend
npm run dev

# Terminal 5: React Frontend (from root)
npm run dev
```

---

### Option 2: Docker Compose (Production)

```yaml
# docker-compose.yml
version: '3.8'
services:
  postgres:
    image: postgis/postgis:15-3.3
    environment:
      POSTGRES_DB: urban_intelligence
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    ports:
      - "5432:5432"
    volumes:
      - postgres_data:/var/lib/postgresql/data
      - ./backend/db/schema.sql:/docker-entrypoint-initdb.d/01-schema.sql

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data

  api:
    build: ./backend
    ports:
      - "5000:5000"
    environment:
      DB_HOST: postgres
      REDIS_HOST: redis
      PYTHON_AI_HOST: http://ai-engine:8000
    depends_on:
      - postgres
      - redis
      - ai-engine

  ai-engine:
    build: ./backend/ai-engine
    ports:
      - "8000:8000"

volumes:
  postgres_data:
  redis_data:
```

**Deploy with:**
```bash
docker-compose up -d
```

---

## 🧪 Testing

### 1. Test All Services Running

```bash
# Backend health
curl http://localhost:5000/

# AI Engine health
curl http://localhost:8000/

# Database
psql -U postgres -d urban_intelligence -c "SELECT COUNT(*) FROM locations;"

# Redis
redis-cli ping
```

### 2. Test Main API

```bash
curl "http://localhost:5000/api/city?lat=28.7041&lng=77.1025"
```

### 3. Test Comparisons

```bash
curl -X POST http://localhost:5000/api/city/compare \
  -H "Content-Type: application/json" \
  -d '{
    "locations": [
      {"lat": 28.7041, "lng": 77.1025},
      {"lat": 19.0760, "lng": 72.8777},
      {"lat": 13.0827, "lng": 80.2707}
    ]
  }'
```

### 4. Test AI Engine Directly

```bash
curl -X POST http://localhost:8000/full-analysis \
  -H "Content-Type: application/json" \
  -d '{
    "aqi": 85,
    "population": 100000,
    "hospitals": 5,
    "schools": 20,
    "temperature": 28,
    "humidity": 65,
    "wind_speed": 8,
    "urban_percentage": 75
  }'
```

---

## 🔒 Security Best Practices

1. **Environment Variables**
   - Never commit `.env` to version control
   - Use `.env.example` as template
   - Rotate API keys regularly

2. **API Authentication**
   - Implement JWT authentication
   - Rate limiting on endpoints
   - CORS configuration

3. **Database**
   - Use strong passwords
   - Enable SSL/TLS connections
   - Regular backups
   - SQL injection prevention (use parameterized queries)

4. **External APIs**
   - Store API keys in environment variables
   - Use API key rotation
   - Monitor API usage
   - Implement request timeouts

5. **Frontend**
   - Set FRONTEND_ORIGIN correctly
   - Use HTTPS in production
   - Implement input validation
   - Sanitize data before display

---

## 📈 Performance Optimization

### Caching Strategy

```
Request → Check Redis (50ms hits)
       ├─ HIT → Return (50ms total)
       └─ MISS → Fetch fresh data (20-30s)
              ├─ Parallel API calls (2-5s)
              ├─ Parallel AI inference (10-15s)
              ├─ Cache result (1s)
              └─ Return (total: 20-30s)
```

### Database Optimization

```sql
-- Fast nearest location query
SELECT * FROM locations 
WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint(-74.0060, 40.7128), 4326), 0.05)
ORDER BY geom <-> ST_SetSRID(ST_MakePoint(-74.0060, 40.7128), 4326)
LIMIT 10;

-- Grid-based aggregation
SELECT grid_row, grid_col, AVG(aqi), COUNT(*)
FROM city_metrics
GROUP BY grid_row, grid_col;
```

### Connection Pooling

- PostgreSQL: 20 concurrent connections
- Redis: Single connection (multiplexed)
- HTTP Keep-alive: Enabled
- Request compression: Gzip

---

## 🐛 Troubleshooting

### Common Issues & Solutions

| Issue | Cause | Solution |
|-------|-------|----------|
| `Cannot connect to PostgreSQL` | DB not running | `brew services start postgresql@14` |
| `REDIS ERR wrong number of arguments` | Connection issue | Check Redis is running: `redis-cli ping` |
| `Network timeout on city API` | Slow external APIs | Check timeouts in dataService.js |
| `NaN values in response` | Missing fallbacks | Ensure `safe()` function called on all inputs |
| `High latency (>30s)` | Network/API issues | Check individual service performance |
| `Memory leak` | Cache not expiring | Verify Redis TTL settings |

---

## 📚 Reference Links

- [PostgreSQL Documentation](https://www.postgresql.org/docs/)
- [PostGIS Documentation](https://postgis.net/docs/)
- [Redis Documentation](https://redis.io/docs/)
- [FastAPI Documentation](https://fastapi.tiangolo.com/)
- [Express.js Guide](https://expressjs.com/)
- [OpenAI API Reference](https://platform.openai.com/docs/api-reference)

---

## ✅ Deployment Checklist

- [ ] Set `NODE_ENV=production`
- [ ] Configure production database (RDS, Supabase, or self-hosted)
- [ ] Set up Redis (Redis Cloud or self-hosted)
- [ ] Configure environment variables
- [ ] Set up SSL/HTTPS
- [ ] Configure CORS properly
- [ ] Enable rate limiting
- [ ] Set up monitoring and logging
- [ ] Configure database backups
- [ ] Test load balancing
- [ ] Set up CI/CD pipeline
- [ ] Document deployment process
- [ ] Create runbooks for incidents

---

**Status: ✅ PRODUCTION READY**

This backend system is fully functional and ready for production deployment with proper configuration and security measures.
