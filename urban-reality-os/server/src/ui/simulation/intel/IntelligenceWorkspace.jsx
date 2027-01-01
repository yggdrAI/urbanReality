import { useCallback, useEffect, useRef, useState } from 'react';
import EventBus from '../../../core/EventBus.js';
import { METRICS } from '../../../simulation/intelligence/zoneModel.js';
import FloatingPanel from '../FloatingPanel.jsx';
import useIntel from './useIntel.js';
import { SitePlannerPanel, LandUsePanel, GreenInfraPanel, BudgetPanel } from './PlanPanels.jsx';
import { WhatIfPanel, PolicyPanel, TimeMachinePanel } from './WhatIfPanels.jsx';
import { DependencyPanel, IncidentPanel, HeatPanel, WaterPanel } from './RiskPanels.jsx';
import { HealthPanel, WardPanel, ComparePanel, WhyPanel, ObservatoryPanel, DataStatusPanel, KnowledgePanel } from './InsightPanels.jsx';
import {
  AuthorityPanel, ReadinessPanel, ImportPanel, DecisionsPanel, OutcomesPanel,
  StressPanel, CascadePanel, MissionPanel, TwinPanel, ServicesPanel, BriefPanel, LifecyclePanel,
} from './GovPanels.jsx';
import {
  FloodSlicePanel, EvidenceChainPanel, EventsPanel, ReplayPanel, ValidationPanel, CausalPanel, GapsPanel, DeployPanel,
  ModeBar, EnvironmentStatus,
} from './ProofPanels.jsx';
import { setSessionRole } from '../../../simulation/intelligence/sessionRole.js';
import './intel.css';

const ROLES = {
  all: { label: 'All workspaces', tabs: null },
  administrator: { label: 'Administrator', tabs: ['authority', 'readiness', 'import', 'services', 'models', 'data', 'twin', 'graph', 'slice', 'gaps', 'deploy', 'evidence', 'events', 'causal'] },
  planner: { label: 'Planner', tabs: ['sites', 'landuse', 'green', 'budget', 'whatif', 'policy', 'time', 'mission', 'brief', 'lifecycle', 'decisions', 'outcomes', 'slice', 'evidence', 'events', 'replay', 'validate', 'gaps'] },
  disaster: { label: 'Disaster officer', tabs: ['incident', 'deps', 'stress', 'cascade', 'heat', 'water', 'slice', 'evidence', 'events', 'replay', 'validate'] },
  environment: { label: 'Environmental officer', tabs: ['why', 'heat', 'green', 'health', 'models', 'data'] },
  executive: { label: 'Commissioner', tabs: ['health', 'compare', 'decisions', 'twin', 'readiness', 'mission', 'brief', 'slice', 'gaps', 'deploy', 'validate', 'causal'] },
  citizen: { label: 'Citizen', tabs: ['ward', 'health', 'compare', 'data', 'decisions', 'slice'] },
};

const INTEL_GROUPS = [
  { id: 'plan', label: 'Plan', tabs: [
    { id: 'sites', label: 'Sites', Panel: SitePlannerPanel },
    { id: 'landuse', label: 'Land use', Panel: LandUsePanel },
    { id: 'green', label: 'Green infra', Panel: GreenInfraPanel },
    { id: 'budget', label: 'Budget', Panel: BudgetPanel },
  ] },
  { id: 'whatif', label: 'What-if', tabs: [
    { id: 'whatif', label: 'What-if', Panel: WhatIfPanel },
    { id: 'policy', label: 'Policy', Panel: PolicyPanel },
    { id: 'time', label: 'Time machine', Panel: TimeMachinePanel },
  ] },
  { id: 'risk', label: 'Risk', tabs: [
    { id: 'incident', label: 'Incident', Panel: IncidentPanel },
    { id: 'deps', label: 'Dependencies', Panel: DependencyPanel },
    { id: 'heat', label: 'Heat', Panel: HeatPanel },
    { id: 'water', label: 'Water', Panel: WaterPanel },
    { id: 'stress', label: 'Stress', Panel: StressPanel },
    { id: 'cascade', label: 'Cascade', Panel: CascadePanel },
  ] },
  { id: 'insight', label: 'Insight', tabs: [
    { id: 'ward', label: 'Ward', Panel: WardPanel },
    { id: 'graph', label: 'Graph', Panel: KnowledgePanel },
    { id: 'why', label: 'Why?', Panel: WhyPanel },
    { id: 'health', label: 'Health', Panel: HealthPanel },
    { id: 'compare', label: 'Compare', Panel: ComparePanel },
    { id: 'models', label: 'Models', Panel: ObservatoryPanel, live: true },
    { id: 'data', label: 'Data', Panel: DataStatusPanel, live: true },
    { id: 'outcomes', label: 'Outcomes', Panel: OutcomesPanel },
    { id: 'twin', label: 'Twin', Panel: TwinPanel, live: true },
  ] },
  { id: 'govern', label: 'Govern', tabs: [
    { id: 'authority', label: 'Authority', Panel: AuthorityPanel },
    { id: 'readiness', label: 'Readiness', Panel: ReadinessPanel },
    { id: 'import', label: 'Import', Panel: ImportPanel },
    { id: 'decisions', label: 'Decisions', Panel: DecisionsPanel },
    { id: 'lifecycle', label: 'Lifecycle', Panel: LifecyclePanel },
    { id: 'mission', label: 'Mission', Panel: MissionPanel },
    { id: 'brief', label: 'Brief', Panel: BriefPanel },
    { id: 'services', label: 'Services', Panel: ServicesPanel, live: true },
  ] },
  { id: 'proof', label: 'Proof', tabs: [
    { id: 'slice', label: 'Flood slice', Panel: FloodSlicePanel, live: true },
    { id: 'evidence', label: 'Evidence', Panel: EvidenceChainPanel, live: true },
    { id: 'events', label: 'Events', Panel: EventsPanel, live: true },
    { id: 'replay', label: 'Replay', Panel: ReplayPanel, live: true },
    { id: 'validate', label: 'Validation', Panel: ValidationPanel, live: true },
    { id: 'causal', label: 'Causal', Panel: CausalPanel, live: true },
    { id: 'gaps', label: 'Data gaps', Panel: GapsPanel, live: true },
    { id: 'deploy', label: 'Deployment', Panel: DeployPanel, live: true },
  ] },
];

const ALL_TABS = INTEL_GROUPS.flatMap((g) => g.tabs.map((t) => ({ ...t, group: g.id })));
/** Tabs that act on the clicked zone themselves; elsewhere a map click opens the ward brief. */
const ZONE_AWARE = new Set(['sites', 'landuse', 'green', 'whatif', 'heat', 'why', 'ward', 'graph', 'incident', 'deps']);
/** Tabs where a map click sets a hazard location, not a zone. */
const POINT_TABS = new Set(['incident', 'deps']);

const LAYER_OPTIONS = ['aqi', 'densityPerKm2', 'vc', 'heatExposedShare', 'apparentTempC', 'floodRisk', 'drainagePressure', 'waterStress', 'emergencyMinutes', 'bedsPer1000', 'infraLoad', 'vegetation'];

/** "⚠ DATA DELAYED — last update 42 min ago" — never shows stale AQI as live. */
export function LiveStatusLine({ hub }) {
  const f = hub.aqiFreshness();
  const live = hub.live;
  const cpcbDown = live.surfaceMeta?.cpcbStatus === 'unavailable';
  if (live.status === 'offline') return <div className="ui-status ui-status--muted">Live AQI is not called in {hub.mode().label.toLowerCase()} mode. AQI layers stay blank.</div>;
  if (live.status === 'loading' && !live.surfaceMeta) return <div className="ui-status ui-status--muted">Loading live air-quality observations…</div>;
  if (live.status === 'error' && !live.surfaceMeta) return <div className="ui-status ui-status--warn">⚠ AQI feed unavailable — AQI layers show no values (not estimates).</div>;
  const warn = f.warn;
  return (
    <div className={`ui-status ui-status--${warn ? 'warn' : 'ok'}`} role={warn ? 'alert' : 'status'}>
      {warn ? `⚠ ${f.label.replace(/^DATA/, 'AQI DATA')}` : `● AQI LIVE · ${f.label}`}
      {cpcbDown && <span className="ui-status__note"> · CAMS nowcast (CPCB unavailable)</span>}
    </div>
  );
}

export default function IntelligenceWorkspace({ onClose, request = null }) {
  const { hub, revision, modelRev } = useIntel({ start: true });
  const [roleId, setRoleId] = useState('all');
  useEffect(() => { setSessionRole(roleId); }, [roleId]);
  const [tabId, setTabId] = useState(() => request?.tab || 'ward');
  const allowed = ROLES[roleId]?.tabs;
  const visibleGroups = INTEL_GROUPS.map((g) => ({
    ...g,
    tabs: allowed ? g.tabs.filter((t) => allowed.includes(t.id)) : g.tabs,
  })).filter((g) => g.tabs.length);
  const tab = ALL_TABS.find((t) => t.id === tabId) || ALL_TABS[0];
  const group = visibleGroups.find((g) => g.tabs.some((t) => t.id === tab.id)) || visibleGroups[0];
  const shownTab = group?.tabs.find((t) => t.id === tab.id) || group?.tabs[0] || tab;

  const tabRef = useRef(tabId);
  useEffect(() => { tabRef.current = tabId; }, [tabId]);

  const go = useCallback((id) => {
    if (!ALL_TABS.some((t) => t.id === id) || id === tabRef.current) return;
    hub.clearAnalysis();
    setTabId(id);
  }, [hub]);

  useEffect(() => {
    hub.setOverlay({ visible: true, clickMode: POINT_TABS.has(tabId) ? 'point' : 'zone' });
  }, [hub, tabId]);

  const requestAt = request?.at;
  useEffect(() => {
    if (!request) return;
    go(request.tab);
    if (request.overlay) hub.setOverlay(request.overlay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestAt]);

  useEffect(() => {
    const offZone = EventBus.on('intel:zone-selected', () => {
      if (!ZONE_AWARE.has(tabRef.current)) setTabId('ward');
    });
    const offTab = EventBus.on('intel:open-tab', (p) => go(p?.tab));
    return () => { offZone(); offTab(); };
  }, [go]);

  const { Panel } = shownTab;
  const metric = hub.overlay.metric;

  return (
    <div className="ui-workspace-wrap">
      <FloatingPanel title="Urban Intelligence" subtitle={`${hub.region().name} · ${group.label} · ${shownTab.label}`} onClose={onClose} size="lg" className="ui-workspace" aria-label="Urban intelligence workspace">
        <ModeBar hub={hub} revision={revision} />
        <LiveStatusLine hub={hub} />
        <EnvironmentStatus hub={hub} revision={revision} />
        <label className="ui-field">
          <span className="ui-field__label">Workspace</span>
          <select className="ui-input ui-input--sm" value={roleId} onChange={(e) => { setRoleId(e.target.value); const next = ROLES[e.target.value].tabs; if (next && !next.includes(tabRef.current)) setTabId(next[0]); }}>
            {Object.entries(ROLES).map(([id, r]) => <option key={id} value={id}>{r.label}</option>)}
          </select>
        </label>
        <p className="ui-small ui-muted">This switches which tools are on screen and which unsigned actions this browser will accept. It is not a login. All workspaces cannot dispatch.</p>
        <div className="ui-groups" role="tablist" aria-label="Workspace sections">
          {visibleGroups.map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={g.id === group.id} className={`ui-groups__btn${g.id === group.id ? ' is-active' : ''}`} onClick={() => go(g.tabs[0].id)}>
              {g.label}
            </button>
          ))}
        </div>
        <div className="ui-tabs" role="tablist" aria-label={`${group.label} tools`}>
          {group.tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tabId} className={`ui-tabs__btn${t.id === tabId ? ' is-active' : ''}`} onClick={() => go(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="ui-layerbar">
          <label className="ui-layerbar__label" htmlFor="ui-layer-select">Map layer</label>
          <select id="ui-layer-select" className="ui-input ui-input--sm" value={LAYER_OPTIONS.includes(metric) ? metric : ''} onChange={(e) => hub.viewLayer(e.target.value)}>
            {!LAYER_OPTIONS.includes(metric) && <option value="">{METRICS[metric]?.label || metric}</option>}
            {LAYER_OPTIONS.map((k) => <option key={k} value={k}>{METRICS[k]?.label || k}</option>)}
          </select>
          <label className="ui-check ui-small">
            <input type="checkbox" checked={hub.overlay.visible} onChange={(e) => hub.setOverlay({ visible: e.target.checked })} />
            <span>Show</span>
          </label>
        </div>
        <div className="ui-tabpanel" role="tabpanel">
          <Panel key={shownTab.id} hub={hub} revision={shownTab.live || shownTab.id === 'why' ? revision : modelRev} onNavigate={go} />
        </div>
      </FloatingPanel>
    </div>
  );
}
