import { useEffect } from 'react';
import MapEngine from '../../engines/MapEngine.js';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';

const SOURCE = 'sim-selection-highlight';
const LAYER = 'sim-selection-highlight-layer';
const PREVIEW = 'sim-placement-preview-pt';
const PREVIEW_LAYER = 'sim-placement-preview-layer';

/**
 * MapLibre highlight for selection / placement — does not recreate MapEngine.
 */
export default function SelectionHighlight() {
  const { selectedEntity, selectedEntityId, isPlacing, interaction } = useSimulationInteraction();
  const preview = interaction.placementPreview || interaction.ephemeralPreview;

  // Stabilize preview deps — object identity changes every interaction snapshot
  const previewKey = preview
    ? `${preview.type}|${preview.valid ?? preview.isValid}|${preview.location?.lng}|${preview.location?.lat}`
    : '';

  useEffect(() => {
    const map = MapEngine.getMap();
    if (!map) return undefined;

    const ensure = () => {
      if (!map.getSource(SOURCE)) {
        map.addSource(SOURCE, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }
      if (!map.getLayer(LAYER)) {
        map.addLayer({
          id: LAYER,
          type: 'circle',
          source: SOURCE,
          paint: {
            'circle-radius': 14,
            'circle-color': 'rgba(56, 189, 248, 0.15)',
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#38bdf8',
          },
        });
      }
      if (!map.getSource(PREVIEW)) {
        map.addSource(PREVIEW, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
      }
      if (!map.getLayer(PREVIEW_LAYER)) {
        map.addLayer({
          id: PREVIEW_LAYER,
          type: 'circle',
          source: PREVIEW,
          paint: {
            'circle-radius': 10,
            'circle-color': 'rgba(52, 211, 153, 0.2)',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#34d399',
          },
        });
      }
    };

    try {
      ensure();
    } catch {
      return undefined;
    }

    const loc = selectedEntity?.location || selectedEntity?.position;
    const selFeatures = selectedEntityId && loc && Number.isFinite(Number(loc.lng))
      ? [{
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(loc.lng), Number(loc.lat)] },
          properties: { id: selectedEntityId },
        }]
      : [];

    const ploc = preview?.location || preview?.position;
    const valid = Boolean(preview?.valid ?? preview?.isValid);
    const prevFeatures = isPlacing && ploc && Number.isFinite(Number(ploc.lng))
      ? [{
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(ploc.lng), Number(ploc.lat)] },
          properties: {},
        }]
      : [];

    try {
      map.getSource(SOURCE)?.setData({ type: 'FeatureCollection', features: selFeatures });
      map.getSource(PREVIEW)?.setData({ type: 'FeatureCollection', features: prevFeatures });
      if (map.getLayer(PREVIEW_LAYER)) {
        map.setPaintProperty(
          PREVIEW_LAYER,
          'circle-stroke-color',
          valid ? '#34d399' : '#f87171',
        );
        map.setPaintProperty(
          PREVIEW_LAYER,
          'circle-color',
          valid ? 'rgba(52, 211, 153, 0.2)' : 'rgba(248, 113, 113, 0.2)',
        );
      }
    } catch {
      /* style may be switching */
    }

    return undefined;
  }, [selectedEntityId, selectedEntity, isPlacing, previewKey, preview]);


  return null;
}
