import useMapStore from '../../store/useMapStore.js';
import FloatingPanel from './FloatingPanel.jsx';

const LAYERS = [
  { key: 'aqi', label: 'AQI' },
  { key: 'traffic', label: 'Traffic' },
  { key: 'flood', label: 'Flood' },
  { key: 'heat', label: 'Heat' },
  { key: 'drainage', label: 'Drainage' },
  { key: 'greenCover', label: 'Green cover' },
];

/**
 * Uses existing map layer store — does not recreate layer architecture.
 */
export default function LayerControl({ visible, onClose }) {
  const layers = useMapStore((s) => s.layers || {});
  const toggleLayer = useMapStore((s) => s.toggleLayer);
  const setLayers = useMapStore((s) => s.setLayers);

  if (!visible) return null;

  const set = (key) => {
    if (typeof toggleLayer === 'function') {
      toggleLayer(key);
      return;
    }
    setLayers?.({ ...layers, [key]: !layers[key] });
  };

  return (
    <div className="sim-layer-control">
      <FloatingPanel title="Analysis" subtitle="Map layers" size="sm" onClose={onClose}>
        <ul className="sim-layer-list">
          {LAYERS.map((l) => {
            const on = Boolean(layers[l.key]);
            return (
              <li key={l.key}>
                <button
                  type="button"
                  className={`sim-layer-list__btn ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => set(l.key)}
                >
                  <span className="sim-layer-list__dot" aria-hidden="true" />
                  {l.label}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="sim-hint">Toggles existing MapLibre layers. Does not rebuild the map.</p>
      </FloatingPanel>
    </div>
  );
}
