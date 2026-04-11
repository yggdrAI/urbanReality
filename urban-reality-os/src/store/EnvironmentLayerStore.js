import useMapStore from './useMapStore';
import { useShallow } from 'zustand/react/shallow';

export const useEnvironmentLayerStore = () => useMapStore((s) => s.environmentLayer);

export const useEnvironmentLayerActions = () =>
  useMapStore(
    useShallow((s) => ({
      activateEnvironmentLayer: s.activateEnvironmentLayer,
      openEnvironmentRadial: s.openEnvironmentRadial,
      closeEnvironmentRadial: s.closeEnvironmentRadial,
      toggleEnvironmentRadial: s.toggleEnvironmentRadial,
      setEnvironmentHovered: s.setEnvironmentHovered,
    }))
  );

export const activateEnvironmentLayer = (type) => {
  const fn = useMapStore.getState().activateEnvironmentLayer;
  if (typeof fn === 'function') fn(type);
};
