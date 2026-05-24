import { applyUpdater } from './utils';

export const createCityGameSlice = (set) => ({
  cityGame: {
    running: false,
    speed: 'normal',
    day: 1,
    time: 8,
    population: 0,
    happiness: 72,
    demand: { residential: 0.55, commercial: 0.48, industrial: 0.42 },
    treasury: 250000,
    income: 0,
    expenses: 0,
    employment: 0.72,
    landValue: 1,
    utilities: { power: 0, water: 0 },
    services: { health: 0, education: 0, police: 0, fire: 0 },
    construction: { activeSites: 0 },
    zoningTool: null,
    zoningDensity: 'medium',
    zoningBrushRadius: 1,
    zonePaintDragging: false,
    showServiceCoverage: false,
    showUtilityGrid: false,
  },

  setCityGame: (updater) =>
    set((state) => ({
      cityGame: applyUpdater(updater, state.cityGame),
    })),

  setZoningTool: (tool) => set((state) => ({
    cityGame: { ...state.cityGame, zoningTool: tool },
  })),

  setSimulationSpeed: (speed) => set((state) => ({
    cityGame: { ...state.cityGame, speed },
  })),
});
