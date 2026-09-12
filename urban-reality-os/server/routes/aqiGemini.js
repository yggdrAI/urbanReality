import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  analyzePriority,
  chatCopilot,
  explainDataQuality,
  explainForecast,
  explainLocation,
  geminiStatus,
  recommendForRole,
} from '../services/aqiGeminiGrounding.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  max: Number(process.env.GEMINI_RATE_LIMIT_PER_MIN || 30),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'rate_limited', message: 'Too many AI requests. Try again shortly.' },
});

router.use(limiter);

function slimContext(body) {
  const ctx = body?.context;
  if (!ctx || typeof ctx !== 'object') return {};
  // Never accept secrets from client
  const clone = { ...ctx };
  delete clone.apiKey;
  delete clone.GEMINI_API_KEY;
  delete clone.authorization;
  return clone;
}

router.get('/status', (_req, res) => {
  res.json({ ok: true, ...geminiStatus() });
});

router.post('/why-here', async (req, res) => {
  const context = slimContext(req.body);
  const result = await explainLocation(context);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

router.post('/explain-forecast', async (req, res) => {
  const context = slimContext(req.body);
  const result = await explainForecast(context);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

router.post('/recommendations', async (req, res) => {
  const context = slimContext(req.body);
  const role = req.body?.role || 'CITIZEN';
  const result = await recommendForRole(context, role);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

router.post('/priority', async (req, res) => {
  const context = slimContext(req.body);
  const result = await analyzePriority(context);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

router.post('/data-quality', async (req, res) => {
  const context = slimContext(req.body);
  const result = await explainDataQuality(context);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

router.post('/chat', async (req, res) => {
  const context = slimContext(req.body);
  const question = String(req.body?.question || req.body?.message || '').slice(0, 1200);
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  if (!question.trim()) {
    return res.status(400).json({ error: 'question_required' });
  }
  const result = await chatCopilot(context, question, history);
  res.json({
    available: true,
    ...result,
    message: result.meta?.fallback ? 'AI insights are temporarily unavailable — showing deterministic fallback.' : undefined,
  });
});

export default router;
