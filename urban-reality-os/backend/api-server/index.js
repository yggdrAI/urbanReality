import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';
import cityRoute from './routes/city.js';
import { createLogger } from './services/logger.js';

const log = createLogger('api-server');
const app = express();
const PORT = Number(process.env.PORT || 5002);
const GEMINI_TARGET = (process.env.GEMINI_BACKEND_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');

app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || true }));
app.use(express.json({ limit: '2mb' }));

/** Dev convenience: Vite can proxy all `/api/*` here; forward Gemini to existing Node auth server. */
app.use(
  '/api/urban-analysis',
  createProxyMiddleware({
    target: GEMINI_TARGET,
    changeOrigin: true,
    on: {
      error: (err, _req, res) => {
        log.warn('Gemini proxy error:', err.message);
        if (!res.headersSent) res.status(502).json({ error: 'Gemini backend unavailable' });
      },
    },
  })
);

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'urban-intel-api', ts: Date.now() });
});

app.use('/api/city', cityRoute);

app.use((err, _req, res, _next) => {
  log.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

app.listen(PORT, () => {
  log.info(`Listening on http://127.0.0.1:${PORT}`);
  log.info('Routes: GET /api/city?lat=&lng=  |  GET /health');
});
