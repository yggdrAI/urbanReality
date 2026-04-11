# Urban Intelligence Backend - Environment Configuration

## 🔐 Required Environment Variables

Create a `.env` file in the `backend/` directory with the following variables:

### Node.js Backend

```env
# Server
PORT=5000
NODE_ENV=development
FRONTEND_ORIGIN=http://localhost:5173

# Database (PostgreSQL with PostGIS)
DB_USER=postgres
DB_PASSWORD=your_strong_password
DB_HOST=localhost
DB_PORT=5432
DB_NAME=urban_intelligence

# Redis Cache
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=
REDIS_DB=0

# AI Engine (Python FastAPI)
PYTHON_AI_HOST=http://localhost:8000

# External APIs
WAQI_TOKEN=your_waqi_token_here
OPENAI_API_KEY=your_openai_api_key_here
JWT_SECRET=your_jwt_secret_key_here
```

### Python AI Engine

Create an `.env` file in the `backend/ai-engine/` directory:

```env
# FastAPI
PORT=8000
HOST=0.0.0.0
DEBUG=false

# Environment
ENV=production
```

---

## 🚀 Installation & Setup

### Prerequisites

- Node.js >= 16.x
- Python >= 3.9
- PostgreSQL >= 12 with PostGIS
- Redis >= 6.x

### 1. PostgreSQL Setup

```bash
# Install PostgreSQL and PostGIS
# macOS:
brew install postgresql@14 postgis

# Ubuntu/Debian:
sudo apt-get install postgresql postgresql-contrib postgis

# Start PostgreSQL
brew services start postgresql@14

# Create database
createdb urban_intelligence

# Enable PostGIS
psql urban_intelligence -c "CREATE EXTENSION postgis;"

# Load schema
psql urban_intelligence < backend/db/schema.sql
```

### 2. Redis Setup

```bash
# Install Redis
# macOS:
brew install redis

# Ubuntu/Debian:
sudo apt-get install redis-server

# Start Redis
redis-server
# Or with Brew services:
brew services start redis
```

### 3. Node.js Backend Setup

```bash
cd backend

# Install dependencies
npm install

# Run development server
npm run dev

# Or production server
npm start
```

The API will be available at `http://localhost:5000`

### 4. Python AI Engine Setup

```bash
cd backend/ai-engine

# Create Python virtual environment
python -m venv venv

# Activate (macOS/Linux):
source venv/bin/activate

# Activate (Windows):
venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Start FastAPI server
python main.py

# Or with Uvicorn:
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

The AI Engine will be available at `http://localhost:8000`

---

## 🔌 API Endpoints

### Main Endpoint: Get Urban Intelligence Data

```bash
# Request analysis for a location
curl "http://localhost:5000/api/city?lat=28.7041&lng=77.1025&radius=5000"

# Response includes:
# - Location info (city, state, country)
# - Real-time data (AQI, weather, infrastructure)
# - Computed features (hospital density, environmental quality, etc.)
# - Scores (healthcare, livability, economic potential, etc.)
# - AI insights and recommendations
# - Population predictions (10 years)
```

### Compare Multiple Locations

```bash
curl -X POST http://localhost:5000/api/city/compare \
  -H "Content-Type: application/json" \
  -d '{
    "locations": [
      {"lat": 28.7041, "lng": 77.1025},
      {"lat": 13.0827, "lng": 80.2707},
      {"lat": 19.0760, "lng": 72.8777}
    ]
  }'
```

### Health Check

```bash
curl http://localhost:5000/api/city/health
```

### Python AI Engine Endpoints

```bash
# Analyze city data
curl -X POST http://localhost:8000/analyze \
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

# Get predictions
curl -X POST http://localhost:8000/predict \
  -H "Content-Type: application/json" \
  -d '{
    "features": {...},
    "years": 10
  }'

# Get infrastructure needs
curl -X POST http://localhost:8000/infrastructure-needs \
  -H "Content-Type: application/json" \
  -d '{
    "features": {...},
    "years": 5
  }'

# Evaluate intervention impact
curl -X POST http://localhost:8000/intervention-impact \
  -H "Content-Type: application/json" \
  -d '{
    "features": {...},
    "interventions": ["green_spaces", "hospitals", "public_transport"]
  }'
```

---

## 📊 Database Tables

The system uses the following main tables in PostgreSQL:

- **locations** - City/location master data
- **city_metrics** - Time-series metrics (AQI, population, scores, etc.)
- **predictions** - Future growth forecasts
- **interventions** - Urban planning interventions
- **analysis_reports** - Saved user analysis reports
- **audit_log** - Event logging

---

## 🔐 API Keys Required

### 1. OpenAI (for AI insights)

- Get key at: https://platform.openai.com/account/api-keys
- Model: gpt-4o-mini
- Added to: `OPENAI_API_KEY` env variable

### 2. World Air Quality Index (WAQI - Optional)

- Get key at: https://waqi.info/api/
- Used for more accurate AQI reading at specific locations
- Added to: `WAQI_TOKEN` env variable
- Falls back to OpenAQ if not available

---

## 🧪 Testing

### Test the complete flow

```bash
# 1. Start all services
npm run dev          # Backend
python main.py       # AI Engine (in another terminal)

# 2. Query a location
curl "http://localhost:5000/api/city?lat=28.7041&lng=77.1025"

# 3. Check database
psql urban_intelligence
SELECT * FROM latest_metrics LIMIT 5;

# 4. Check cache stats
curl http://localhost:5000/api/cache/stats

# 5. Run comparison
curl -X POST http://localhost:5000/api/city/compare \
  -H "Content-Type: application/json" \
  -d '{"locations":[{"lat":28.7041,"lng":77.1025},{"lat":13.0827,"lng":80.2707}]}'
```

---

## 📈 Performance Optimization

### Enable Redis Caching

Redis automatically caches:
- City data (10 minutes)
- Features (30 minutes)
- Scores (30 minutes)
- Predictions (24 hours)
- Insights (24 hours)

Cache is stored with prefixes:
- `city:data:` - Raw city data
- `features:` - Engineered features
- `scores:` - ML scores
- `predictions:` - Growth forecasts

### Monitor Cache

```bash
# Get cache statistics
redis-cli info memory
redis-cli keys "*"
redis-cli keys "city:data:*"

# Clear cache if needed
redis-cli FLUSHDB
```

---

## 🚨 Troubleshooting

### PostgreSQL Connection Issues

```bash
# Test connection
psql -U postgres -h localhost urban_intelligence

# Check if PostGIS is enabled
psql urban_intelligence -c "SELECT PostGIS_version();"

# Reset password
ALTER USER postgres WITH PASSWORD 'new_password';
```

### Redis Connection Issues

```bash
# Check if Redis is running
redis-cli ping

# Start Redis service
redis-server

# Check port
lsof -i :6379
```

### Python AI Engine Issues

```bash
# Test FastAPI
curl http://localhost:8000/

# Check dependencies
pip list

# Run tests
python -m pytest
```

### API Issues

```bash
# Check logs
tail -f backend/server.log

# Test endpoint
curl -v http://localhost:5000/

# Check CORS
curl -H "Origin: http://localhost:5173" \
     -H "Access-Control-Request-Method: POST" \
     http://localhost:5000/api/city
```

---

## 📦 Deployment

### Docker Setup (Recommended)

```dockerfile
# backend/Dockerfile
FROM node:18-alpine
WORKDIR /app
COPY backend/ .
RUN npm install
EXPOSE 5000
CMD ["npm", "start"]

# backend/ai-engine/Dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY backend/ai-engine/ .
RUN pip install -r requirements.txt
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### Production Checklist

- [ ] Set `NODE_ENV=production`
- [ ] Use strong JWT_SECRET and database passwords
- [ ] Enable HTTPS
- [ ] Configure CORS properly
- [ ] Use environment-specific API keys
- [ ] Set up database backups
- [ ] Enable Redis persistence
- [ ] Monitor logs and errors
- [ ] Set up CDN for static assets
- [ ] Enable rate limiting
- [ ] Use PM2 or similar for process management

---

## 📚 Additional Resources

- PostgreSQL PostGIS: https://postgis.net/
- Redis Documentation: https://redis.io/docs/
- FastAPI: https://fastapi.tiangolo.com/
- Express.js: https://expressjs.com/
- OpenAI API: https://platform.openai.com/docs/
- Earth Engine: https://developers.google.com/earth-engine

---

## 📝 License

This backend system is part of the Urban Intelligence OS project.
