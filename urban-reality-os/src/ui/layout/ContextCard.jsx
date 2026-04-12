import { memo, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cityBrain } from '../../engines/CityBrain';
import { resolveCityProfile } from '../../utils/cityProfile';
import {
  safeNumber,
  parseRiskNumeric01,
  clamp100,
} from '../../utils/urbanIntelligence';

const ContextCard = memo(function ContextCard({
  activeLocation,
  locationData,
  impactData,
  demographics,
  facilityData,
  year,
  layers,
  mapStyle,
  terrainSubLayers,
  simulationState,
  onClose,
}) {
  const parsedPlace = useMemo(() => {
    const raw = String(activeLocation?.placeName || '').trim();
    if (!raw) return { city: null, district: null, state: null };
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
    return {
      city: parts[0] || null,
      district: parts[1] || null,
      state: parts[2] || parts[1] || null,
    };
  }, [activeLocation?.placeName]);

  const headerLocation = useMemo(() => {
    const cityProfile = locationData?.cityProfile || null;
    const cityGeo = locationData?.cityIntel?.location || locationData?.cityIntel?.geo || locationData?.geo || activeLocation?.geo || {};
    const city = cityGeo?.city || cityProfile?.city || parsedPlace.city || 'City';
    const state = cityGeo?.state || cityProfile?.state || parsedPlace.state || 'State unknown';
    const country = cityGeo?.country || activeLocation?.geo?.country || 'India';
    const lat = safeNumber(activeLocation?.lat, 0).toFixed(4);
    const lng = safeNumber(activeLocation?.lng, 0).toFixed(4);
    return {
      title: city,
      meta: `${lat}, ${lng} | ${state}, ${country}`,
    };
  }, [activeLocation?.geo, activeLocation?.lat, activeLocation?.lng, locationData, parsedPlace.city, parsedPlace.state]);

  const resolvedCityProfile = useMemo(() => {
    return locationData?.cityProfile
      || activeLocation?.cityProfile
      || resolveCityProfile({
        city: locationData?.geo?.city || activeLocation?.geo?.city || parsedPlace.city || activeLocation?.placeName,
        state: locationData?.geo?.state || activeLocation?.geo?.state || parsedPlace.state,
        lat: activeLocation?.lat,
        lng: activeLocation?.lng,
      })
      || null;
  }, [activeLocation, locationData, parsedPlace.city, parsedPlace.state]);

  const model = useMemo(() => {
    if (!activeLocation) return null;
    const cityIntel = locationData?.cityIntel;
    const cityPayload = cityIntel && (cityIntel.status === 'success' || cityIntel.data) ? cityIntel : null;
    const cityData = cityPayload?.data || null;
    const realTimeAQI = locationData?.realTimeAQI || activeLocation?.realTimeAQI || {};
    const aqiComponents = realTimeAQI?.components || {};

    const rainfall = safeNumber(
      locationData?.rainfall ?? cityData?.weather?.rainfall_mm ?? activeLocation.rainfall ?? activeLocation.baseRainfall,
      0
    );
    const rainProbability = safeNumber(
      cityData?.weather?.rain_probability ?? locationData?.rainProbability,
      0
    );
    const aqi = safeNumber(
      locationData?.finalAQI ?? cityData?.aqi ?? activeLocation.finalAQI ?? activeLocation.realTimeAQI?.aqi ?? activeLocation.baseAQI,
      75
    );
    const environmentalSignals = locationData?.environmentalSignals || {};
    const tempC = safeNumber(
      activeLocation?.tempC ?? locationData?.tempC ?? cityData?.weather?.temperature,
      28 - Math.min(8, Math.max(-6, (aqi - 75) / 22))
    );
    const pm25 = safeNumber(
      environmentalSignals.pm25 ?? realTimeAQI?.pm25 ?? aqiComponents?.pm2_5,
      Math.max(4, Number((aqi * 0.42).toFixed(2)))
    );
    const pm10 = safeNumber(
      environmentalSignals.pm10 ?? realTimeAQI?.pm10 ?? aqiComponents?.pm10,
      Math.max(pm25, Number((pm25 * 1.6).toFixed(2)))
    );
    const no2 = safeNumber(
      environmentalSignals.no2 ?? realTimeAQI?.no2 ?? aqiComponents?.no2,
      Number((pm25 * 0.42).toFixed(2))
    );
    const o3 = safeNumber(
      environmentalSignals.o3 ?? realTimeAQI?.o3 ?? aqiComponents?.o3,
      Number((Math.max(8, 95 - aqi * 0.3)).toFixed(2))
    );
    const humidity = safeNumber(
      environmentalSignals.humidity ?? cityData?.weather?.humidity,
      Math.max(22, Math.min(92, Math.round(70 + rainProbability * 0.18 - (aqi - 60) * 0.08)))
    );
    const co2 = safeNumber(
      environmentalSignals.co2 ?? cityData?.co2,
      Number((385 + pm25 * 2.1 + no2 * 0.8 + o3 * 0.25).toFixed(2))
    );
    const o2 = safeNumber(
      environmentalSignals.o2 ?? cityData?.o2,
      Number((Math.max(18.2, 21.1 - pm25 * 0.008 - no2 * 0.0015 - o3 * 0.0005)).toFixed(2))
    );
    const greenCover = clamp100(
      Math.max(8, 42 - Math.round((year - 2026) * 0.5) + Math.round((rainfall / 300) * 8))
    );

    const popFromCityProfile = Number(resolvedCityProfile?.population);
    const popFromCity = Number(cityData?.population?.estimate);
    const popFromDemographics = Number(demographics?.population ?? impactData?.population);
    const population = Number.isFinite(popFromCityProfile) && popFromCityProfile > 0
      ? Math.round(popFromCityProfile)
      : (Number.isFinite(popFromCity) && popFromCity > 0
        ? Math.round(popFromCity)
        : (Number.isFinite(popFromDemographics) && popFromDemographics > 0 ? Math.round(popFromDemographics) : 0));
    const growthRate = safeNumber(
      demographics?.growthRate ?? 1.3 + (year - 2026) * 0.02,
      1.3
    ).toFixed(2);
    const tfr = safeNumber(
      demographics?.tfr ?? 1.92 - (year - 2026) * 0.003,
      1.9
    ).toFixed(2);

    const cityHospitalFallback = population > 0 ? Math.max(1, Math.round(population / 75000)) : 0;
    const cityPoliceFallback = population > 0 ? Math.max(1, Math.round(population / 100000)) : 0;
    const cityFireFallback = population > 0 ? Math.max(1, Math.round(population / 125000)) : 0;
    const citySchoolFallback = population > 0 ? Math.max(1, Math.round(population / 45000)) : 0;

    const hospitals = Number.isFinite(Number(cityData?.infrastructure?.hospitals_effective)) && Number(cityData.infrastructure.hospitals_effective) > 0
      ? Number(cityData.infrastructure.hospitals_effective)
      : (facilityData?.hospitals?.length || cityHospitalFallback);
    const police = Number.isFinite(Number(cityData?.infrastructure?.emergency_services)) && Number(cityData.infrastructure.emergency_services) > 0
      ? Number(cityData.infrastructure.emergency_services)
      : (facilityData?.policeStations?.length || cityPoliceFallback);
    const fire = Number.isFinite(Number(cityData?.infrastructure?.emergency_services)) && Number(cityData.infrastructure.emergency_services) > 0
      ? Math.max(1, Math.round(Number(cityData.infrastructure.emergency_services) * 0.7))
      : (facilityData?.fireStations?.length || cityFireFallback);
    const schools = Number.isFinite(Number(cityData?.infrastructure?.schools)) && Number(cityData.infrastructure.schools) > 0
      ? Number(cityData.infrastructure.schools)
      : (
        facilityData?.schools?.length ||
        facilityData?.school?.length ||
        citySchoolFallback
      );

    const risk01 = parseRiskNumeric01(
      impactData?.risk ?? activeLocation?.impact?.risk,
      0.32
    );
    const floodRisk = clamp100(Math.max(1, Math.round(risk01 * 100)));
    const heatRisk = clamp100(
      Math.max(1, Math.round((aqi / 3.2) + (year - 2026) * 1.1))
    );
    const healthRisk = clamp100(
      Math.round(floodRisk * 0.45 + heatRisk * 0.55)
    );

    const economicLoss = safeNumber(
      impactData?.economicLossCr ??
        impactData?.loss ??
        activeLocation?.impact?.economicLossCr,
      population > 0 ? (population / 100000) * (floodRisk / 6.5) : 0
    );
    const affectedPopulation = Math.round(
      safeNumber(
        impactData?.peopleAffected ??
          impactData?.people ??
          activeLocation?.impact?.peopleAffected,
        Math.max(0, population * (healthRisk / 220))
      )
    );
    const livability = clamp100(
      Math.max(1, Math.round(100 - healthRisk * 0.55 - (100 - greenCover) * 0.2))
    );

    return {
      rainfall, rainProbability, aqi, greenCover,
      tempC, humidity, co2, o2, pm25, pm10, no2, o3,
      population, growthRate, tfr,
      hospitals, police, fire, schools,
      economicLoss, affectedPopulation,
      floodRisk, heatRisk, healthRisk,
      livability,
      riskLevel: healthRisk > 66 ? 'High' : healthRisk > 38 ? 'Moderate' : 'Low',
    };
  }, [activeLocation, locationData, impactData, demographics, facilityData, year]);

  const apiRows = useMemo(() => {
    if (!activeLocation || !model) return [];

    const cityData = locationData?.cityIntel?.data || {};
    const cityProfile = locationData?.cityProfile || null;
    const cityGeo = locationData?.cityIntel?.location || locationData?.cityIntel?.geo || activeLocation?.geo || {};
    const cityValue = cityGeo?.city || cityProfile?.city || parsedPlace.city || 'Estimated';
    const districtValue = cityGeo?.district || parsedPlace.district || cityProfile?.city || 'Estimated';
    const stateValue = cityGeo?.state || cityProfile?.state || parsedPlace.state || 'Estimated';

    return [
      ['City', cityValue],
      ['District', districtValue],
      ['State', stateValue],
      ['Lat/Lng', `${safeNumber(activeLocation.lat, 0).toFixed(4)}, ${safeNumber(activeLocation.lng, 0).toFixed(4)}`],
      ['AQI', String(safeNumber(model.aqi, 0))],
      ['Rainfall', `${safeNumber(model.rainfall, 0)} mm`],
      ['Rain probability', `${safeNumber(model.rainProbability, 0)}%`],
      ['Temperature', `${safeNumber(model.tempC, 0).toFixed(1)} C`],
      ['Humidity', `${safeNumber(model.humidity, 0).toFixed(1)}%`],
      ['CO2', `${safeNumber(model.co2, 0).toFixed(2)}`],
      ['O2', `${safeNumber(model.o2, 0).toFixed(2)}`],
      ['PM2.5', `${safeNumber(model.pm25, 0).toFixed(2)}`],
      ['PM10', `${safeNumber(model.pm10, 0).toFixed(2)}`],
      ['NO2', `${safeNumber(model.no2, 0).toFixed(2)}`],
      ['O3', `${safeNumber(model.o3, 0).toFixed(2)}`],
      ['Population estimate', Number.isFinite(Number(cityData?.population?.estimate)) ? Number(cityData.population.estimate).toLocaleString() : (model.population > 0 ? model.population.toLocaleString() : 'Estimated')],
    ];
  }, [activeLocation, locationData, model, parsedPlace]);

  const intelligence = useMemo(() => {
    if (!activeLocation || !model) return null;
    return cityBrain.analyzeUrbanContext({
      gis: {
        layers: layers || {},
        mapStyle: mapStyle || 'default',
        terrainSubLayers: terrainSubLayers || {},
      },
      realtime: {
        aqi: model.aqi,
        rainfallMm: model.rainfall,
        tempC: activeLocation.tempC ?? null,
      },
      simulation: simulationState || {},
      facilities: {
        hospitals: model.hospitals,
        policeStations: model.police,
        fireStations: model.fire,
        schools: model.schools,
      },
      demographics: { ...demographics, population: model.population, growthRate: Number(model.growthRate) },
      impact: {
        risk: parseRiskNumeric01(
          impactData?.risk ?? activeLocation?.impact?.risk,
          0.32
        ),
      },
      population: model.population,
      economicProxy: activeLocation.economicProxy || {},
    });
  }, [activeLocation, model, layers, mapStyle, terrainSubLayers, simulationState, demographics, impactData]);

  const aiRows = useMemo(() => {
    if (!intelligence) return [];
    const f = intelligence.features || {};
    return [
      ['Livability', `${safeNumber(intelligence.scores?.livability, 0)}/100`],
      ['Risk', `${safeNumber(intelligence.scores?.risk, 0)}/100`],
      ['Flood exposure', `${Math.round(safeNumber(f.floodExposure, 0) * 100)}%`],
      ['Heat exposure', `${Math.round(safeNumber(f.heatExposure, 0) * 100)}%`],
      ['Facility gap', `${Math.round(safeNumber(f.facilityGap, 0) * 100)}%`],
      ['Infrastructure strain', `${Math.round(safeNumber(f.infraStrain, 0) * 100)}%`],
      ['Growth pressure', `${Math.round(safeNumber(f.growthPressure, 0) * 100)}%`],
    ];
  }, [intelligence]);

  const projectionRows = useMemo(() => {
    const projections = Array.isArray(locationData?.scenarioProjections) ? locationData.scenarioProjections : [];
    return projections.slice(0, 3).map((p) => [
      String(p.year),
      `Pop ${Number(p.population || 0).toLocaleString()} | Liv ${safeNumber(p.livability, 0)} | Risk ${safeNumber(p.risk, 0)}`,
    ]);
  }, [locationData]);

  const confidence = activeLocation?.dataConfidence || 'medium';
  const confidenceUi =
    confidence === 'high'
      ? { label: 'High (API)', emoji: '🟢' }
      : confidence === 'medium'
        ? { label: 'Medium (mixed)', emoji: '🟡' }
        : { label: 'Estimated (model)', emoji: '🔴' };
  const loadingBrain = Boolean(activeLocation?.isInitialLoading && !locationData?.cityBrain && !intelligence);

  return (
    <AnimatePresence>
      {activeLocation && model && (
        <motion.section
          initial={{ y: 20, opacity: 0, scale: 0.98 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 16, opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
          className="custom-scrollbar"
          style={{
            position: 'fixed', left: 86, bottom: 86, width: 380, maxHeight: '56vh',
            zIndex: 21, pointerEvents: 'auto', overflow: 'auto',
            borderRadius: 16, border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(15,23,42,0.84)', backdropFilter: 'blur(14px)',
            boxShadow: '0 16px 34px rgba(2,6,23,0.3)', padding: 12, color: '#e2e8f0',
          }}
        >
          <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{headerLocation.title}</div>
              <div style={{ color: '#93c5fd', fontSize: 11 }}>{headerLocation.meta}</div>
              <div style={{ color: '#94a3b8', fontSize: 11 }}>Year {year} intelligence snapshot</div>
              <div style={{ marginTop: 6, fontSize: 10, color: '#64748b' }}>
                Data confidence: {confidenceUi.emoji} {confidenceUi.label}
              </div>
            </div>
            <button type="button" onClick={onClose} style={closeBtn}>x</button>
          </header>

          {loadingBrain ? (
            <section style={{ marginBottom: 10, padding: 10, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: 10, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>CityBrain</div>
              <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
                <div style={{ flex: 1, height: 52, borderRadius: 10, background: 'rgba(255,255,255,0.06)' }} />
                <div style={{ flex: 1, height: 52, borderRadius: 10, background: 'rgba(255,255,255,0.06)' }} />
              </div>
              <div style={{ height: 36, borderRadius: 8, background: 'rgba(255,255,255,0.05)' }} />
            </section>
          ) : intelligence ? (
            <motion.section
              initial={{ opacity: 0.85 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25 }}
              style={{ marginBottom: 10, padding: 10, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}
            >
              <div style={{ fontSize: 10, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 }}>CityBrain</div>
              <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
                <ScorePill label="Livability" value={safeNumber(intelligence.scores.livability, 0)} tone="good" />
                <ScorePill label="Risk" value={safeNumber(intelligence.scores.risk, 0)} tone="risk" />
              </div>
              <p style={{ margin: 0, fontSize: 11, color: '#cbd5e1', lineHeight: 1.45 }}>{intelligence.summary}</p>
              <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                {[
                  ['Infrastructure', `${safeNumber(intelligence.scores.infrastructure, 0)}/100`],
                  ['Hospitals', `${safeNumber(intelligence.infrastructure?.hospitals, 0)}`],
                  ['Schools', `${safeNumber(intelligence.infrastructure?.schools, 0)}`],
                  ['Police / Fire', `${safeNumber(intelligence.infrastructure?.policeStations, 0)} / ${safeNumber(intelligence.infrastructure?.fireStations, 0)}`],
                ].map(([label, value]) => (
                  <div key={label} style={{ padding: '6px 8px', borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <div style={{ fontSize: 9, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
                    <div style={{ fontSize: 12, color: '#e2e8f0', fontWeight: 700 }}>{value}</div>
                  </div>
                ))}
              </div>
              <ul style={{ margin: '8px 0 0', paddingLeft: 16, fontSize: 11, color: '#e2e8f0' }}>
                {intelligence.insights.slice(0, 3).map((i) => (
                  <li key={i.id} style={{ marginBottom: 4 }}>{i.text}</li>
                ))}
              </ul>
              <div style={{ marginTop: 8, fontSize: 10, color: '#94a3b8' }}>Recommendations</div>
              <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 11, color: '#a5b4fc' }}>
                {intelligence.recommendations.slice(0, 3).map((r) => (
                  <li key={r.id} style={{ marginBottom: 4 }}>{r.text}</li>
                ))}
              </ul>
            </motion.section>
          ) : null}

          <Group title="Environment" rows={[["Rainfall", `${safeNumber(model.rainfall, 0)} mm`], ['Rain prob.', `${safeNumber(model.rainProbability, 0)}%`], ['AQI', String(safeNumber(model.aqi, 0))], ['Green cover', `${safeNumber(model.greenCover, 0)}%`], ['Temperature', model.tempC == null ? 'N/A' : `${safeNumber(model.tempC, 0).toFixed(1)} C`], ['Humidity', model.humidity == null ? 'N/A' : `${safeNumber(model.humidity, 0).toFixed(1)}%`], ['CO2', model.co2 == null ? 'N/A' : `${safeNumber(model.co2, 0).toFixed(2)}`], ['O2', model.o2 == null ? 'N/A' : `${safeNumber(model.o2, 0).toFixed(2)}`], ['PM2.5', model.pm25 == null ? 'N/A' : `${safeNumber(model.pm25, 0).toFixed(2)}`], ['PM10', model.pm10 == null ? 'N/A' : `${safeNumber(model.pm10, 0).toFixed(2)}`], ['NO2', model.no2 == null ? 'N/A' : `${safeNumber(model.no2, 0).toFixed(2)}`], ['O3', model.o3 == null ? 'N/A' : `${safeNumber(model.o3, 0).toFixed(2)}`]]} />
          <Group title="Infrastructure" rows={[['Hospitals', model.hospitals], ['Police', model.police], ['Fire', model.fire], ['Schools', model.schools]]} />
          <Group title="Demographics" rows={[['Population', model.population > 0 ? model.population.toLocaleString() : 'N/A'], ['Growth', `${model.growthRate}%`], ['TFR', model.tfr]]} />
          <Group title="Economy" rows={[['Economic loss', `Rs ${safeNumber(model.economicLoss, 0).toFixed(1)} Cr`], ['Affected people', Math.round(safeNumber(model.affectedPopulation, 0)).toLocaleString()]]} />
          <Group title="Risk" rows={[['Flood risk', `${safeNumber(model.floodRisk, 0)}%`], ['Heat risk', `${safeNumber(model.heatRisk, 0)}%`], ['Health risk', `${safeNumber(model.healthRisk, 0)}%`]]} />
          <Group title="Overall" rows={[['Livability score', `${safeNumber(model.livability, 0)}/100`], ['Risk level', model.riskLevel]]} />
          <Group title="API Data" rows={apiRows} />
          <Group title="AI Signals" rows={aiRows} />
          {projectionRows.length > 0 && <Group title="AI Projections" rows={projectionRows} />}
          {locationData?.analysis && (
            <section style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8, marginTop: 8 }}>
              <div style={{ fontSize: 11, color: '#93c5fd', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.6 }}>AI Analysis</div>
              <div style={{ fontSize: 12, lineHeight: 1.5, color: '#cbd5e1' }}>{String(locationData.analysis)}</div>
            </section>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
});

function ScorePill({ label, value, tone }) {
  const bg = tone === 'good' ? 'rgba(34,197,94,0.15)' : 'rgba(248,113,113,0.15)';
  const fg = tone === 'good' ? '#86efac' : '#fca5a5';
  return (
    <div style={{ flex: 1, padding: '6px 8px', borderRadius: 10, background: bg, border: '1px solid rgba(255,255,255,0.08)' }}>
      <div style={{ fontSize: 9, color: '#94a3b8', textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: fg }}>{value}</div>
    </div>
  );
}

function Group({ title, rows }) {
  return (
    <section style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8, marginTop: 8 }}>
      <div style={{ fontSize: 11, color: '#93c5fd', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.6 }}>{title}</div>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0' }}>
          <span style={{ color: '#94a3b8' }}>{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </section>
  );
}

const closeBtn = {
  width: 24, height: 24, borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)',
  color: '#cbd5e1', background: 'rgba(255,255,255,0.04)', cursor: 'pointer',
};

export default ContextCard;