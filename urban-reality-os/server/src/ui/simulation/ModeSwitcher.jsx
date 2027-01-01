import { MODE_LABELS, SIM_MODES } from './modeTypes.js';

export default function ModeSwitcher({ mode, onChange }) {
  return (
    <nav className="sim-modes" aria-label="Operating mode">
      {Object.values(SIM_MODES).map((id) => (
        <button
          key={id}
          type="button"
          className={`sim-modes__btn ${mode === id ? 'is-active' : ''}`}
          aria-pressed={mode === id}
          onClick={() => onChange(id)}
        >
          {MODE_LABELS[id]}
        </button>
      ))}
    </nav>
  );
}
