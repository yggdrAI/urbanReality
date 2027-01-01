import { Fragment, memo, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cityBrain } from '../../engines/CityBrain';
import { resolveCityProfile } from '../../utils/cityProfile';
import { parseRiskNumeric01 } from '../../utils/urbanIntelligence';
import { categoryColorFromAqi, categoryNameFromAqi } from '../../adapters/aqiForecastAdapter';
import { Icon, Tabs, Stat, Pill, Section, Tool } from '../workspace/Controls';
import { AqiScale } from '../workspace/Charts';
import { streetViewUrl } from '../../engines/PlannerPlugins';

/*
 * Explore · place card. Shown when a location is picked on the clean map.
 * Values are shown only when a data source supplied them; anything derived
 * by a model or rule of thumb is labelled as an estimate, and nothing is
 * back-filled with made-up numbers.
 */
const num = (...values) => {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};
const fmt = (v, digits = 0, unit = '') => (v == null ? '—' : `${Number(v).toFixed(digits)}${unit}`);
const Est = ({ on }) => (on ? <span className="ur-est">est.</span> : null);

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
  const [tab, setTab] = useState('overview');

  const parsedPlace = useMemo(() => {
    const raw = String(activeLocation?.placeName || '').trim();
    if (!raw) return { city: null, district: null, state: null };
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
    return { city: parts[0] || null, district: parts[1] || null, state: parts[2] || parts[1] || null };
  }, [activeLocation?.placeName]);

  const place = useMemo(() => {
    if (!activeLocation) return null;
    const cityProfile = locationData?.cityProfile || null;
    const geo = locationData?.cityIntel?.location || locationData?.cityIntel?.geo || locationData?.geo || activeLocation?.geo || {};
    const title = geo?.city || cityProfile?.city || parsedPlace.city || activeLocation?.placeName || 'Selected location';
    const region = [geo?.district || parsedPlace.district, geo?.state || cityProfile?.state || parsedPlace.state, geo?.country || activeLocation?.geo?.country]
      .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    return { title, region, lat: num(activeLocation.lat), lng: num(activeLocation.lng) };
  }, [activeLocation, locationData, parsedPlace]);

  const profile = useMemo(() => locationData?.cityProfile
    || activeLocation?.cityProfile
    || resolveCityProfile({
      city: locationData?.geo?.city || activeLocation?.geo?.city || parsedPlace.city || activeLocation?.placeName,
      state: locationData?.geo?.state || activeLocation?.geo?.state || parsedPlace.state,
      lat: activeLocation?.lat,
      lng: activeLocation?.lng,
    })
    || null, [activeLocation, locationData, parsedPlace]);

  const model = useMemo(() => {
    if (!activeLocation) return null;
    const cityIntel = locationData?.cityIntel;
    const cityData = (cityIntel && (cityIntel.status === 'success' || cityIntel.data)) ? (cityIntel.data || {}) : {};
    const rt = locationData?.realTimeAQI || activeLocation?.realTimeAQI || {};
    const comp = rt?.components || {};
    const env = locationData?.environmentalSignals || {};

    const aqi = num(locationData?.finalAQI, cityData?.aqi, activeLocation.finalAQI, rt?.aqi, activeLocation.baseAQI);
    const population = num(profile?.population, cityData?.population?.estimate, demographics?.population, impactData?.population);

    const facility = (real, list, perCapita) => {
      const r = num(real);
      if (r != null && r > 0) return { value: r, estimated: false };
      if (list?.length) return { value: list.length, estimated: false };
      if (population) return { value: Math.max(1, Math.round(population / perCapita)), estimated: true };
      return { value: null, estimated: false };
    };

    const aqiEstimated = Boolean(locationData?.aqiEstimated);
    return {
      aqi,
      aqiEstimated,
      pollutants: aqiEstimated ? {} : {
        pm25: num(env.pm25, rt?.pm25, comp?.pm2_5),
        pm10: num(env.pm10, rt?.pm10, comp?.pm10),
        no2: num(env.no2, rt?.no2, comp?.no2),
        so2: num(env.so2, rt?.so2, comp?.so2),
        o3: num(env.o3, rt?.o3, comp?.o3),
        co: num(env.co, rt?.co, comp?.co != null ? comp.co / 1000 : null),
      },
      aqiSource: rt?.source || locationData?.aqiSource || (cityData?.aqi != null ? 'City intelligence API' : null),
      tempC: num(activeLocation?.tempC, locationData?.tempC, cityData?.weather?.temperature),
      humidity: num(env.humidity, cityData?.weather?.humidity),
      rainfall: num(locationData?.rainfall, cityData?.weather?.rainfall_mm, activeLocation.rainfall),
      rainProbability: num(cityData?.weather?.rain_probability, locationData?.rainProbability),
      co2: num(env.co2, cityData?.co2),
      population,
      growthRate: num(demographics?.growthRate),
      hospitals: facility(cityData?.infrastructure?.hospitals_effective, facilityData?.hospitals, 75000),
      police: facility(cityData?.infrastructure?.emergency_services, facilityData?.policeStations, 100000),
      fire: facility(null, facilityData?.fireStations, 125000),
      schools: facility(cityData?.infrastructure?.schools, facilityData?.schools || facilityData?.school, 45000),
      floodRisk: impactData?.risk != null || activeLocation?.impact?.risk != null
        ? Math.round(parseRiskNumeric01(impactData?.risk ?? activeLocation?.impact?.risk, 0) * 100)
        : null,
      economicLoss: num(impactData?.economicLossCr, impactData?.loss, activeLocation?.impact?.economicLossCr),
      affected: num(impactData?.peopleAffected, impactData?.people, activeLocation?.impact?.peopleAffected),
    };
  }, [activeLocation, locationData, impactData, demographics, facilityData, profile]);

  const intelligence = useMemo(() => {
    if (!activeLocation || !model) return null;
    try {
      return cityBrain.analyzeUrbanContext({
        gis: { layers: layers || {}, mapStyle: mapStyle || 'default', terrainSubLayers: terrainSubLayers || {} },
        realtime: { aqi: model.aqi, rainfallMm: model.rainfall, tempC: model.tempC },
        simulation: simulationState || {},
        facilities: {
          hospitals: model.hospitals.value, policeStations: model.police.value,
          fireStations: model.fire.value, schools: model.schools.value,
        },
        demographics: { ...demographics, population: model.population, growthRate: model.growthRate },
        impact: { risk: model.floodRisk == null ? undefined : model.floodRisk / 100 },
        population: model.population,
        economicProxy: activeLocation.economicProxy || {},
      });
    } catch {
      return null;
    }
  }, [activeLocation, model, layers, mapStyle, terrainSubLayers, simulationState, demographics]);

  const projections = Array.isArray(locationData?.scenarioProjections) ? locationData.scenarioProjections.slice(0, 3) : [];
  const confidence = activeLocation?.dataConfidence || 'medium';
  const confidenceLabel = confidence === 'high' ? 'Live API data' : confidence === 'medium' ? 'Mixed sources' : 'Model estimates';
  const confidenceTone = confidence === 'high' ? 'var(--ur-good)' : confidence === 'medium' ? 'var(--ur-warn)' : 'var(--ur-poor)';
  const loadingBrain = Boolean(activeLocation?.isInitialLoading && !locationData?.cityBrain && !intelligence);
  const aqiColor = categoryColorFromAqi(model?.aqi);

  return (
    <AnimatePresence>
      {activeLocation && model && place && (
        <motion.section
          key="place"
          initial={{ x: -12, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: -10, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          className="ur-place os-surface"
          aria-label={`Location: ${place.title}`}
        >
          <header>
            <span className="ur-place__pin"><Icon name="places" /></span>
            <div>
              <h2>{place.title}</h2>
              <small>{place.region || 'Region unknown'}{place.lat != null ? ` · ${place.lat.toFixed(4)}°, ${place.lng.toFixed(4)}°` : ''}</small>
            </div>
            <Tool icon="close" label="Close location" quiet onClick={onClose} />
          </header>
          <div className="ur-place__body">
            <Tabs label="Location detail" value={tab} select={setTab} items={{ overview: 'Overview', city: 'City', details: 'Details' }} />

            {tab === 'overview' && <>
              <div className="ur-place__aq">
                <div className="ur-hero__label">
                  <span>Air quality</span>
                  <span className="ur-fresh"><i style={{ background: confidenceTone }} />{confidenceLabel}</span>
                </div>
                <div className="ur-hero">
                  <strong style={{ color: model.aqi == null ? 'var(--ur-text-3)' : aqiColor }}>{fmt(model.aqi)}</strong>
                  <div className="ur-hero__meta">
                    <small>AQI</small>
                    {model.aqi != null && <Pill tone={aqiColor}>{categoryNameFromAqi(model.aqi)}</Pill>}
                    {model.aqi != null && model.aqiEstimated && <Pill>Estimated</Pill>}
                  </div>
                </div>
                <AqiScale value={model.aqi} />
                {Object.values(model.pollutants).some((v) => v != null) ? (
                  <div className="ur-stats" style={{ '--cols': 2 }}>
                    {Object.entries({ pm25: 'PM₂.₅', pm10: 'PM₁₀', no2: 'NO₂', so2: 'SO₂', o3: 'O₃', co: 'CO' })
                      .filter(([k]) => model.pollutants[k] != null)
                      .map(([k, label]) => <Stat key={k} label={label} value={fmt(model.pollutants[k], k === 'co' ? 1 : 0)} unit={k === 'co' ? 'mg/m³' : 'µg/m³'} />)}
                  </div>
                ) : <small className="ur-note">{model.aqiEstimated
                  ? 'No AQI provider answered for this point, so this value is a placeholder estimate, not a reading.'
                  : 'No pollutant breakdown from the data source for this point.'}</small>}
                {model.aqiSource && <small className="ur-note" style={{ marginTop: 8 }}>Source · {model.aqiSource}</small>}
              </div>

              {(model.tempC != null || model.humidity != null || model.rainfall != null) && (
                <Section title="Weather">
                  <div className="ur-stats" style={{ '--cols': 3 }}>
                    <Stat label="Temperature" value={fmt(model.tempC, 1)} unit={model.tempC != null ? '°C' : null} />
                    <Stat label="Humidity" value={fmt(model.humidity)} unit={model.humidity != null ? '%' : null} />
                    <Stat label="Rainfall" value={fmt(model.rainfall, 1)} unit={model.rainfall != null ? 'mm' : null} hint={model.rainProbability != null ? `${Math.round(model.rainProbability)}% chance` : null} />
                  </div>
                </Section>
              )}

              {loadingBrain ? (
                <div className="ur-skeleton" style={{ position: 'static', width: 'auto', marginTop: 14 }}><i style={{ width: '40%' }} /><div><b /><b /></div></div>
              ) : intelligence ? (
                <Section title="CityBrain" aside={<small>model output · {year}</small>}>
                  <div className="ur-place__scores">
                    <Stat label="Livability" value={Math.round(intelligence.scores?.livability ?? 0)} unit="/100" tone="var(--ur-good)" />
                    <Stat label="Risk" value={Math.round(intelligence.scores?.risk ?? 0)} unit="/100" tone="var(--ur-bad)" />
                  </div>
                  {intelligence.summary && <p>{intelligence.summary}</p>}
                  {intelligence.insights?.length > 0 && <ul className="ur-place__insights">{intelligence.insights.slice(0, 3).map((i) => <li key={i.id}>{i.text}</li>)}</ul>}
                </Section>
              ) : null}
            </>}

            {tab === 'city' && <>
              <Section title="Infrastructure" aside={<small>{[model.hospitals, model.police, model.fire, model.schools].some((f) => f.estimated) ? 'est. = per-capita estimate' : ''}</small>}>
                <div className="ur-stats" style={{ '--cols': 2 }}>
                  <Stat label={<>Hospitals<Est on={model.hospitals.estimated} /></>} value={fmt(model.hospitals.value)} />
                  <Stat label={<>Police<Est on={model.police.estimated} /></>} value={fmt(model.police.value)} />
                  <Stat label={<>Fire stations<Est on={model.fire.estimated} /></>} value={fmt(model.fire.value)} />
                  <Stat label={<>Schools<Est on={model.schools.estimated} /></>} value={fmt(model.schools.value)} />
                </div>
              </Section>
              <Section title="Demographics">
                <dl className="ur-kv">
                  <dt>Population</dt><dd>{model.population ? Math.round(model.population).toLocaleString('en-IN') : '—'}</dd>
                  <dt>Growth</dt><dd>{model.growthRate == null ? '—' : `${model.growthRate.toFixed(2)}%`}</dd>
                </dl>
              </Section>
              {(model.floodRisk != null || model.economicLoss != null || model.affected != null) && (
                <Section title="Impact" aside={<small>scenario model</small>}>
                  <dl className="ur-kv">
                    {model.floodRisk != null && <><dt>Flood risk</dt><dd>{model.floodRisk}%</dd></>}
                    {model.economicLoss != null && <><dt>Economic loss</dt><dd>₹{model.economicLoss.toFixed(1)} Cr</dd></>}
                    {model.affected != null && <><dt>People affected</dt><dd>{Math.round(model.affected).toLocaleString('en-IN')}</dd></>}
                  </dl>
                </Section>
              )}
              {intelligence?.recommendations?.length > 0 && (
                <Section title="Recommendations" aside={<small>CityBrain</small>}>
                  <ul className="ur-place__insights">{intelligence.recommendations.slice(0, 3).map((r) => <li key={r.id}>{r.text}</li>)}</ul>
                </Section>
              )}
            </>}

            {tab === 'details' && <>
              <Section title="Location">
                <dl className="ur-kv">
                  <dt>Place</dt><dd>{activeLocation.placeName || place.title}</dd>
                  <dt>Coordinates</dt><dd>{place.lat != null ? `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}` : '—'}</dd>
                  {place.lat != null && <><dt>Street level</dt><dd><a className="ur-link" href={streetViewUrl(place.lat, place.lng)} target="_blank" rel="noopener noreferrer">Open Street View ↗</a></dd></>}
                  <dt>Data confidence</dt><dd>{confidenceLabel}</dd>
                  {model.co2 != null && <><dt>CO₂</dt><dd>{model.co2.toFixed(1)}</dd></>}
                </dl>
              </Section>
              {intelligence?.features && (
                <Section title="AI signals" aside={<small>model output</small>}>
                  {[['Flood exposure', 'floodExposure'], ['Heat exposure', 'heatExposure'], ['Facility gap', 'facilityGap'], ['Infrastructure strain', 'infraStrain'], ['Growth pressure', 'growthPressure']]
                    .filter(([, k]) => Number.isFinite(Number(intelligence.features[k])))
                    .map(([label, k]) => (
                      <div key={k} className="ur-hbar"><span>{label}</span><i><b style={{ width: `${Math.round(Number(intelligence.features[k]) * 100)}%` }} /></i><span>{Math.round(Number(intelligence.features[k]) * 100)}%</span></div>
                    ))}
                </Section>
              )}
              {projections.length > 0 && (
                <Section title="Projections" aside={<small>scenario model</small>}>
                  <dl className="ur-kv">{projections.map((p) => <Fragment key={p.year}><dt>{p.year}</dt><dd>Pop {Number(p.population || 0).toLocaleString('en-IN')} · Liv {Math.round(Number(p.livability) || 0)} · Risk {Math.round(Number(p.risk) || 0)}</dd></Fragment>)}</dl>
                </Section>
              )}
              {locationData?.analysis && (
                <Section title="AI analysis"><p>{String(locationData.analysis)}</p></Section>
              )}
            </>}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
});

export default ContextCard;
