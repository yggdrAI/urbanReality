import express from "express";
import weather from "./routes/weather.js";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import connectDB from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import cityRoutes from "./routes/cityRoutes.js";
import environmentRoutes from "./routes/environmentRoutes.js";
import cors from "cors";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
console.log("JWT_SECRET loaded:", process.env.JWT_SECRET ? "✅ YES" : "❌ NO");

const start = async () => {
  try {
    await connectDB();
  } catch (e) {
    console.error("⚠️ DB not connected - aborting startup", e && e.message ? e.message : e);
    process.exit(1); // Must not start without DB to avoid downstream failures
  }

  const app = express();
  const FRONTEND = process.env.FRONTEND_ORIGIN || "http://localhost:5173";
  app.use(cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (origin === FRONTEND) return callback(null, true);
      // Same-Wi‑Fi demo: allow private LAN origins on Vite ports
      try {
        const u = new URL(origin);
        const host = u.hostname;
        const okPort = !u.port || u.port === '5173' || u.port === '3000';
        const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
        const lan = host === 'localhost' || host === '127.0.0.1' || (
          m && (
            Number(m[1]) === 10
            || (Number(m[1]) === 192 && Number(m[2]) === 168)
            || (Number(m[1]) === 172 && Number(m[2]) >= 16 && Number(m[2]) <= 31)
          )
        );
        if (okPort && lan) return callback(null, true);
      } catch { /* ignore */ }
      return callback(new Error(`CORS blocked: ${origin}`));
    },
    credentials: true,
  }));
  app.use(express.json());

  // Health check / root route
  app.get("/", (req, res) => {
    const FRONTEND_ORIGIN = FRONTEND;
    if (process.env.NODE_ENV === 'production') {
      // In production serve the built frontend (assumes build output is ../dist)
      return res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
    }
    // In development redirect to Vite dev server so assets load from the correct origin
    return res.redirect(FRONTEND_ORIGIN);
  });

  // OpenAQ proxy (CORS-safe)
  app.get('/api/openaq/locations', async (req, res) => {
    try {
      const { lat, lng, radius = 10000, limit = 20 } = req.query;
      if (!lat || !lng) return res.status(400).json({ error: 'lat and lng are required' });

      const openAqKey = process.env.OPENAQ_API_KEY;
      const url = `https://api.openaq.org/v3/locations?coordinates=${lat},${lng}&radius=${radius}&limit=${limit}`;
      
      const headers = { 
        'Accept': 'application/json',
        'User-Agent': 'UrbanRealityOS/2.0'
      };
      if (openAqKey) headers['X-API-Key'] = openAqKey;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

      const response = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.text().catch(() => null);
        console.warn(`OpenAQ API error ${response.status}:`, errorData);
        return res.status(200).json({
          provider: 'openaq',
          lat: Number(lat),
          lng: Number(lng),
          timestamp: Date.now(),
          results: [],
          error: `OpenAQ API error: ${response.status}`,
          details: errorData,
          fallback: true,
        });
      }

      const data = await response.json();
      return res.status(200).json({
        ...data,
        provider: 'openaq',
        lat: Number(lat),
        lng: Number(lng),
        timestamp: Date.now(),
      });
    } catch (err) {
      const isTimeout = err.name === 'AbortError';
      const errorMsg = isTimeout ? 'OpenAQ request timeout' : err.message;
      console.error('OpenAQ proxy error:', errorMsg);
      return res.status(200).json({
        provider: 'openaq',
        lat: Number(req.query.lat),
        lng: Number(req.query.lng),
        timestamp: Date.now(),
        results: [],
        error: errorMsg,
        fallback: true,
      });
    }
  });

  app.use("/api/weather", weather);
  app.use("/api/auth", authRoutes);
  app.use("/api/user", userRoutes);
  app.use("/api/city", cityRoutes);
  app.use("/api/environment", environmentRoutes);

  const PORT = process.env.PORT || 5000;
  const HOST = process.env.HOST || '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log("=================================");
    console.log("🚀 Backend server is LIVE");
    console.log(`📡 Listening on http://${HOST}:${PORT}`);
    console.log("=================================");
  });
};

start();
