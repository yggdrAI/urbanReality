import axios from 'axios';
import { safeString } from '../utils/safe.js';
import { createLogger } from './logger.js';

const log = createLogger('geo');

/**
 * @param {string|number} lat
 * @param {string|number} lng
 * @param {import('axios').AxiosRequestConfig['signal']} [signal]
 */
export async function reverseGeocode(lat, lng, signal) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) {
    throw new Error('Invalid coordinates');
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${la}&lon=${ln}&zoom=18&addressdetails=1`;
    const { data } = await axios.get(url, {
      signal,
      timeout: 12000,
      headers: { 'User-Agent': 'UrbanIntelBackend/1.0' },
    });

    const a = data?.address || {};
    return {
      displayName: safeString(data?.display_name, 'Unknown'),
      placeName:
        a.village ||
        a.town ||
        a.city_district ||
        a.city ||
        a.county ||
        a.state ||
        'Unknown',
      city: a.city || a.town || a.village || null,
      district: a.state_district || a.county || a.region || null,
      state: a.state || null,
      postcode: a.postcode || null,
      country: a.country || null,
      raw: data,
    };
  } catch (e) {
    log.warn('Nominatim failed:', e.message);
    return {
      displayName: 'Unknown',
      placeName: 'Unknown',
      city: null,
      district: null,
      state: null,
      postcode: null,
      country: null,
      raw: null,
    };
  }
}
