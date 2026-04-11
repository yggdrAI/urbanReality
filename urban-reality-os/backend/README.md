# Urban intelligence backend

Stack: **Node (Express)** gateway + **Python (FastAPI)** scoring + optional **PostGIS** + **Redis**.

## Quick start (dev)

### 1. Postgres + Redis (optional)

```bash
cd backend && docker compose up -d
export DATABASE_URL=postgres://urban:urban@localhost:5432/urbanintel
export REDIS_URL=redis://127.0.0.1:6379
```

Apply schema manually if the container already existed:

```bash
psql "$DATABASE_URL" -f db/schema.sql
```

### 2. Python AI engine

```bash
cd backend/ai-engine
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### 3. Node intel API (default port **5002**)

```bash
cd backend/api-server
cp .env.example .env
npm install
npm run dev
```

Avoids conflicting with the main **`backend/server.js`** app (auth, OpenAQ) on **5000**.

### 4. Main backend + Gemini

- Run **`backend/server.js`** on **5000** (auth, `/api/openaq/...`).
- Run **`urban-reality-os/server`** on **3001** for **`POST /api/urban-analysis`** (CSRF + Gemini).

The intel API on **5002** proxies **`/api/urban-analysis` → 3001** so you can hit it from the same host if needed.

### 5. Frontend (Vite)

`vite.config.js` proxies **`/api/city` → `http://localhost:5002`** and **`/api` → `http://localhost:5000`**.

Example:

```http
GET http://localhost:5002/api/city?lat=28.6139&lng=77.209
```

## Environment

See `api-server/.env.example` (`WAQI_TOKEN`, `PYTHON_AI_URL`, `OPENAI_API_KEY`, `REDIS_URL`, `DATABASE_URL`, `GEMINI_BACKEND_URL`).

## Earth Engine

GEE remains **server-side** (service account). Expose a small service that returns NDVI / VIIRS / LST JSON and call it from `dataService` or merge in Node after fetch.
