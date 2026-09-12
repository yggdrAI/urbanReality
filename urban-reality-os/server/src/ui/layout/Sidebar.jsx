import { memo, useState } from 'react';
import Drawer from '../../components/Drawer';
import useMapStore from '../../store/useMapStore';
import PerformanceManager from '../../core/PerformanceManager';

const Sidebar = memo(function Sidebar({ onAction, onRequestLogin }) {
  const [open, setOpen] = useState(false);
  const safeMode = useMapStore((state) => state.safeMode);
  const setSafeMode = useMapStore((state) => state.setSafeMode);
  const setNavDrawerOpen = useMapStore((state) => state.setNavDrawerOpen);

  const openDrawer = () => {
    setOpen(true);
    setNavDrawerOpen?.(true);
  };
  const closeDrawer = () => {
    setOpen(false);
    setNavDrawerOpen?.(false);
  };

  return (
    <>
      <button
        type="button"
        className="ui-aqi-menu-btn"
        onClick={openDrawer}
        aria-label="Open navigation"
        aria-expanded={open}
        style={{
          position: 'fixed', top: 16, left: 16, zIndex: 24, pointerEvents: 'auto',
          minWidth: 48, height: 42, padding: '0 12px', borderRadius: 12,
          border: '1px solid rgba(255,255,255,0.12)',
          background: 'rgba(8,12,28,0.82)', color: '#e2e8f0', cursor: 'pointer',
          backdropFilter: 'blur(12px)', fontSize: 11, fontWeight: 800,
        }}
      >
        Menu
      </button>
      <Drawer
        open={open}
        onClose={closeDrawer}
        onAction={onAction}
        onRequestLogin={onRequestLogin}
        safeMode={safeMode}
        setSafeMode={(value) => {
          setSafeMode(value);
          PerformanceManager.setSafeMode(value);
        }}
      />
    </>
  );
});

export default Sidebar;
