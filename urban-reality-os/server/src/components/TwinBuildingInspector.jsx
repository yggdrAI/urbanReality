import { memo, useEffect } from 'react';
import MapEngine from '../engines/MapEngine';
import useMapStore from '../store/useMapStore';
import {
  aqiAtHorizon,
  categoryAtHorizon,
  categoryColorFromAqi,
  categoryNameFromAqi,
  nearestAqiStation,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';
import { flyToLngLat } from '../engines/DigitalTwinEngine';
import { Icon, Tool, Section, Pill } from '../ui/workspace/Controls';
import { AqiScale } from '../ui/workspace/Charts';

/**
 * Click buildings / map → environmental twin selection from nearest REAL station.
 * Labels REAL vs MODELLED clearly. Does not invent AQI.
 */
const TwinBuildingInspector = memo(function TwinBuildingInspector() {
  const twinSelection = useMapStore((s) => s.twinSelection);
  const clearTwinSelection = useMapStore((s) => s.clearTwinSelection);
  const setTwinSelection = useMapStore((s) => s.setTwinSelection);
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const aqiMode = useMapStore((s) => s.aqiMode);
  const surface = useMapStore((s) => s.aqiMapSurface);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const mapReady = useMapStore((s) => s.mapReady);

  useEffect(() => {
    if (!mapReady) return undefined;
    const map = MapEngine.getMap?.();
    if (!map) return undefined;

    const onClick = (e) => {
      const lngLat = e.lngLat;
      if (!lngLat) return;

      let building = null;
      try {
        const feats = map.queryRenderedFeatures(e.point, {
          layers: ['3d-buildings'].filter((id) => map.getLayer(id)),
        });
        building = feats?.[0] || null;
      } catch (_) { /* ignore */ }

      const stations = (surface?.stations || []).map((s) => ({
        id: s.station_id || s.id,
        name: s.name,
        latitude: s.latitude,
        longitude: s.longitude,
        current_aqi: s.current_aqi,
        aqi_category: s.aqi_category,
        forecasts: s.forecasts,
      }));

      const nearest = nearestAqiStation(lngLat.lat, lngLat.lng, stations, 35);
      if (!nearest && !building) {
        clearTwinSelection?.();
        return;
      }

      const aqi = nearest
        ? aqiAtHorizon(
          surface?.stations?.find((s) => String(s.station_id) === String(nearest.id)) || nearest,
          mapHorizon,
        )
        : null;
      const category = nearest
        ? categoryAtHorizon(
          surface?.stations?.find((s) => String(s.station_id) === String(nearest.id)) || nearest,
          mapHorizon,
        ) || categoryNameFromAqi(aqi)
        : null;

      const height = building
        ? safeAqiNumber(building.properties?.render_height)
          ?? safeAqiNumber(building.properties?.height)
        : null;

      setTwinSelection?.({
        lng: lngLat.lng,
        lat: lngLat.lat,
        buildingHeightM: height,
        buildingType: building?.properties?.type || building?.properties?.class || null,
        stationId: nearest?.id || null,
        stationName: nearest?.name || null,
        distanceKm: nearest?.distanceKm ?? null,
        aqi,
        category,
        horizon: mapHorizon,
        provenance: {
          aqi: mapHorizon === 'current' ? 'REAL (station observation / surface)' : 'MODELLED (LightGBM forecast)',
          building: building ? 'REAL (OSM vector attributes)' : 'AREA PICK',
          shading: 'VISUAL EFFECT',
        },
      });
    };

    map.on('click', onClick);
    return () => {
      try { map.off('click', onClick); } catch (_) { /* ignore */ }
    };
  }, [
    mapReady, surface, mapHorizon, setTwinSelection, clearTwinSelection,
  ]);

  if (!twinSelection) return null;
  const color = categoryColorFromAqi(twinSelection.aqi) || 'var(--ur-text-3)';
  const isForecast = twinSelection.horizon !== 'current';
  const title = twinSelection.buildingType || twinSelection.buildingHeightM != null ? 'Building' : 'Selected area';
  const kind = (text) => (/^REAL/i.test(text || '') ? 'real' : /^MODEL/i.test(text || '') ? 'model' : 'visual');
  const kindLabel = { real: 'Real', model: 'Modelled', visual: 'Visual' };
  return (
    <aside className="dt-inspect ur-inspector os-surface" role="dialog" aria-label="Location environmental context">
      <header>
        <span className="ur-inspector__icon"><Icon name={twinSelection.buildingType || twinSelection.buildingHeightM != null ? 'building' : 'places'} size={20} /></span>
        <div>
          <h2>{title}{twinSelection.buildingType ? ` · ${String(twinSelection.buildingType)}` : ''}</h2>
          <small>{Number(twinSelection.lat).toFixed(5)}°, {Number(twinSelection.lng).toFixed(5)}° · Digital twin</small>
        </div>
        <Tool icon="close" label="Close inspector" quiet onClick={() => clearTwinSelection?.()} />
      </header>
      <div className="ur-inspector__body">
        <Section title="Properties">
          <dl className="ur-kv">
            <dt>Type</dt><dd>{twinSelection.buildingType ? String(twinSelection.buildingType) : 'Area pick'}</dd>
            <dt>Height</dt><dd>{twinSelection.buildingHeightM != null ? `${twinSelection.buildingHeightM.toFixed(1)} m` : '—'}</dd>
            <dt>Nearest station</dt><dd>{twinSelection.stationName || '—'}</dd>
            <dt>Distance</dt><dd>{twinSelection.distanceKm != null ? `${twinSelection.distanceKm.toFixed(1)} km` : '—'}</dd>
          </dl>
        </Section>
        <Section title="Air quality" aside={<small>{isForecast ? `forecast +${twinSelection.horizon}h` : 'latest reading'}</small>}>
          <div className="ur-hero">
            <strong style={{ color, fontSize: 40 }}>{twinSelection.aqi == null ? '—' : Math.round(twinSelection.aqi)}</strong>
            <div className="ur-hero__meta">
              {twinSelection.category && <Pill tone={color}>{twinSelection.category}</Pill>}
              <small>from {twinSelection.stationName || 'no station within 35 km'}</small>
            </div>
          </div>
          <AqiScale value={twinSelection.aqi} />
        </Section>
        <Section title="Data provenance">
          <div className="ur-prov">
            {[['AQI', twinSelection.provenance?.aqi], ['Building', twinSelection.provenance?.building], ['Shading', twinSelection.provenance?.shading]].map(([k, v]) => (
              <div key={k}><Icon name={k === 'AQI' ? 'air' : k === 'Building' ? 'building' : 'sun'} size={15} />{k}<b data-kind={kind(v)} title={v}>{kindLabel[kind(v)]}</b></div>
            ))}
          </div>
        </Section>
        <div className="ur-actions" style={{ justifyContent: 'stretch' }}>
          {twinSelection.stationId && (
            <button type="button" className="ur-btn ur-btn--primary" style={{ flex: 1 }}
              onClick={() => {
                if (!aqiMode) setAqiMode?.(true);
                setStationId?.(String(twinSelection.stationId));
                useMapStore.getState().setWorkspace?.('station');
                clearTwinSelection?.();
              }}>
              Open station forecast
            </button>
          )}
          <button type="button" className="ur-btn" style={{ flex: 1 }} onClick={() => flyToLngLat(twinSelection.lng, twinSelection.lat, { zoom: 16, pitch: 62 })}>
            Fly here
          </button>
        </div>
      </div>
    </aside>
  );
});
export default TwinBuildingInspector;
