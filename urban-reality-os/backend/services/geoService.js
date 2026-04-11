/**
 * Geospatial Service
 * Handles reverse geocoding, location validation, and spatial queries
 */

import axios from 'axios';
import NodeCache from 'node-cache';

const geoCache = new NodeCache({ stdTTL: 3600 }); // 1 hour

/**
 * Reverse geocode coordinates to location name
 */
export const reverseGeocode = async (lat, lng) => {
  if (!lat || !lng) throw new Error('Latitude and longitude required');

  const cacheKey = `geo_${lat}_${lng}`;
  const cached = geoCache.get(cacheKey);
  if (cached) return cached;

  try {
    // Using Nominatim (OpenStreetMap) - free, no key required
    const res = await axios.get('https://nominatim.openstreetmap.org/reverse', {
      params: {
        format: 'json',
        lat,
        lon: lng
      },
      headers: {
        'User-Agent': 'UrbanRealityOS/1.0'
      }
    });

    const address = res.data.address || {};
    const result = {
      address,
      city: address.city || address.town || address.village || address.hamlet || 'Unknown',
      district: address.state_district || address.county || address.city_district || '',
      state: address.state || '',
      country: address.country || '',
      display_name: res.data.display_name || ''
    };

    geoCache.set(cacheKey, result);
    return result;
  } catch (err) {
    console.error('Reverse geocode error:', err.message);
    return {
      address: {},
      city: 'Location',
      district: '',
      state: '',
      country: '',
      display_name: `${lat}, ${lng}`
    };
  }
};

/**
 * Validate coordinates
 */
export const validateCoordinates = (lat, lng) => {
  const latValid = lat >= -90 && lat <= 90;
  const lngValid = lng >= -180 && lng <= 180;

  if (!latValid || !lngValid) {
    throw new Error('Invalid coordinates: lat must be -90 to 90, lng must be -180 to 180');
  }

  return true;
};

/**
 * Calculate distance between two points (Haversine formula)
 */
export const calculateDistance = (lat1, lng1, lat2, lng2) => {
  const R = 6371; // Earth's radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

/**
 * Get bounding box for a radius
 */
export const getBoundingBox = (lat, lng, radiusKm) => {
  const latChange = radiusKm / 111; // 1 degree latitude ≈ 111 km
  const lngChange = radiusKm / (111 * Math.cos(lat * Math.PI / 180));

  return {
    north: lat + latChange,
    south: lat - latChange,
    east: lng + lngChange,
    west: lng - lngChange
  };
};

/**
 * Get grid cells for a location (0.001° grid ≈ 111m at equator)
 */
export const getGridCell = (lat, lng, gridSize = 0.001) => {
  const row = Math.floor(lat / gridSize);
  const col = Math.floor(lng / gridSize);
  return { row, col, gridSize };
};

/**
 * Format coordinates for API queries
 */
export const formatCoordinates = (lat, lng, format = 'latlng') => {
  switch (format) {
    case 'latlng':
      return `${lat},${lng}`;
    case 'lnglat':
      return `${lng},${lat}`;
    case 'object':
      return { lat, lng, lat: lat, lng: lng };
    default:
      return `${lat},${lng}`;
  }
};

export default {
  reverseGeocode,
  validateCoordinates,
  calculateDistance,
  getBoundingBox,
  getGridCell,
  formatCoordinates
};
