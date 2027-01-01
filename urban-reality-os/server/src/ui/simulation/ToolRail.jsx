const TOOLS = [
  { id: 'map', label: 'Map', icon: '◈' },
  { id: 'layers', label: 'Layers', icon: '◫' },
  { id: 'select', label: 'Select', icon: '⌖' },
  { id: 'build', label: 'Build', icon: '+' },
  { id: 'analyze', label: 'Analysis', icon: '◌' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

export default function ToolRail({ active, onSelect }) {
  return (
    <nav className="sim-tool-rail" aria-label="Tools">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`sim-tool-rail__btn ${active === t.id ? 'is-active' : ''}`}
          title={t.label}
          aria-label={t.label}
          aria-pressed={active === t.id}
          onClick={() => onSelect?.(t.id)}
        >
          <span aria-hidden="true">{t.icon}</span>
        </button>
      ))}
    </nav>
  );
}
