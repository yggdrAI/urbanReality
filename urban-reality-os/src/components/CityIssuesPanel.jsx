import { memo, useMemo } from 'react';
import useMapStore from '../store/useMapStore';

const ISSUE_DEFINITIONS = [
  { id: 'air', title: 'Air quality', layer: 'aqi', severity: 'Critical', color: '#fb7185', metric: 'AQI 180', solution: 'Prioritize low-emission zones, electrified transit corridors, and roadside sensor coverage.' },
  { id: 'traffic', title: 'Traffic congestion', layer: 'traffic', severity: 'High', color: '#f59e0b', metric: '90% peak load', solution: 'Use adaptive signal timing, bus-priority lanes, and demand-aware route diversion.' },
  { id: 'flood', title: 'Urban flood risk', layer: 'flood', severity: 'High', color: '#38bdf8', metric: '1 high-risk zone', solution: 'Target drainage upgrades, permeable streets, and retention capacity in the mapped catchment.' },
  { id: 'heat', title: 'Heat exposure', terrainLayer: 'heat', severity: 'Elevated', color: '#f97316', metric: 'Heat islands', solution: 'Add shaded mobility routes, cool roofs, and tree canopy in high-exposure blocks.' },
  { id: 'services', title: 'Emergency coverage', layers: ['hospitals', 'policeStations', 'fireStations'], severity: 'Watch', color: '#34d399', metric: 'Coverage gaps', solution: 'Reposition response units and test new facilities against travel-time coverage.' },
];

const CityIssuesPanel = memo(function CityIssuesPanel({ onClose }) {
  const layers = useMapStore((state) => state.layers);
  const terrainSubLayers = useMapStore((state) => state.terrainSubLayers);
  const activeLocation = useMapStore((state) => state.activeLocation);
  const impactData = useMapStore((state) => state.impactData);
  const setLayers = useMapStore((state) => state.setLayers);
  const setTerrainSubLayers = useMapStore((state) => state.setTerrainSubLayers);
  const setMapStyle = useMapStore((state) => state.setMapStyle);
  const setNotification = useMapStore((state) => state.setNotification);

  const issues = useMemo(() => ISSUE_DEFINITIONS.map((issue) => {
    if (issue.id === 'air' && Number.isFinite(impactData?.aqi)) return { ...issue, metric: `AQI ${Math.round(impactData.aqi)}` };
    if (issue.id === 'traffic' && Number.isFinite(impactData?.traffic)) return { ...issue, metric: `${Math.round(impactData.traffic)}% load` };
    if (issue.id === 'flood' && Number.isFinite(impactData?.floodRisk)) return { ...issue, metric: `${Math.round(impactData.floodRisk)}% risk` };
    return issue;
  }), [impactData]);

  const isActive = (issue) => {
    if (issue.terrainLayer) return Boolean(terrainSubLayers[issue.terrainLayer]);
    if (issue.layers) return issue.layers.some((key) => layers[key]);
    return Boolean(layers[issue.layer]);
  };

  const visualize = (issue) => {
    if (issue.terrainLayer) {
      setMapStyle('terrain');
      setTerrainSubLayers((current) => ({ ...current, [issue.terrainLayer]: !current[issue.terrainLayer] }));
    } else if (issue.layers) {
      const next = !issue.layers.some((key) => layers[key]);
      setLayers((current) => issue.layers.reduce((result, key) => ({ ...result, [key]: next }), current));
    } else {
      setLayers((current) => ({ ...current, [issue.layer]: !current[issue.layer] }));
    }
    setNotification(`${issue.title} visualization updated.`);
  };

  const enableAll = () => {
    setLayers((current) => ({ ...current, aqi: true, airQuality: true, traffic: true, flood: true, drainage: true, hospitals: true, policeStations: true, fireStations: true }));
    setTerrainSubLayers((current) => ({ ...current, heat: true }));
    setNotification('City problem atlas enabled.');
  };

  return (
    <section className="city-issues-panel" aria-label="City issues and AI solutions">
      <header className="city-issues-header">
        <div><span className="eyebrow">Urban intelligence</span><h2>City Issues &amp; AI</h2><p>{activeLocation?.placeName || 'Delhi NCR'} operational risk overview</p></div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close city issues panel">x</button>
      </header>
      <div className="city-health-summary"><div><strong>5</strong><span>tracked systems</span></div><div><strong>2</strong><span>critical priorities</span></div><div><strong>Live</strong><span>map-linked data</span></div></div>
      <button className="primary-panel-action" type="button" onClick={enableAll}>Visualize all city problems</button>
      <div className="issue-list">
        {issues.map((issue) => (
          <article className={`issue-card${isActive(issue) ? ' is-active' : ''}`} key={issue.id} style={{ '--issue-color': issue.color }}>
            <div className="issue-card-heading"><span className="issue-dot" /><div><h3>{issue.title}</h3><span>{issue.severity} · {issue.metric}</span></div><button type="button" onClick={() => visualize(issue)} aria-pressed={isActive(issue)}>{isActive(issue) ? 'Hide' : 'Map'}</button></div>
            <div className="ai-solution"><span>AI action</span><p>{issue.solution}</p></div>
          </article>
        ))}
      </div>
      <p className="city-issues-note">Indicators combine bundled city datasets with the selected location analysis. Operational decisions should be validated against authoritative municipal data.</p>
    </section>
  );
});

export default CityIssuesPanel;
