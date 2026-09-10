import { useEffect } from 'react';
import useMapStore from '../store/useMapStore';
import GeospatialBootstrap from '../engines/GeospatialBootstrap';
import DeckGLEngine from '../engines/analytics/DeckGLEngine';

export default function useGeospatialStack() {
  const mapReady = useMapStore((s) => s.mapReady);
  const contoursEnabled = useMapStore((s) => s.geo.contoursEnabled);
  const analyticsLayers = useMapStore((s) => s.geo.analyticsLayers);

  useEffect(() => {
    if (!mapReady || !GeospatialBootstrap.isAnalyticsReady()) return;
    DeckGLEngine.setLayerVisibility(analyticsLayers);
  }, [mapReady, analyticsLayers]);

  useEffect(() => {
    if (!mapReady || !GeospatialBootstrap.isContoursReady()) return;
    GeospatialBootstrap.ensureContours(undefined, contoursEnabled);
  }, [mapReady, contoursEnabled]);
}
