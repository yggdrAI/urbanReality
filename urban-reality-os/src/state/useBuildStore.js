import { create } from 'zustand';

const useBuildStore = create((set) => ({
  step: 'select',
  selectedBuilding: null,
  isPlacing: false,
  budget: 1000000,
  placedBuildings: [],
  preview: {
    position: null,
    rotation: 0,
    valid: false,
    reason: null,
  },
  rotation: 0,
  showPlacements: false,

  setStep: (step) => set({ step }),
  setSelectedBuilding: (type) => set({ selectedBuilding: type, step: type ? 'position' : 'select' }),
  setIsPlacing: (isPlacing) => set((state) => ({
    isPlacing,
    step: isPlacing ? (state.preview?.position ? 'place' : 'position') : (state.selectedBuilding ? 'position' : 'select'),
  })),
  setBudget: (budget) => set({ budget }),
  setPlacedBuildings: (placedBuildings) => set({ placedBuildings }),
  addPlacedBuilding: (building) => set((state) => ({ placedBuildings: [...state.placedBuildings, building] })),
  removePlacedBuilding: (id) => set((state) => ({ placedBuildings: state.placedBuildings.filter((item) => item.id !== id) })),
  setPreview: (preview) => set((state) => {
    const normalized = preview
      ? {
          ...preview,
          position: preview.position || preview.location || null,
          rotation: Number.isFinite(preview.rotation) ? preview.rotation : state.rotation,
          valid: Boolean(preview.isValid ?? preview.valid),
          reason: preview.reason || null,
        }
      : {
          position: null,
          rotation: state.rotation,
          valid: false,
          reason: null,
        };

    return {
      preview: normalized,
      step: normalized.position ? 'place' : (state.selectedBuilding ? 'position' : 'select'),
    };
  }),
  setRotation: (rotation) => set({ rotation }),
  setShowPlacements: (showPlacements) => set({ showPlacements }),
  resetPlacement: () => set({
    step: 'select',
    isPlacing: false,
    preview: { position: null, rotation: 0, valid: false, reason: null },
    rotation: 0,
    selectedBuilding: null,
  }),
}));

export default useBuildStore;
