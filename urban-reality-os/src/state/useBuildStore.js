import { create } from 'zustand';

const useBuildStore = create((set) => ({
  selectedBuilding: null,
  isPlacing: false,
  budget: 1000000,
  placedBuildings: [],
  previewPosition: null,
  preview: null,
  rotation: 0,
  showPlacements: false,
  currentStep: 1,

  setSelectedBuilding: (type) => set({ selectedBuilding: type, currentStep: type ? 2 : 1 }),
  setIsPlacing: (isPlacing) => set({ isPlacing }),
  setBudget: (budget) => set({ budget }),
  setPlacedBuildings: (placedBuildings) => set({ placedBuildings }),
  addPlacedBuilding: (building) => set((state) => ({ placedBuildings: [...state.placedBuildings, building] })),
  removePlacedBuilding: (id) => set((state) => ({ placedBuildings: state.placedBuildings.filter((item) => item.id !== id) })),
  setPreviewPosition: (previewPosition) => set({ previewPosition }),
  setPreview: (preview) => set({ preview, previewPosition: preview?.position || null }),
  setRotation: (rotation) => set({ rotation }),
  setShowPlacements: (showPlacements) => set({ showPlacements }),
  setCurrentStep: (currentStep) => set({ currentStep }),
  resetPlacement: () => set({ isPlacing: false, previewPosition: null, preview: null, rotation: 0, selectedBuilding: null, currentStep: 1 }),
}));

export default useBuildStore;
