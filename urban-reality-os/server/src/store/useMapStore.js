import { create } from 'zustand';
import { createMapSlice } from './slices/mapSlice';
import { createUiSlice } from './slices/uiSlice';
import { createSimulationSlice } from './slices/simulationSlice';
import { createAuthSlice } from './slices/authSlice';
import { createEnvironmentLayerSlice } from './slices/environmentLayerSlice';
import { createCityGameSlice } from './slices/cityGameSlice';

const useMapStore = create((set, get) => ({
  ...createMapSlice(set, get),
  ...createUiSlice(set, get),
  ...createEnvironmentLayerSlice(set, get),
  ...createSimulationSlice(set, get),
  ...createCityGameSlice(set, get),
  ...createAuthSlice(set, get),
}));

if (typeof window !== 'undefined') {
  window.__UR_MAP_STORE__ = useMapStore;
}

export default useMapStore;
