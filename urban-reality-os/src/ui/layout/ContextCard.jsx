import { memo, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cityBrain } from '../../engines/CityBrain';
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
  const model = useMemo(() => {
    if (!activeLocation) return null;
    const cityIntel = locationData?.cityIntel;
    const cityPayload = cityIntel && (cityIntel.status === 'success' || cityIntel.data) ? cityIntel : null;
    const cityData = cityPayload?.data || null;

    const rainfall = safeNumber(
      cityData?.weather?.rainfall_mm ?? activeLocation.rainfall ?? activeLocation.baseRainfall,
      0
    );
    const aqi = safeNumber(
      cityData?.aqi ?? activeLocation.finalAQI ?? activeLocation.realTimeAQI?.aqi ?? activeLocation.baseAQI,
      75
    );
    const greenCover = clamp100(
      Math.max(8, 42 - Math.round((year - 2026) * 0.5) + Math.round((rainfall / 300) * 8))
    );

    const popFromCity = Number(cityData?.population?.estimate);
    const popFromDemographics = Number(demographics?.population ?? impactData?.population);
    const population = Number.isFinite(popFromCity) && popFromCity > 0
      ? Math.round(popFromCity)
      : (Number.isFinite(popFromDemographics) && popFromDemographics > 0 ? Math.round(popFromDemographics) : 0);
    const growthRate = safeNumber(
      demographics?.growthRate ?? 1.3 + (year - 2026) * 0.02,
      1.3
    ).toFixed(2);
    const tfr = safeNumber(
      demographics?.tfr ?? 1.92 - (year - 2026) * 0.003,
      1.9
    ).toFixed(2);

    const hospitals = Number.isFinite(Number(cityData?.infrastructure?.hospitals_effective))
      ? Number(cityData.infrastructure.hospitals_effective)
      : (facilityData?.hospitals?.length || 0);
    const police = Number.isFinite(Number(cityData?.infrastructure?.emergency_services))
      ? Number(cityData.infrastructure.emergency_services)
      : (facilityData?.policeStations?.length || 0);
    const fire = facilityData?.fireStations?.length || 0;
    const schools = Number.isFinite(Number(cityData?.infrastructure?.schools))
      ? Number(cityData.infrastructure.schools)
      : (
        facilityData?.schools?.length ||
        facilityData?.school?.length ||
        Math.round((hospitals + police + fire) * 0.9)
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
      rainfall, aqi, greenCover,
      population, growthRate, tfr,
      hospitals, police, fire, schools,
      economicLoss, affectedPopulation,
      floodRisk, heatRisk, healthRisk,
      livability,
      riskLevel: healthRisk > 66 ? 'High' : healthRisk > 38 ? 'Moderate' : 'Low',
    };
  }, [activeLocation, locationData, impactData, demographics, facilityData, year]);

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

  const confidence = activeLocation?.dataConfidence || 'medium';
  const confidenceUi =
    confidence === 'high'
      ? { label: 'High (API)', emoji: '🟢' }
      : confidence === 'medium'
        ? { label: 'Medium (mixed)', emoji: '🟡' }
        : { label: 'Estimated (model)', emoji: '🔴' };
  const loadingBrain = Boolean(activeLocation?.isInitialLoading);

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
              <div style={{ fontWeight: 700, fontSize: 14 }}>{activeLocation.placeName || 'Selected Location'}</div>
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

          <Group title="Environment" rows={[['Rainfall', `${safeNumber(model.rainfall, 0)} mm`], ['AQI', String(safeNumber(model.aqi, 0))], ['Green cover', `${safeNumber(model.greenCover, 0)}%`]]} />
          <Group title="Infrastructure" rows={[['Hospitals', model.hospitals], ['Police', model.police], ['Fire', model.fire], ['Schools', model.schools]]} />
          <Group title="Demographics" rows={[['Population', model.population > 0 ? model.population.toLocaleString() : 'N/A'], ['Growth', `${model.growthRate}%`], ['TFR', model.tfr]]} />
          <Group title="Economy" rows={[['Economic loss', `Rs ${safeNumber(model.economicLoss, 0).toFixed(1)} Cr`], ['Affected people', Math.round(safeNumber(model.affectedPopulation, 0)).toLocaleString()]]} />
          <Group title="Risk" rows={[['Flood risk', `${safeNumber(model.floodRisk, 0)}%`], ['Heat risk', `${safeNumber(model.heatRisk, 0)}%`], ['Health risk', `${safeNumber(model.healthRisk, 0)}%`]]} />
          <Group title="Overall" rows={[['Livability score', `${safeNumber(model.livability, 0)}/100`], ['Risk level', model.riskLevel]]} />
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