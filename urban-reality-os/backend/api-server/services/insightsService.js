import axios from 'axios';
import { createLogger } from './logger.js';

const log = createLogger('insights');

/**
 * Optional OpenAI narrative (server-side). Set OPENAI_API_KEY.
 * @param {object} ctx — { features, scores, geo }
 */
export async function generateInsightsLLM(ctx, signal) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;

  const prompt = `You are an urban intelligence analyst for Indian cities.
Location: ${ctx.geo?.placeName || ''}, ${ctx.geo?.state || ''}.
Features (JSON): ${JSON.stringify(ctx.features).slice(0, 3500)}
Scores: livability ${ctx.scores?.livability}, risk ${ctx.scores?.risk}.

Give 4 short sections: Key insights, Risks, Opportunities, Recommendations (bullet lines). Max 200 words. Data-driven.`;

  try {
    const { data } = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 500,
      },
      {
        signal,
        timeout: 45_000,
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
      }
    );
    return data?.choices?.[0]?.message?.content || null;
  } catch (e) {
    log.warn('OpenAI insights failed:', e.message);
    return null;
  }
}
