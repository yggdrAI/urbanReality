import { applyUpdater } from './utils';
import { readSavedPlaces } from '../../utils/savedPlaces';

const initialSavedPlaces = readSavedPlaces();

export const createUiSlice = (set) => ({
  workspace: null,
  setWorkspace: (workspace) => set({
    workspace, activePanel: null, digitalTwinPanelOpen: false,
    ...(workspace ? {activeLocation:null, showSuggestions:false} : {}),
  }),
  activeLocation: null,
  locationData: null,
  uiMode: null,
  cityToggleMode: true,
  activePanel: null,
  appMode: 'explore',
  buildMode: false,
  impactData: null,
  demographics: null,
  locationPopulation: null,
  urbanAnalysis: null,
  analysisLoading: false,
  facilityCheckOpen: false,
  showLayersMenu: false,
  showSuggestions: false,
  savedPlaceDraft: null,
  showSaveLocationTooltip: false,
  showSaveLocationModal: false,
  savedPlaces: initialSavedPlaces,
  selectedSavedPlaceId: null,
  facilityViewMode: 'coverage',
  hoveredFacility: null,
  floodMode: false,
  debugMode: false,
  environmentMetric: 'aqi',
  environmentSubLayers: {
    aqi: true,
    pm25: false,
    pm10: false,
    no2: false,
    so2: false,
    o3: false,
  },
  environmentHover: null,
  environmentSelection: null,
  notification: null,
  /** Left nav drawer open (Sidebar → Drawer). Used to deconflict floating AQI chrome. */
  navDrawerOpen: false,
  /** Left NCR overview dock visible in AQI mode. */
  aqiLeftDockOpen: true,
  aqiForecastStationId: 'DEL_AV',
  aqiForecastStations: [],
  /** When true, OS chrome switches into AQI Forecast intelligence mode. */
  aqiMode: false,
  /** Right intelligence drawer open (station detail). */
  aqiIntelligenceOpen: false,
  /** Map paint horizon: 'current' | 6 | 12 | 24 | 48 | 72 */
  aqiMapHorizon: 'current',
  aqiMapShowHeatmap: true,
  aqiMapShowStations: true,
  /** Client-side H3 + deck.gl AQI hex surface (AQI mode). */
  aqiMapShowHexSurface: false,
  aqiMapShowHex3d: false,
  /** NASA fire-impact map layers (AQI mode only). */
  aqiMapShowNasaFire: false,
  aqiMapShowSmokeAerosol: false,
  aqiMapShowWindTransport: false,
  aqiMapShowFireInfluence: false,
  aqiFireImpact: null,
  aqiFireDetectionCount: null,
  aqiFireLoadStatus: null, // 'idle' | 'loading' | 'ready' | 'empty' | 'error'
  aqiTimelineSummary: null,
  aqiSystemStatus: null,
  /** Focus hotspots panel when entering AQI mode from menu */
  aqiFocusHotspots: false,
  aqiAlerts: [],
  aqiAlertsOpen: false,
  /** Last NCR map-surface payload (for intelligence hub; not duplicated in React tree). */
  aqiMapSurface: null,

  setActiveLocation: (loc) => set({ activeLocation: loc }),
  setActivePanel: (panel) => set((state) => ({ activePanel: state.activePanel === panel ? null : panel })),
  setAppMode: (mode) => set({ appMode: mode }),
  setNavDrawerOpen: (open) => set({ navDrawerOpen: !!open }),
  setAqiLeftDockOpen: (open) => set({ aqiLeftDockOpen: !!open }),
  setAqiMode: (on, {keepSimulation = false} = {}) => set((state) => {
    const next = typeof on === 'function' ? !!on(state.aqiMode) : !!on;
    return {
      aqiMode: next,
      ...(!next ? {workspace:null} : {}),
      aqiIntelligenceOpen: next ? state.aqiIntelligenceOpen : false,
      aqiFocusHotspots: next ? state.aqiFocusHotspots : false,
      aqiLeftDockOpen: next ? true : state.aqiLeftDockOpen,
      // Environment metric pin shares the right slot with the forecast panel.
      ...(next ? { environmentSelection: null, activePanel: null } : {}),
      ...(next && !keepSimulation && state.appMode === 'simulation' ? { appMode: 'explore' } : {}),
    };
  }),
  toggleAqiMode: () => set((state) => {
    const next = !state.aqiMode;
    return {
      aqiMode: next,
      ...(!next ? {workspace:null} : {}),
      aqiIntelligenceOpen: next ? state.aqiIntelligenceOpen : false,
      aqiFocusHotspots: next ? state.aqiFocusHotspots : false,
      aqiLeftDockOpen: next ? true : state.aqiLeftDockOpen,
      ...(next ? { environmentSelection: null, activePanel: null } : {}),
      ...(next && state.appMode === 'simulation' ? { appMode: 'explore' } : {}),
    };
  }),
  setAqiIntelligenceOpen: (open) => set({ aqiIntelligenceOpen: !!open, ...(open ? {workspace:'station'} : {}) }),
  setAqiMapShowHeatmap: (on) => set(() => {
    const next = !!on;
    // Heatmap and hex surface fight visually — enabling heatmap turns hex off.
    return next
      ? { aqiMapShowHeatmap: true, aqiMapShowHexSurface: false }
      : { aqiMapShowHeatmap: false };
  }),
  setAqiMapShowStations: (on) => set({ aqiMapShowStations: !!on }),
  setAqiMapShowHexSurface: (on) => set(() => {
    const next = !!on;
    // Enabling hex hides heatmap to avoid stacked density surfaces.
    return next
      ? { aqiMapShowHexSurface: true, aqiMapShowHeatmap: false }
      : { aqiMapShowHexSurface: false, aqiMapShowHex3d: false };
  }),
  setAqiMapShowHex3d: (on) => set(() => {
    const next = !!on;
    if (!next) return { aqiMapShowHex3d: false };
    // 3D hexes imply hex surface on (and heatmap off).
    return {
      aqiMapShowHex3d: true,
      aqiMapShowHexSurface: true,
      aqiMapShowHeatmap: false,
    };
  }),
  setAqiMapShowNasaFire: (on) => set({ aqiMapShowNasaFire: !!on }),
  setAqiMapShowSmokeAerosol: (on) => set({ aqiMapShowSmokeAerosol: !!on }),
  setAqiMapShowWindTransport: (on) => set({ aqiMapShowWindTransport: !!on }),
  setAqiMapShowFireInfluence: (on) => set({ aqiMapShowFireInfluence: !!on }),
  setAqiFireImpact: (payload) => set({ aqiFireImpact: payload || null }),
  setAqiFireDetectionCount: (n) => set({ aqiFireDetectionCount: Number.isFinite(Number(n)) ? Number(n) : null }),
  setAqiFireLoadStatus: (status) => set({ aqiFireLoadStatus: status || null }),
  setAqiTimelineSummary: (summary) => set({ aqiTimelineSummary: summary }),
  setAqiSystemStatus: (status) => set({ aqiSystemStatus: status }),
  setAqiFocusHotspots: (on) => set({ aqiFocusHotspots: !!on }),
  setBuildMode: (active) => set((state) => ({ buildMode: typeof active === 'function' ? active(state.buildMode) : active })),
  setLocationData: (data) => set((state) => ({ locationData: applyUpdater(data, state.locationData) })),
  setUiMode: (mode) => set({ uiMode: mode }),
  setCityToggleMode: (enabled) => set({ cityToggleMode: !!enabled }),
  setImpactData: (data) => set({ impactData: data }),
  setDemographics: (data) => set({ demographics: data }),
  setLocationPopulation: (pop) => set({ locationPopulation: pop }),
  setUrbanAnalysis: (analysis) => set({ urbanAnalysis: analysis }),
  setAnalysisLoading: (loading) => set({ analysisLoading: loading }),
  setFacilityCheckOpen: (open) => set((state) => ({ facilityCheckOpen: applyUpdater(open, state.facilityCheckOpen) })),
  setShowLayersMenu: (show) => set((state) => ({ showLayersMenu: applyUpdater(show, state.showLayersMenu) })),
  setShowSuggestions: (show) => set({ showSuggestions: show }),
  setFacilityViewMode: (mode) => set({ facilityViewMode: mode }),
  setHoveredFacility: (facility) => set({ hoveredFacility: facility }),
  setFloodMode: (mode) => set((state) => ({ floodMode: typeof mode === 'function' ? mode(state.floodMode) : mode })),
  setSavedPlaceDraft: (draft) => set({ savedPlaceDraft: draft }),
  setShowSaveLocationTooltip: (visible) => set({ showSaveLocationTooltip: visible }),
  setShowSaveLocationModal: (visible) => set({ showSaveLocationModal: visible }),
  setSavedPlaces: (places) => set({ savedPlaces: places }),
  setSelectedSavedPlaceId: (id) => set({ selectedSavedPlaceId: id }),
  addSavedPlaceToState: (place) => set((state) => ({ savedPlaces: [place, ...state.savedPlaces.filter((item) => item.id !== place.id)] })),
  removeSavedPlaceFromState: (id) => set((state) => ({ savedPlaces: state.savedPlaces.filter((item) => item.id !== id) })),
  updateSavedPlaceInState: (id, updates) => set((state) => ({
    savedPlaces: state.savedPlaces.map((item) => (item.id === id ? { ...item, ...updates } : item))
  })),
  setDebugMode: (mode) => set({ debugMode: mode }),
  setEnvironmentMetric: (metric) => set({ environmentMetric: metric }),
  setEnvironmentSubLayers: (updater) => set((state) => ({ environmentSubLayers: applyUpdater(updater, state.environmentSubLayers) })),
  toggleEnvironmentSubLayer: (key) => set((state) => ({
    environmentSubLayers: { ...state.environmentSubLayers, [key]: !state.environmentSubLayers[key] }
  })),
  setEnvironmentHover: (data) => set({ environmentHover: data }),
  setEnvironmentSelection: (data) => set({ environmentSelection: data }),
  // Never silently remap a falsy id to DEL_AV — that masks lost selection identity.
  setAqiForecastStationId: (id) => {
    if (id == null || id === '') return;
    set({ aqiForecastStationId: String(id) });
  },
  setAqiForecastStations: (stations) => set({ aqiForecastStations: Array.isArray(stations) ? stations : [] }),
  setAqiMapHorizon: (horizon) => {
    const allowed = new Set(['current', 3, 6, 12, 24, 48, 72, '3', '6', '12', '24', '48', '72']);
    if (!allowed.has(horizon)) return set({});
    const normalized = horizon === 'current' ? 'current' : Number(horizon);
    return set({ aqiMapHorizon: normalized });
  },
  setAqiAlerts: (alerts) => set({ aqiAlerts: Array.isArray(alerts) ? alerts : [] }),
  setAqiAlertsOpen: (open) => set({ aqiAlertsOpen: !!open }),
  setAqiMapSurface: (surface) => set({ aqiMapSurface: surface || null }),
  setNotification: (msg) => set({ notification: msg }),
  clearNotification: () => set({ notification: null }),
});
