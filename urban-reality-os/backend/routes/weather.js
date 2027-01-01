import express from 'express';

const router = express.Router();
const cache = new Map();
const inflight = new Map();

async function request(kind, lat, lon) {
  const query = new URLSearchParams({ lat, lon, units: 'metric', appid: process.env.OPENWEATHER_API_KEY });
  const response = await fetch(`https://api.openweathermap.org/data/2.5/${kind}?${query}`, {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error('Weather unavailable');
  const data = await response.json();
  if (kind === 'weather' ? !data.main : !Array.isArray(data.list)) throw Error('Malformed data');
  return data;
}

router.get('/:kind', async (req, res) => {
  const {kind} = req.params;
  const {lat, lon} = req.query;
  if (!['air_pollution','weather'].includes(kind) ||
      ![lat,lon].every(x=>typeof x==='string' && x.trim() && Number.isFinite(Number(x))) ||
      Math.abs(lat)>90 || Math.abs(lon)>180) return res.status(400).json({error:'Invalid location or product'});
  if (!process.env.OPENWEATHER_API_KEY) return res.status(503).json({error:'Weather provider unavailable'});
  const key = [kind, Number(lat), Number(lon)].join('/');
  try {
    const prev = cache.get(key);
    if (prev?.expires > Date.now()) return res.set('X-Data-Cache','hit').json(prev.data);
    if (!inflight.has(key)) {
      inflight.set(key, request(kind, lat, lon).then(data=>{
        if(cache.size >= 256) cache.delete(cache.keys().next().value);
        cache.set(key,{data,expires:Date.now()+300000});
        return data;
      }).finally(()=>inflight.delete(key)));
    }
    res.json(await inflight.get(key));
  } catch {
    res.status(502).json({error:'Weather provider unavailable'});
  }
});
export default router;
