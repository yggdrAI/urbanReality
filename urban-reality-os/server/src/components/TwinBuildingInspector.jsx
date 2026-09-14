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

  const color = categoryColorFromAqi(twinSelection.aqi) || '#94a3b8';

  return (
    <div className="dt-inspect aqi-glass" role="dialog" aria-label="Location environmental context">
      <div className="dt-inspect__head">
        <div>
          <div className="dt-inspect__kicker">Digital twin · location</div>
          <div className="dt-inspect__title">
            {twinSelection.stationName || 'Selected area'}
          </div>
        </div>
        <button type="button" className="dt-inspect__close" onClick={() => clearTwinSelection?.()}>
          Close
        </button>
      </div>

      <div className="dt-inspect__aqi" style={{ color }}>
        <span className="dt-inspect__aqi-val">
          {twinSelection.aqi == null ? '—' : Math.round(twinSelection.aqi)}
        </span>
        <span className="dt-inspect__aqi-meta">
          {twinSelection.category || '—'}
          <br />
          {twinSelection.horizon === 'current' ? 'NOW' : `+${twinSelection.horizon}H`}
        </span>
      </div>

      <div className="dt-inspect__grid">
        {twinSelection.distanceKm != null && (
          <div>
            <span>Nearest station</span>
            <strong>{twinSelection.distanceKm.toFixed(1)} km</strong>
          </div>
        )}
        {twinSelection.buildingHeightM != null && (
          <div>
            <span>Building height</span>
            <strong>{Math.round(twinSelection.buildingHeightM)} m</strong>
          </div>
        )}
        {twinSelection.buildingType && (
          <div>
            <span>OSM class</span>
            <strong>{String(twinSelection.buildingType)}</strong>
          </div>
        )}
      </div>

      <div className="dt-inspect__prov">
        <div>AQI: {twinSelection.provenance?.aqi}</div>
        <div>Building: {twinSelection.provenance?.building}</div>
        <div>Shading: {twinSelection.provenance?.shading}</div>
      </div>

      <div className="dt-inspect__actions">
        {twinSelection.stationId && (
          <button
            type="button"
            onClick={() => {
              if (!aqiMode) setAqiMode?.(true);
              setStationId?.(String(twinSelection.stationId));
            }}
          >
            Open station forecast
          </button>
        )}
        <button
          type="button"
          onClick={() => flyToLngLat(twinSelection.lng, twinSelection.lat, { zoom: 16, pitch: 62 })}
        >
          Fly here
        </button>
      </div>
    </div>
  );
});

export default TwinBuildingInspector;
