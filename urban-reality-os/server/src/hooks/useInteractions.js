// ================================================
// useInteractions — Map click/hover interaction hook
// 🔥 PERF: Facility hover throttle 300ms → 500ms
// 🔥 PERF: Deferred EventBus emit for hover events
// 🔥 PERF: Batch store updates in click handler
// 🔥 PERF: AQI hover throttle 100ms → 200ms
// 🔥 PERF: Canvas cursor set via cached reference
// 🔥 PERF: Worker message handler uses transferable check
// ================================================
import { useEffect, useRef } from 'react';
import { startTransition } from 'react';
import maplibregl from 'maplibre-gl';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';
import DataEngine from '../engines/DataEngine';
import EnvironmentalLayerEngine from '../engines/EnvironmentalLayerEngine';
import InteractionEngine from '../engines/InteractionEngine';
import LayerEngine from '../engines/LayerEngine';
import eventBus, { EVENTS } from '../core/EventBus';
import { throttle } from '../utils/cache';
import {
  BASE_YEAR,
  MAX_YEAR,
  IMPACT_MODEL,
  MAJOR_INDIAN_CITIES,
} from '../constants/mapConstants';
import { deriveDataConfidence, estimateRegionalMetrics } from '../utils/urbanIntelligence';
import { fuseIndiaEnvironmental, dataFusionConfidence } from '../utils/indiaDataFusion.js';
import { fetchGeeFeatures } from '../adapters/earthEngineAdapter';
import { nearestAqiStation } from '../adapters/aqiForecastAdapter';
import { buildUrbanFeatures } from '../engines/FeatureFusionEngine';
import { computeScenarioProjections } from '../engines/UrbanScenarioEngine';
import { buildActionRecommendations } from '../engines/IntelligenceRecommendations';
import { cityBrain } from '../engines/CityBrain';
import { resolveCityProfile, projectPopulation } from '../utils/cityProfile';
import SimulationInteraction from '../simulation/SimulationInteractionController.js';

const CITY_TOGGLE_SOURCE_ID = 'city-toggle-source';
const CITY_TOGGLE_LAYER_ID = 'city-toggle-layer';
const CITY_TOGGLE_LABEL_LAYER_ID = 'city-toggle-label-layer';
const OVERPASS_ENDPOINTS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const OVERPASS_TIMEOUT_MS = 9000;
const OVERPASS_BACKOFF_MS = 60000;
let overpassBackoffUntil = 0;

function buildCityFeatureCollection(cities = []) {
  return {
    type: 'FeatureCollection',
    features: cities
      .filter((city) => Number.isFinite(Number(city?.lat)) && Number.isFinite(Number(city?.lng)) && city?.name)
      .map((city, index) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [Number(city.lng), Number(city.lat)],
        },
        properties: {
          id: city.id || `${city.name}-${index}`,
          name: city.name,
          state: city.state || '',
          country: city.country || 'India',
        },
      })),
  };
}

function parseOverpassCities(payload) {
  const elements = Array.isArray(payload?.elements) ? payload.elements : [];
  return elements
    .filter((item) => item?.type === 'node' && Number.isFinite(item?.lat) && Number.isFinite(item?.lon))
    .map((item) => {
      const tags = item.tags || {};
      return {
        id: `osm-${item.id}`,
        name: tags['name:en'] || tags.name || null,
        state:
          tags['addr:state'] ||
          tags.state ||
          tags['is_in:state'] ||
          tags['addr:province'] ||
          '',
        country:
          tags['addr:country'] ||
          tags['is_in:country'] ||
          'India',
        lat: Number(item.lat),
        lng: Number(item.lon),
      };
    })
    .filter((item) => item.name);
}

async function fetchCitiesForBounds(bounds, signal) {
  if (Date.now() < overpassBackoffUntil) {
    return [];
  }

  const south = bounds.getSouth();
  const west = bounds.getWest();
  const north = bounds.getNorth();
  const east = bounds.getEast();
  const query = `[out:json][timeout:20];(node["place"~"city|town"](${south},${west},${north},${east}););out body;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(), OVERPASS_TIMEOUT_MS);
    const abortFromCaller = () => timeoutController.abort();

    try {
      if (signal) {
        if (signal.aborted) throw new Error('aborted');
        signal.addEventListener('abort', abortFromCaller, { once: true });
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: query,
        signal: timeoutController.signal,
      });

      if (!response.ok) continue;

      const payload = await response.json();
      return parseOverpassCities(payload);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
    } finally {
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', abortFromCaller);
    }
  }

  overpassBackoffUntil = Date.now() + OVERPASS_BACKOFF_MS;
  return [];
}

function safeRemoveLayer(map, layerId) {
  if (map.getLayer(layerId)) map.removeLayer(layerId);
}

function safeRemoveSource(map, sourceId) {
  if (map.getSource(sourceId)) map.removeSource(sourceId);
}

// ── Worker singleton ──
let _impactWorker = null;

function getImpactWorker() {
  if (!_impactWorker) {
    _impactWorker = new Worker(
      new URL('../workers/impactWorker.js', import.meta.url),
      { type: 'module' }
    );
  }
  return _impactWorker;
}

function runImpactWorker(payload) {
  return new Promise((resolve) => {
    const worker = getImpactWorker();
    const handler = (e) => {
      worker.removeEventListener('message', handler);
      resolve(e.data);
    };
    worker.addEventListener('message', handler);
    worker.postMessage(payload);
  });
}

export function destroyImpactWorker() {
  if (_impactWorker) {
    _impactWorker.terminate();
    _impactWorker = null;
  }
}

function clampValue(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(min, Math.min(max, number));
}

function deriveEnvironmentalSignals({ finalAQI, rainfall, rainProbability, realTimeAQI, tempC, cityData, realTimeGeo }) {
  const pm25 = Number(realTimeAQI?.pm25 ?? 0);
  const pm10 = Number(realTimeAQI?.pm10 ?? 0);
  const no2 = Number(realTimeAQI?.no2 ?? 0);
  const o3 = Number(realTimeAQI?.o3 ?? 0);

  const temperature = Number(
    cityData?.weather?.temperature ??
    realTimeGeo?.weather?.tempC ??
    tempC ??
    28
  );

  const humidity = clampValue(
    cityData?.weather?.humidity ??
      (70 + (rainProbability / 100) * 18 - (finalAQI / 400) * 10 - (pm25 / 40) * 4),
    15,
    98
  ) ?? 60;

  const co2 = clampValue(
    cityData?.co2 ??
      (385 + pm25 * 2.1 + no2 * 0.8 + o3 * 0.25 + rainfall * 0.9),
    350,
    1000
  ) ?? 385;

  const o2 = clampValue(
    cityData?.o2 ??
      (21.1 - pm25 * 0.008 - no2 * 0.0015 - o3 * 0.0005),
    18,
    22
  ) ?? 21.1;

  return {
    aqi: Number(finalAQI ?? realTimeAQI?.aqi ?? 0),
    rainfallMm: Number(rainfall ?? 0),
    rainProbability: Number(rainProbability ?? 0),
    temperature,
    humidity,
    co2,
    o2,
    pm25: Number.isFinite(pm25) ? pm25 : null,
    pm10: Number.isFinite(pm10) ? pm10 : null,
    no2: Number.isFinite(no2) ? no2 : null,
    o3: Number.isFinite(o3) ? o3 : null,
  };
}

export default function useInteractions() {
  const loading = useMapStore((s) => s.loading);
  const cityToggleMode = true;
  // 🔥 REMOVED: const layers = useMapStore((s) => s.layers); — caused re-render on every layer toggle
  const lastAQIRef = useRef(null);
  const yearRef = useRef(useMapStore.getState().year);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    const unsub = useMapStore.subscribe(
      (state) => state.year,
      (year) => { yearRef.current = year; },
      { fireImmediately: true }
    );
    return () => {
      isMountedRef.current = false;
      unsub();
    };
  }, []);

  // ── Map Click Handler ──
  useEffect(() => {
    if (loading) return;
    const map = MapEngine.getMap();
    if (!map) return;

    let lastClickTime = 0;

    const handleMapClick = async (e) => {
      // Phase 4: placement owns map clicks — do not run location analysis underneath
      if (SimulationInteraction.blocksMapLocationPick()) return;

      const cityLayerExists = Boolean(map.getLayer(CITY_TOGGLE_LAYER_ID));
      const selectedCityFeature = cityLayerExists
        ? (map.queryRenderedFeatures(e.point, { layers: [CITY_TOGGLE_LAYER_ID] })?.[0] || null)
        : null;
      const selectedCityName = selectedCityFeature?.properties?.name
        ? String(selectedCityFeature.properties.name)
        : null;
      const selectedCityState = selectedCityFeature?.properties?.state
        ? String(selectedCityFeature.properties.state)
        : null;
      const selectedCityCountry = selectedCityFeature?.properties?.country
        ? String(selectedCityFeature.properties.country)
        : 'India';
      const selectedCityLabel = [selectedCityName, selectedCityState, selectedCityCountry]
        .filter(Boolean)
        .join(', ')
        || selectedCityName
        || 'Offline estimate';
      if (cityToggleMode && !selectedCityName) return;

      const now = Date.now();
      if (now - lastClickTime < 400) return; // 🔥 Debounce 300→400ms
      lastClickTime = now;

      const featureCoordinates = Array.isArray(selectedCityFeature?.geometry?.coordinates)
        ? selectedCityFeature.geometry.coordinates
        : null;
      const lng = Number(featureCoordinates?.[0] ?? e.lngLat.lng);
      const lat = Number(featureCoordinates?.[1] ?? e.lngLat.lat);
      const y = yearRef.current;
      const macroData = DataEngine.getMacroData();

      const sessionId = InteractionEngine.newSession();
      const requestTime = InteractionEngine.markRequestTime();
      const controller = InteractionEngine.getClickAbortController();
      const signal = controller.signal;

      // 🔥 PERF: Single batchSet instead of 4 separate sets
      useMapStore.getState().batchSet({
        locationData: {
          placeName: selectedCityName ? `Analyzing ${selectedCityName}...` : 'Analyzing…', lat, lng, year: y,
          finalAQI: null, realTimeAQI: lastAQIRef.current,
          rainfall: 0, impact: null, demographics: null,
          analysis: null, analysisLoading: true,
        },
        uiMode: 'location',
        activeLocation: { lat, lng, isInitialLoading: true, sessionId },
        analysisLoading: true,
        urbanAnalysis: null,
      });

      eventBus.emit(EVENTS.LOCATION_SELECTED, { lat, lng, year: y });

      try {
        const {
          placeName,
          geo,
          realTimeAQI,
          rainData,
          trafficJson,
          realtimeGeo,
          cityIntel,
        } = await DataEngine.fetchLocationData(lat, lng, signal);

        if (!isMountedRef.current || !InteractionEngine.isCurrentSession(sessionId)) return;

        const cityPayload = cityIntel && (cityIntel.status === 'success' || cityIntel.data || cityIntel.geo)
          ? cityIntel
          : null;
        const cityLocation = cityPayload?.location || cityPayload?.geo || null;
        const cityData = cityPayload?.data || null;
        const cityProfile = resolveCityProfile({
          city: selectedCityName || cityLocation?.city || geo?.city || placeName,
          state: selectedCityState || cityLocation?.state || geo?.state,
          lat,
          lng,
        });

        const resolvedCity = selectedCityName || cityLocation?.city || geo?.city || cityProfile?.city || null;
        const resolvedDistrict = cityLocation?.district || geo?.district || null;
        const resolvedState = selectedCityState || cityLocation?.state || geo?.state || cityProfile?.state || null;
        const resolvedCountry = selectedCityCountry || cityLocation?.country || geo?.country || 'India';
        const resolvedPlaceName = cityLocation
          ? [selectedCityName || cityLocation.city, cityLocation.district, resolvedState].filter(Boolean).join(', ')
          : ([resolvedCity, resolvedDistrict, resolvedState].filter(Boolean).join(', ') || selectedCityName || placeName);

        const rainfall = cityData?.weather?.rainfall_mm ?? (rainData ? rainData.rain : 0);
        const rainProbability = cityData?.weather?.rain_probability ?? (rainData ? rainData.probability : 0);
        const tempC = cityData?.weather?.temperature ?? realtimeGeo?.weather?.tempC ?? null;
        lastAQIRef.current = realTimeAQI;

        const dataConfidence = deriveDataConfidence({
          hadGeocode: Boolean(resolvedPlaceName && resolvedPlaceName !== 'Unknown Location'),
          hadAqi: Boolean((realTimeAQI && Number.isFinite(realTimeAQI.aqi)) || Number.isFinite(cityData?.aqi)),
          hadRain: Boolean(rainfall > 0 || rainProbability > 0),
          hadTraffic: Boolean(trafficJson?.flowSegmentData),
        });
        const economicProxy = {
          nightLights01: estimateRegionalMetrics(lat, lng).nightLights01,
        };

        const yearsElapsed = y - BASE_YEAR;
        const timeFactor = yearsElapsed / (MAX_YEAR - BASE_YEAR);

        let currentTrafficFactor = IMPACT_MODEL.baseTraffic;
        if (trafficJson?.flowSegmentData) {
          const { currentSpeed, freeFlowSpeed } = trafficJson.flowSegmentData;
          if (freeFlowSpeed > 0) {
            currentTrafficFactor = Math.max(0, Math.min(1, 1 - currentSpeed / freeFlowSpeed));
          }
        }
        const projectedTraffic = currentTrafficFactor + 0.5 * timeFactor;

        const rainFactor = Math.min(rainfall / 20, 1);
        const rainProbFactor = rainProbability / 100;
        const FloodRisk = Math.min(
          1,
          IMPACT_MODEL.baseFloodRisk +
            (IMPACT_MODEL.maxFloodRisk - IMPACT_MODEL.baseFloodRisk) * timeFactor +
            rainFactor * 0.4 +
            rainProbFactor * 0.2
        );

        let nearestVal = null;
        const aqiGeo = DataEngine.getAqiGeo();
        if (!realTimeAQI && aqiGeo?.features?.length) {
          let bestDist = Infinity;
          const features = aqiGeo.features;
          for (let i = 0; i < features.length; i++) {
            const coords = features[i].geometry.coordinates;
            const d = (lat - coords[1]) ** 2 + (lng - coords[0]) ** 2;
            if (d < bestDist && Number.isFinite(features[i].properties?.aqi)) {
              bestDist = d;
              nearestVal = features[i].properties.aqi;
            }
          }
        }

        const finalAQI = realTimeAQI?.aqi ?? cityData?.aqi ?? nearestVal ?? IMPACT_MODEL.baseAQI;
        // The backend answers with seeded placeholder values when no AQI provider responds
        // (provider names such as "synthetic-fallback" or "waqi-error-fallback"); the default
        // model value is a placeholder too. Either way the UI must call the number an estimate.
        const realProvider = String(realTimeAQI?.provider || '');
        const aqiEstimated = !Number.isFinite(realTimeAQI?.aqi) && !Number.isFinite(cityData?.aqi) && !Number.isFinite(nearestVal)
          ? true
          : (Number.isFinite(realTimeAQI?.aqi) && /fallback|synthetic/i.test(realProvider) && !realTimeAQI?.fallbackFrom);
        const cityProfilePopulation = Number.isFinite(Number(cityProfile?.population)) && Number(cityProfile.population) > 0
          ? Number(cityProfile.population)
          : null;
        const cityPopulation = cityProfilePopulation ?? Number(cityData?.population?.estimate);
        const environmentalSignals = deriveEnvironmentalSignals({
          finalAQI,
          rainfall,
          rainProbability,
          realTimeAQI,
          tempC,
          cityData,
          realTimeGeo,
        });

        const inferredGrowthRate = Number(
          cityData?.population?.growth_rate_pct ??
          cityData?.population?.growthRate ??
          demographics?.growthRate ??
          cityProfile?.growthRate ??
          1.6
        );
        const inferredTfr = Number(
          cityData?.demographics?.tfr ??
          demographics?.tfr ??
          cityProfile?.tfr ??
          1.9
        );

        const projectedProfilePopulation = projectPopulation(cityProfile?.population, inferredGrowthRate, BASE_YEAR, y);

        const impact = await runImpactWorker({
          year: y, baseYear: BASE_YEAR,
          populationBase: Number.isFinite(cityPopulation) && cityPopulation > 0
            ? cityPopulation
            : (macroData?.population?.value),
          aqi: finalAQI, rainfallMm: rainfall,
          trafficCongestion: projectedTraffic,
          floodRisk: FloodRisk, worldBank: macroData,
        });

        if (!isMountedRef.current || !InteractionEngine.isCurrentSession(sessionId)) return;

        const resolvedPopulation = Number.isFinite(cityProfilePopulation) && cityProfilePopulation > 0
          ? Math.round(cityProfilePopulation)
          : (Number.isFinite(cityPopulation) && cityPopulation > 0
            ? Math.round(cityPopulation)
            : (projectedProfilePopulation || impact.population));

        const fd = DataEngine.getFacilityData() || {};
        const fh = Number.isFinite(Number(cityData?.infrastructure?.hospitals_effective))
          ? Number(cityData.infrastructure.hospitals_effective)
          : (fd.hospitals?.length ?? 0);
        const fp = Number.isFinite(Number(cityData?.infrastructure?.emergency_services))
          ? Number(cityData.infrastructure.emergency_services)
          : (fd.policeStations?.length ?? 0);
        const ff = fd.fireStations?.length ?? 0;
        const fs = Number.isFinite(Number(cityData?.infrastructure?.schools))
          ? Number(cityData.infrastructure.schools)
          : (fd.schools?.length ?? fd.school?.length ?? 0);

        const [climo, geePack] = await Promise.all([
          fuseIndiaEnvironmental(lat, lng, signal),
          (async () => {
            const ac = new AbortController();
            const tid = setTimeout(() => ac.abort(), 4500);
            try {
              const r = await fetchGeeFeatures(lat, lng, ac.signal);
              clearTimeout(tid);
              return r;
            } catch {
              clearTimeout(tid);
              return {
                source: 'none',
                ndvi01: null,
                nightLights01: null,
                landSurfaceTempC: null,
                waterProximity01: null,
                elevationM: null,
              };
            }
          })(),
        ]);

        const satellite = { ...geePack };
        const tempForFeatures =
          tempC ?? satellite.landSurfaceTempC ?? climo.tAvgC ?? null;

        const intelligenceFeatures = buildUrbanFeatures({
          lat,
          lng,
          population: impact.population,
          aqi: finalAQI,
          rainfallMm: rainfall,
          tempC: tempForFeatures,
          floodRisk01: FloodRisk,
          facilities: {
            hospitals: fh,
            policeStations: fp,
            fireStations: ff,
            schools: fs,
          },
          geo,
          satellite,
          climo,
        });

        const st = useMapStore.getState();
        const brainSnap = cityBrain.analyzeUrbanContext({
          gis: {
            layers: st.layers || {},
            mapStyle: st.mapStyle || 'default',
            terrainSubLayers: st.terrainSubLayers || {},
          },
          realtime: {
            aqi: finalAQI,
            rainfallMm: rainfall,
            tempC: tempForFeatures,
            temperature: environmentalSignals.temperature,
            humidity: environmentalSignals.humidity,
            co2: environmentalSignals.co2,
            o2: environmentalSignals.o2,
            pm25: environmentalSignals.pm25,
            pm10: environmentalSignals.pm10,
            no2: environmentalSignals.no2,
            o3: environmentalSignals.o3,
          },
          simulation: st.simulationState || {},
          facilities: {
            hospitals: fh,
            policeStations: fp,
            fireStations: ff,
            schools: fs,
          },
          demographics: {
            population: resolvedPopulation,
            growthRate: Number.isFinite(inferredGrowthRate) ? inferredGrowthRate : 1.6,
          },
          impact: { risk: impact.risk },
          population: resolvedPopulation,
          economicProxy: {
            nightLights01: intelligenceFeatures.nightLightIntensity,
          },
        });

        const scenarioProjections = computeScenarioProjections({
          currentYear: y,
          population: resolvedPopulation,
          growthRatePct: inferredGrowthRate,
          livability: brainSnap.scores.livability,
          risk: brainSnap.scores.risk,
          floodRisk01: FloodRisk,
          aqi: finalAQI,
          tempC: tempForFeatures,
          greenCoverPct: intelligenceFeatures.greenCover,
          rainfallMm: rainfall,
        });

        const intelligenceRecommendations = buildActionRecommendations(
          intelligenceFeatures,
          brainSnap.recommendations
        );

        const intelligenceConfidenceScore = dataFusionConfidence({
          geocode: Boolean(resolvedPlaceName && resolvedPlaceName !== 'Unknown Location'),
          aqiLive: Boolean((realTimeAQI && Number.isFinite(realTimeAQI.aqi)) || Number.isFinite(cityData?.aqi)),
          rainLive: Boolean(rainfall > 0 || rainProbability > 0),
          osmFacilities: fh + fp + ff + fs > 2,
          nasaClimo: climo.tAvgC != null,
          gee: satellite.source === 'gee-proxy',
        });

        // 🔥 PERF: Single batchSet instead of 5 separate store calls
        startTransition(() => {
          if (!isMountedRef.current) return;
          useMapStore.getState().batchSet({
            impactData: {
              zone: `${resolvedPlaceName} (${y})`,
              peopleAffected: impact.peopleAffected,
              economicLossCr: impact.economicLossCr,
              risk: impact.risk,
              riskLabel: impact.riskLabel,
              people: impact.peopleAffected,
              loss: impact.economicLossCr,
            },
            locationPopulation: null,
            demographics: {
              population: resolvedPopulation,
              growthRate: Number.isFinite(inferredGrowthRate) ? Number(inferredGrowthRate.toFixed(2)) : 1.6,
              tfr: Number.isFinite(inferredTfr) ? Number(inferredTfr.toFixed(2)) : 1.9,
              migrantsPct: 21,
            },
            activeLocation: {
              lat, lng, placeName: resolvedPlaceName,
              baseAQI: finalAQI, baseRainfall: rainfall,
              baseTraffic: currentTrafficFactor, baseFloodRisk: FloodRisk,
              worldBank: macroData, sessionId,
              isInitialLoading: false,
              geo: cityLocation
                ? {
                    ...(geo || {}),
                    city: cityLocation.city || geo?.city || cityProfile?.city || null,
                    district: cityLocation.district || geo?.district || null,
                    state: selectedCityState || cityLocation.state || geo?.state || cityProfile?.state || null,
                    country: selectedCityCountry || cityLocation.country || geo?.country || 'India',
                  }
                : {
                    ...(geo || {}),
                    city: selectedCityName || geo?.city || cityProfile?.city || null,
                    state: selectedCityState || geo?.state || cityProfile?.state || null,
                    country: selectedCityCountry || geo?.country || 'India',
                  },
              dataConfidence,
              economicProxy,
              tempC,
            },
            ...(InteractionEngine.isCurrentSession(sessionId) ? {
              locationData: {
                placeName: resolvedPlaceName, lat, lng, year: y, finalAQI, aqiEstimated, realTimeAQI,
                rainfall, impact,
                environmentalSignals,
                demographics: {
                  population: resolvedPopulation,
                  growthRate: Number.isFinite(inferredGrowthRate) ? Number(inferredGrowthRate.toFixed(2)) : 1.6,
                  tfr: Number.isFinite(inferredTfr) ? Number(inferredTfr.toFixed(2)) : 1.9,
                  migrantsPct: 21,
                },
                cityProfile,
                analysis: null, analysisLoading: true,
                geo: cityLocation
                  ? {
                      ...(geo || {}),
                      city: selectedCityName || cityLocation.city || geo?.city || cityProfile?.city || null,
                      district: cityLocation.district || geo?.district || null,
                      state: selectedCityState || cityLocation.state || geo?.state || cityProfile?.state || null,
                      country: selectedCityCountry || cityLocation.country || geo?.country || 'India',
                    }
                  : {
                      ...(geo || {}),
                      city: selectedCityName || geo?.city || cityProfile?.city || null,
                      state: selectedCityState || geo?.state || cityProfile?.state || null,
                      country: selectedCityCountry || geo?.country || 'India',
                    },
                dataConfidence,
                tempC,
                intelligenceFeatures,
                scenarioProjections,
                intelligenceRecommendations,
                intelligenceConfidenceScore,
                cityIntel,
                cityBrain: brainSnap,
              }
            } : {}),
          });
        });

        eventBus.emitDeferred(EVENTS.LOCATION_DATA_READY, { lat, lng, placeName: resolvedPlaceName });

        // AI Analysis (background)
        const aiController = InteractionEngine.getClickAbortController();
        const aiSignal = aiController.signal;

        (async () => {
          try {
            if (!isMountedRef.current || !InteractionEngine.isCurrentSession(sessionId)) return;

            eventBus.emitDeferred(EVENTS.ANALYSIS_STARTED, { zone: resolvedPlaceName, year: y });

            const analysis = await DataEngine.fetchAIAnalysis({
              zone: `${resolvedPlaceName} (${y})`,
              year: y,
              baseYear: BASE_YEAR,
              aqi: finalAQI,
              rainfallMm: rainfall,
              traffic: projectedTraffic,
              floodRisk: FloodRisk,
              peopleAffected: impact.peopleAffected,
              economicLossCr: impact.economicLossCr,
              features: intelligenceFeatures,
              placeName: resolvedPlaceName,
              state: cityLocation?.state || geo?.state,
              district: cityLocation?.district || geo?.district,
              livability: brainSnap.scores.livability,
              risk: brainSnap.scores.risk,
              intelligenceConfidenceScore,
            }, { signal: aiSignal });

            if (!isMountedRef.current || !InteractionEngine.isCurrentSession(sessionId)) return;

            if (InteractionEngine.isLatestRequest(requestTime)) {
              useMapStore.getState().batchSet({
                urbanAnalysis: analysis || 'No analysis available.',
                analysisLoading: false,
              });
              useMapStore.getState().setLocationData((prev) =>
                prev ? { ...prev, analysis: analysis || 'No analysis available.', analysisLoading: false } : null
              );
              eventBus.emitDeferred(EVENTS.ANALYSIS_READY, { zone: resolvedPlaceName, analysis });
            }
          } catch (err) {
            if (err?.name === 'AbortError') return;
            if (!isMountedRef.current) return;
            if (InteractionEngine.isLatestRequest(requestTime) && InteractionEngine.isCurrentSession(sessionId)) {
              useMapStore.getState().batchSet({
                urbanAnalysis: null,
                analysisLoading: false,
              });
              useMapStore.getState().setLocationData((prev) =>
                prev ? { ...prev, analysis: null, analysisLoading: false } : null
              );
            }
          }
        })();
      } catch (fatalError) {
        if (fatalError?.name === 'AbortError') return;
        if (!isMountedRef.current) return;

        const y = yearRef.current;
        const macroData = DataEngine.getMacroData();
        const est = estimateRegionalMetrics(lat, lng);
        const fallbackFlood = Math.min(1, est.coastalFlood01 * 0.65 + est.ruralSparse01 * 0.15 + 0.18);
        const fallbackCityProfile = resolveCityProfile({
          city: selectedCityName || selectedCityLabel,
          state: selectedCityState || null,
          lat,
          lng,
        });

        try {
          const impact = await runImpactWorker({
            year: y,
            baseYear: BASE_YEAR,
            populationBase: fallbackCityProfile?.population ?? macroData?.population?.value,
            aqi: IMPACT_MODEL.baseAQI,
            rainfallMm: 2,
            trafficCongestion: IMPACT_MODEL.baseTraffic,
            floodRisk: fallbackFlood,
            worldBank: macroData,
          });

          if (!isMountedRef.current || !InteractionEngine.isCurrentSession(sessionId)) return;

          startTransition(() => {
            useMapStore.getState().batchSet({
              impactData: {
                zone: `Estimate (${lat.toFixed(2)}, ${lng.toFixed(2)}) (${y})`,
                peopleAffected: impact.peopleAffected,
                economicLossCr: impact.economicLossCr,
                risk: impact.risk,
                riskLabel: impact.riskLabel,
                people: impact.peopleAffected,
                loss: impact.economicLossCr,
              },
              demographics: {
                population: impact.population,
                growthRate: 1.6,
                tfr: 1.9,
                migrantsPct: 21,
              },
              activeLocation: {
                lat,
                lng,
                placeName: selectedCityName || selectedCityLabel,
                baseAQI: IMPACT_MODEL.baseAQI,
                baseRainfall: 2,
                baseTraffic: IMPACT_MODEL.baseTraffic,
                baseFloodRisk: fallbackFlood,
                worldBank: macroData,
                sessionId,
                cityProfile: fallbackCityProfile,
                geo: {
                  city: fallbackCityProfile?.city || selectedCityName || null,
                  state: fallbackCityProfile?.state || selectedCityState || null,
                  country: selectedCityCountry || 'India',
                },
                dataConfidence: 'estimated',
                economicProxy: { nightLights01: est.nightLights01 },
                tempC: null,
                environmentalSignals: {
                  aqi: IMPACT_MODEL.baseAQI,
                  rainfallMm: 2,
                  rainProbability: 0,
                  temperature: null,
                  humidity: null,
                  co2: null,
                  o2: null,
                  pm25: null,
                  pm10: null,
                  no2: null,
                  o3: null,
                },
              },
              locationData: {
                placeName: selectedCityName || selectedCityLabel,
                lat,
                lng,
                year: y,
                finalAQI: IMPACT_MODEL.baseAQI,
                realTimeAQI: null,
                rainfall: 2,
                impact,
                cityProfile: fallbackCityProfile,
                geo: {
                  city: fallbackCityProfile?.city || selectedCityName || null,
                  state: fallbackCityProfile?.state || selectedCityState || null,
                  country: selectedCityCountry || 'India',
                },
                environmentalSignals: {
                  aqi: IMPACT_MODEL.baseAQI,
                  rainfallMm: 2,
                  rainProbability: 0,
                  temperature: null,
                  humidity: null,
                  co2: null,
                  o2: null,
                  pm25: null,
                  pm10: null,
                  no2: null,
                  o3: null,
                },
                demographics: {
                  population: impact.population,
                  growthRate: 1.6,
                  tfr: 1.9,
                  migrantsPct: 21,
                },
                analysis: 'Live APIs unavailable — showing model estimate for this coordinate.',
                analysisLoading: false,
                geo: null,
                dataConfidence: 'estimated',
                tempC: null,
                cityBrain: cityBrain.analyzeUrbanContext({
                  gis: { layers: useMapStore.getState().layers || {}, mapStyle: useMapStore.getState().mapStyle || 'default', terrainSubLayers: useMapStore.getState().terrainSubLayers || {} },
                  realtime: { aqi: IMPACT_MODEL.baseAQI, rainfallMm: 2 },
                  simulation: useMapStore.getState().simulationState || {},
                  facilities: { hospitals: 0, policeStations: 0, fireStations: 0, schools: 0 },
                  demographics: { population: impact.population, growthRate: 1.6 },
                  impact: { risk: impact.risk },
                  population: impact.population,
                }),
              },
            });
          });
        } catch {
          useMapStore.getState().batchSet({
            activeLocation: {
              lat,
              lng,
              placeName: 'Error',
              sessionId,
              dataConfidence: 'estimated',
            },
            locationData: {
              placeName: 'Error',
              lat,
              lng,
              year: y,
              analysis: 'Failed to load details',
              analysisLoading: false,
            },
          });
        }
      }
    };

    map.on('click', handleMapClick);
    return () => { map.off('click', handleMapClick); };
  }, [loading]);

  // ── City Toggle Layer (India city markers) ──
  useEffect(() => {
    if (loading) return;
    const map = MapEngine.getMap();
    if (!map) return;

    let abortController = null;

    const ensureCityLayers = () => {
      if (!map.getSource(CITY_TOGGLE_SOURCE_ID)) {
        map.addSource(CITY_TOGGLE_SOURCE_ID, {
          type: 'geojson',
          data: buildCityFeatureCollection([]),
        });
      }

      if (!map.getLayer(CITY_TOGGLE_LAYER_ID)) {
        map.addLayer({
          id: CITY_TOGGLE_LAYER_ID,
          type: 'circle',
          source: CITY_TOGGLE_SOURCE_ID,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 3.5, 7, 5, 10, 7],
            'circle-color': '#0ea5e9',
            'circle-stroke-color': '#e0f2fe',
            'circle-stroke-width': 1.2,
            'circle-opacity': 0.88,
          },
        });
      }

      if (!map.getLayer(CITY_TOGGLE_LABEL_LAYER_ID)) {
        map.addLayer({
          id: CITY_TOGGLE_LABEL_LAYER_ID,
          type: 'symbol',
          source: CITY_TOGGLE_SOURCE_ID,
          layout: {
            'text-field': ['get', 'name'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 8, 11, 11, 13],
            'text-offset': [0, 1.1],
            'text-anchor': 'top',
            'text-allow-overlap': false,
          },
          paint: {
            'text-color': '#dbeafe',
            'text-halo-color': 'rgba(2, 6, 23, 0.8)',
            'text-halo-width': 1.1,
            'text-opacity': 0.9,
          },
        });
      }
    };

    const updateCities = async () => {
      ensureCityLayers();
      const source = map.getSource(CITY_TOGGLE_SOURCE_ID);
      if (!source || typeof source.setData !== 'function') return;

      const staticCities = MAJOR_INDIAN_CITIES.map((city) => {
        const profile = resolveCityProfile({ city: city.name, lat: city.lat, lng: city.lng });
        return {
          ...city,
          id: `major-${city.name}`,
          state: profile?.state || '',
          country: 'India',
        };
      });
      if (!cityToggleMode) {
        source.setData(buildCityFeatureCollection([]));
        return;
      }

      if (map.getZoom() < 5) {
        source.setData(buildCityFeatureCollection(staticCities));
        return;
      }

      try {
        abortController?.abort();
        abortController = new AbortController();
        const fetched = await fetchCitiesForBounds(map.getBounds(), abortController.signal);

        const dedupe = new Map();
        for (const city of [...staticCities, ...fetched]) {
          const key = `${String(city.name).toLowerCase()}|${Number(city.lat).toFixed(3)}|${Number(city.lng).toFixed(3)}`;
          if (!dedupe.has(key)) dedupe.set(key, city);
        }

        const mergedCities = Array.from(dedupe.values()).slice(0, 1200);
        source.setData(buildCityFeatureCollection(mergedCities));
      } catch {
        source.setData(buildCityFeatureCollection(staticCities));
      }
    };

    ensureCityLayers();

    map.setLayoutProperty(CITY_TOGGLE_LAYER_ID, 'visibility', cityToggleMode ? 'visible' : 'none');
    map.setLayoutProperty(CITY_TOGGLE_LABEL_LAYER_ID, 'visibility', cityToggleMode ? 'visible' : 'none');

    const handleCityHover = () => { map.getCanvas().style.cursor = cityToggleMode ? 'pointer' : ''; };
    const handleCityLeave = () => { map.getCanvas().style.cursor = ''; };

    map.on('mousemove', CITY_TOGGLE_LAYER_ID, handleCityHover);
    map.on('mouseleave', CITY_TOGGLE_LAYER_ID, handleCityLeave);
    map.on('moveend', updateCities);
    map.on('style.load', updateCities);

    updateCities();

    return () => {
      abortController?.abort();
      map.off('mousemove', CITY_TOGGLE_LAYER_ID, handleCityHover);
      map.off('mouseleave', CITY_TOGGLE_LAYER_ID, handleCityLeave);
      map.off('moveend', updateCities);
      map.off('style.load', updateCities);
      map.getCanvas().style.cursor = '';

      if (!cityToggleMode) {
        safeRemoveLayer(map, CITY_TOGGLE_LABEL_LAYER_ID);
        safeRemoveLayer(map, CITY_TOGGLE_LAYER_ID);
        safeRemoveSource(map, CITY_TOGGLE_SOURCE_ID);
      }
    };
  }, [loading]);

  // ── AQI Layer Hover / Click → NCR forecast station ──
  useEffect(() => {
    if (loading) return;
    const aqiEnabled = useMapStore.getState().layers.aqi;
    if (!aqiEnabled) return;
    const map = MapEngine.getMap();
    if (!map || !map.getLayer('aqi-layer')) return;

    let cursorIsPointer = false;
    const canvas = map.getCanvas();

    const handleAQIMouseMove = throttle(() => {
      if (!cursorIsPointer) {
        canvas.style.cursor = 'pointer';
        cursorIsPointer = true;
      }
    }, 200);

    const handleMouseLeave = () => {
      if (cursorIsPointer) {
        canvas.style.cursor = '';
        cursorIsPointer = false;
      }
    };

    const handleAqiClick = (e) => {
      const f = e?.features?.[0];
      if (!f) return;
      const coords = f.geometry?.coordinates || [];
      const lng = Number(coords?.[0]);
      const lat = Number(coords?.[1]);
      const stations = useMapStore.getState().aqiForecastStations || [];
      const nearest = nearestAqiStation(lat, lng, stations, 80);
      if (nearest?.id) {
        useMapStore.getState().setAqiForecastStationId(nearest.id);
      } else {
        // City-level OpenWeather points: default Delhi NCR → Anand Vihar
        const city = String(f.properties?.city || f.properties?.name || '').toLowerCase();
        if (
          city.includes('delhi') ||
          city.includes('noida') ||
          city.includes('ghaziabad') ||
          city.includes('gurugram') ||
          city.includes('gurgaon') ||
          city.includes('faridabad')
        ) {
          useMapStore.getState().setAqiForecastStationId('DEL_AV');
        }
      }
    };

    map.on('mousemove', 'aqi-layer', handleAQIMouseMove);
    map.on('mouseleave', 'aqi-layer', handleMouseLeave);
    map.on('click', 'aqi-layer', handleAqiClick);

    return () => {
      map.off('mousemove', 'aqi-layer', handleAQIMouseMove);
      map.off('mouseleave', 'aqi-layer', handleMouseLeave);
      map.off('click', 'aqi-layer', handleAqiClick);
    };
  }, [loading]);

  // ── Environmental Layer Hover/Click (Air Quality + CO2) ──
  useEffect(() => {
    if (loading) return;
    const map = MapEngine.getMap();
    if (!map || !map.getCanvas) return;

    const probeLayers = ['env-air-quality-points', 'env-co2-points', 'env-wind-lines'].filter((id) => map.getLayer(id));
    if (!probeLayers.length) return;

    const canvas = map.getCanvas();
    let pointerActive = false;
    let popup = null;

    const setEnvironmentHover = useMapStore.getState().setEnvironmentHover;
    const setEnvironmentSelection = useMapStore.getState().setEnvironmentSelection;

    const ensurePopup = () => {
      if (!popup) {
        popup = new maplibregl.Popup({
          closeButton: false,
          closeOnClick: false,
          offset: 14,
          className: 'env-glass-popup',
        });
      }
      return popup;
    };

    const popupHtml = (props) => {
      const metric = String(props.type || '').toUpperCase();
      if (metric === 'WIND') {
        const speed = Number(props.speed ?? props.value ?? 0);
        const direction = Number(props.direction ?? 0);
        return `<div style="padding:8px 10px;min-width:170px;background:rgba(15,23,42,.76);backdrop-filter:blur(10px);border:1px solid rgba(148,163,184,.25);border-radius:10px;color:#e2e8f0;font-size:12px;line-height:1.4;"><div style="font-weight:700;margin-bottom:6px;">Wind</div><div>Speed: <b>${speed.toFixed(1)} km/h</b></div><div>Direction: <b>${direction.toFixed(0)}°</b></div></div>`;
      }
      if (metric === 'CO2') {
        const value = Number(props.value ?? 0);
        const aqiEq = Math.max(0, Math.min(500, Math.round((value - 350) * 0.45)));
        const impact = value > 800 ? 'High concentration risk' : value > 600 ? 'Elevated exposure' : 'Low concern';
        return `<div style="padding:8px 10px;min-width:190px;background:rgba(15,23,42,.76);backdrop-filter:blur(10px);border:1px solid rgba(148,163,184,.25);border-radius:10px;color:#e2e8f0;font-size:12px;line-height:1.4;"><div style="font-weight:700;margin-bottom:6px;">CO2</div><div>Pollution: <b>${Math.round(value)} ppm</b></div><div>AQI Eq: <b>${aqiEq}</b></div><div>Impact: <b>${impact}</b></div></div>`;
      }
      if (metric === 'O2') {
        const value = Number(props.value ?? 0);
        const rating = value >= 75 ? 'Healthy air' : value >= 45 ? 'Moderate air' : 'Low oxygen quality';
        return `<div style="padding:8px 10px;min-width:190px;background:rgba(15,23,42,.76);backdrop-filter:blur(10px);border:1px solid rgba(148,163,184,.25);border-radius:10px;color:#e2e8f0;font-size:12px;line-height:1.4;"><div style="font-weight:700;margin-bottom:6px;">O2</div><div>Oxygen Index: <b>${value.toFixed(1)}</b></div><div>Air Quality: <b>${rating}</b></div></div>`;
      }
      const value = Number(props.value ?? 0);
      return `<div style="padding:8px 10px;min-width:170px;background:rgba(15,23,42,.76);backdrop-filter:blur(10px);border:1px solid rgba(148,163,184,.25);border-radius:10px;color:#e2e8f0;font-size:12px;line-height:1.4;"><div style="font-weight:700;margin-bottom:6px;">${metric || 'AQI'}</div><div>Value: <b>${value.toFixed(1)}</b></div></div>`;
    };

    const onMove = throttle((e) => {
      if (!e?.features?.length) return;
      const f = e.features[0];
      const props = f.properties || {};
      if (!pointerActive) {
        canvas.style.cursor = 'pointer';
        pointerActive = true;
      }
      setEnvironmentHover({
        x: e.point?.x,
        y: e.point?.y,
        type: props.type || 'AQI',
        value: props.value,
        city: props.city || 'Unknown',
        healthImpact: props.healthImpact || 'Unknown',
        pollutants: props.pollutants || null,
      });
    }, 140);

    const onLeave = () => {
      if (pointerActive) {
        canvas.style.cursor = '';
        pointerActive = false;
      }
      setEnvironmentHover(null);
    };

    const onClick = async (e) => {
      const f = e?.features?.[0];
      if (!f) return;
      const props = f.properties || {};
      const metric = String(props.type || 'AQI').toLowerCase();
      const coords = f.geometry?.coordinates || [];
      const lat = Number(coords?.[1]);
      const lng = Number(coords?.[0]);

      setEnvironmentSelection({
        metric: props.type || 'AQI',
        value: props.value,
        city: props.city || 'Unknown',
        healthImpact: props.healthImpact || 'Unknown',
        pollutants: props.pollutants || null,
        trend: [],
        ts: Date.now(),
      });

      const trend = await EnvironmentalLayerEngine.getHistoricalSeries(lat, lng, metric === 'co2' ? 'co2' : metric, 72);
      setEnvironmentSelection({
        metric: props.type || 'AQI',
        value: props.value,
        city: props.city || 'Unknown',
        healthImpact: props.healthImpact || 'Unknown',
        pollutants: props.pollutants || null,
        trend,
        ts: Date.now(),
      });

      // When air-quality point is clicked near NCR, sync the AQI forecast panel station
      if (metric === 'aqi' || metric === 'pm25' || !metric || metric === 'air') {
        const stations = useMapStore.getState().aqiForecastStations || [];
        const nearest = nearestAqiStation(lat, lng, stations, 80);
        if (nearest?.id) {
          useMapStore.getState().setAqiForecastStationId(nearest.id);
        }
      }

      const p = ensurePopup();
      p.setLngLat(e.lngLat).setHTML(popupHtml(props)).addTo(map);
    };

    for (const layerId of probeLayers) {
      map.on('mousemove', layerId, onMove);
      map.on('mouseleave', layerId, onLeave);
      map.on('click', layerId, onClick);
    }

    return () => {
      for (const layerId of probeLayers) {
        if (!map.getLayer(layerId)) continue;
        map.off('mousemove', layerId, onMove);
        map.off('mouseleave', layerId, onLeave);
        map.off('click', layerId, onClick);
      }
      if (popup) popup.remove();
      setEnvironmentHover(null);
    };
  }, [loading]);

  // ── Facility Layer Hover — 🔥 500ms throttle (was 300ms) ──
  useEffect(() => {
    if (loading) return;
    const map = MapEngine.getMap();
    if (!map || !map.getCanvas) return;

    const facilityPlugin = LayerEngine.getPlugin('facility');
    if (!facilityPlugin) return;

    const layerIds = facilityPlugin.getLayerIds();
    if (!layerIds || layerIds.length === 0) return;

    const setHoveredFacility = useMapStore.getState().setHoveredFacility;
    const canvas = map.getCanvas();

    let cursorSet = false;
    let lastHoveredId = null;

    let hoverRaf = null;
    let pendingHover = null;

    const commitHover = () => {
      hoverRaf = null;
      if (!pendingHover) return;
      const payload = pendingHover;
      pendingHover = null;
      setHoveredFacility(payload);
      eventBus.emitDeferred(EVENTS.FACILITY_HOVERED, payload.id);
    };

    const handleFacilityMouseMove = throttle((e) => {
      if (!cursorSet) {
        canvas.style.cursor = 'pointer';
        cursorSet = true;
      }

      if (e.features?.length) {
        const newProps = e.features[0].properties;

        // Local string check — faster than getState()
        if (lastHoveredId === newProps.id) return;
        lastHoveredId = newProps.id;

        pendingHover = {
          id: newProps.id,
          type: newProps.type,
          name: newProps.name,
          responseTime: newProps.responseTime,
          coverageRadius: newProps.coverageRadius,
          availableUnits: newProps.availableUnits,
          startX: e.originalEvent.clientX,
          startY: e.originalEvent.clientY,
        };
        if (!hoverRaf) hoverRaf = requestAnimationFrame(commitHover);
      }
    }, 500);

    const handleFacilityMouseLeave = () => {
      if (cursorSet) {
        canvas.style.cursor = '';
        cursorSet = false;
      }
      lastHoveredId = null;
      setHoveredFacility(null);
    };

    // Safely register event handlers
    const attachedLayers = [];
    layerIds.forEach((id) => {
      const currentMap = MapEngine.getMap();
      if (!currentMap || !currentMap.getLayer(id)) return;
      currentMap.on('mousemove', id, handleFacilityMouseMove);
      currentMap.on('mouseleave', id, handleFacilityMouseLeave);
      attachedLayers.push(id);
    });

    return () => {
      if (hoverRaf) {
        cancelAnimationFrame(hoverRaf);
        hoverRaf = null;
      }
      // Only detach from layers we successfully attached to
      attachedLayers.forEach((id) => {
        const currentMap = MapEngine.getMap();
        if (!currentMap || !currentMap.getLayer) return;
        try {
          currentMap.off('mousemove', id, handleFacilityMouseMove);
          currentMap.off('mouseleave', id, handleFacilityMouseLeave);
        } catch (e) {
          // Silently ignore if map is already destroyed
        }
      });
    };
  }, [loading]);
}