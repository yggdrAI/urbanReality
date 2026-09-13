import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import csrf from 'csurf';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import passport from './config/passport.js';
import authRoutes from './routes/authRoutes.js';
import { analyze } from './routes/gemini.js';
import aqiGeminiRoutes from './routes/aqiGemini.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load environment variables from server/.env, then fall back to the repo root .env.
dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env'), override: false });

const app = express();

function isPrivateLanOrigin(origin) {
  // Allow phones/laptops on the same Wi‑Fi hitting http://<lan-ip>:5173
  try {
    const { hostname, port, protocol } = new URL(origin);
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    const p = port || (protocol === 'https:' ? '443' : '80');
    if (!['5173', '3000', '4173'].includes(p)) return false;
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
    const m = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  } catch {
    return false;
  }
}

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || isPrivateLanOrigin(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS policy: origin ${origin} not allowed`));
  },
  credentials: true,
}));
app.use(express.json({ limit: '512kb' }));
app.use(cookieParser());
app.use(passport.initialize());

// Grounded AQI Gemini APIs — rate-limited in router; no CSRF (no cookie auth; JSON body only)
app.use('/api/aqi-gemini', aqiGeminiRoutes);

// CSRF for cookie-authenticated routes only
const csrfProtection = csrf({ cookie: true });
app.get('/api/csrf-token', csrfProtection, (req, res) => {
  res.json({ csrfToken: req.csrfToken() });
});

// Connect to MongoDB (optional for Gemini AQI path)
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/urbanReality';
mongoose.connect(MONGO_URI)
  .then(() => console.log('MongoDB Connected'))
  .catch((err) => console.error('MongoDB Connection Error:', err));

app.use('/api/auth', csrfProtection, authRoutes);

const geminiRoutes = express.Router();
geminiRoutes.post('/analysis', analyze);
app.use('/api/gemini', geminiRoutes);
app.post('/api/urban-analysis', analyze);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'urban-reality-gemini-backend',
    gemini_configured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.get('/', (req, res) => {
  const FRONTEND = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
  if (process.env.NODE_ENV === 'production') {
    return res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  return res.redirect(FRONTEND);
});

app.use((err, req, res, next) => {
  if (err.code === 'EBADCSRFTOKEN') {
    return res.status(403).json({ message: 'Invalid CSRF token' });
  }
  next(err);
});

const port = process.env.PORT || 3001;
const host = process.env.HOST || '0.0.0.0';
app.listen(port, host, () => {
  console.log(`Gemini backend running on http://${host}:${port}`);
  console.log(`AQI Gemini routes: /api/aqi-gemini/*  key=${process.env.GEMINI_API_KEY ? 'set' : 'MISSING'}`);
});
