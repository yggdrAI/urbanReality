import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });
dotenv.config({ path: path.join(__dirname, '..', '..', '.env'), override: false });

const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-flash-latest';

function getApiKey() {
  return process.env.GEMINI_API_KEY || null;
}

function formatFallbackValue(data, key, defaultValue) {
  return data?.[key] ?? defaultValue;
}

function buildFallbackAnalysis({ data, metrics, errorMsg }) {
  const offlinePeople = formatFallbackValue(data, 'people', formatFallbackValue(data, 'population', 'Unknown'));
  const offlineLoss = formatFallbackValue(data, 'loss', 0);
  const offlineRisk = formatFallbackValue(data, 'risk', 'Unknown');

  return `Urban analysis (Fallback). ${errorMsg}. Metrics: AQI ${metrics?.aqi ?? 'N/A'}, Traffic ${Math.round((metrics?.traffic ?? 0) * 100)}%, Flood Depth ${metrics?.floodDepth ?? 0}m. Population: ${offlinePeople} people. Baseline loss: ₹${offlineLoss} Cr. Risk level: ${offlineRisk}.`;
}

export async function analyze(req, res) {
  const { prompt, data, year, metrics } = req.body || {};
  const API_KEY = getApiKey();
  const genAI = API_KEY ? new GoogleGenerativeAI(API_KEY) : null;

  try {
    const offlinePeople = formatFallbackValue(data, 'people', formatFallbackValue(data, 'population', 'Unknown'));
    const offlineLoss = formatFallbackValue(data, 'loss', 0);
    const offlineRisk = formatFallbackValue(data, 'risk', 'Unknown');

    if (!genAI) {
      return res.json({
        analysis: `Urban analysis (Offline). Metrics: AQI ${metrics?.aqi ?? 'N/A'}, Traffic ${Math.round((metrics?.traffic ?? 0) * 100)}%, Flood Depth ${metrics?.floodDepth ?? 0}m. Population: ${offlinePeople} people. Economic impact estimated based on local models. Baseline loss: ₹${offlineLoss} Cr. Risk level: ${offlineRisk}.`
      });
    }

    const model = genAI.getGenerativeModel({ model: MODEL_NAME });

    let finalPrompt = prompt;

    if (!finalPrompt && data) {
      finalPrompt = `
        Act as an advanced Urban Economist and City Planner AI. 
        Analyze the Real-Time Economic Impact for a zone in Delhi for the year ${year}.

        Real-Time Data:
        - Persons Affected: ${data.people || 0}
        - Estimated Baseline Loss: ₹${data.loss || 0} Cr (Local Model)
        - Risk Level: ${data.risk || 'Unknown'}
        - Current AQI: ${metrics?.aqi || 90} (Air Quality Index)
        - Traffic Congestion: ${Math.round((metrics?.traffic || 0) * 100)}%
        - Flood Depth: ${metrics?.floodDepth || 0} meters

        Task:
        1. Re-calculate or refine the "Economic Loss" considering the *real-time* AQI and Traffic multipliers (e.g., high AQI reduces productivity, high traffic delays logistics). State the "Real-Time Economic Loss".
        2. Provide a brief, 2-sentence executive summary of *why* the loss is at this level.
        3. Suggest one immediate intervention.

        **Mandatory Output Format:**
        "Real-Time Loss: ₹[Amount] Cr. Population: ${data.people} people. [Summary]. [Intervention]."
      `;
    }

    if (!finalPrompt) {
      return res.status(400).json({ error: 'Insufficient data or prompt provided for analysis.' });
    }

    const result = await model.generateContent(finalPrompt);
    const text = result.response.text();

    res.json({ analysis: text });
  } catch (err) {
    console.error('Gemini backend error:', err?.status || err?.message || 'provider_error');
    const isQuotaError = err?.status === 429 || err?.statusText === 'Too Many Requests';
    return res.json({
      analysis: buildFallbackAnalysis({
        data,
        metrics,
        errorMsg: isQuotaError
          ? 'Gemini quota exhausted'
          : 'Gemini analysis unavailable',
      }),
    });
  }
}
