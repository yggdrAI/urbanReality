const EMPTY_ENV_SUBLAYERS = Object.freeze({
  aqi: false,
  pm25: false,
  pm10: false,
  no2: false,
  so2: false,
  o3: false,
});

export const createEnvironmentLayerSlice = (set) => ({
  environmentLayer: {
    activeSubLayer: null,
    isRadialOpen: false,
    hovered: false,
  },

  setEnvironmentHovered: (hovered) => set((state) => ({
    environmentLayer: {
      ...state.environmentLayer,
      hovered: Boolean(hovered),
    },
  })),

  openEnvironmentRadial: () => set((state) => ({
    environmentLayer: {
      ...state.environmentLayer,
      isRadialOpen: true,
    },
  })),

  closeEnvironmentRadial: () => set((state) => ({
    environmentLayer: {
      ...state.environmentLayer,
      isRadialOpen: false,
      hovered: false,
    },
  })),

  toggleEnvironmentRadial: () => set((state) => ({
    environmentLayer: {
      ...state.environmentLayer,
      isRadialOpen: !state.environmentLayer.isRadialOpen,
    },
  })),

  activateEnvironmentLayer: (type) => set((state) => {
    const safeType = type === 'wind' || type === 'co2' || type === 'o2' ? type : null;

    if (!safeType) {
      return {
        environmentLayer: {
          ...state.environmentLayer,
          activeSubLayer: null,
          isRadialOpen: false,
          hovered: false,
        },
      };
    }

    return {
      layers: {
        ...state.layers,
        windAdvection: safeType === 'wind',
        co2Emissions: safeType === 'co2',
        airQuality: safeType === 'o2',
        aqi: safeType === 'o2',
      },
      environmentMetric: safeType === 'o2' ? 'o2' : safeType === 'co2' ? 'co2' : 'aqi',
      environmentSubLayers: EMPTY_ENV_SUBLAYERS,
      environmentLayer: {
        ...state.environmentLayer,
        activeSubLayer: safeType,
        isRadialOpen: false,
        hovered: false,
      },
    };
  }),
});