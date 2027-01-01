import { memo } from 'react';
import TimeSlider from '../../components/TimeSlider';
import useMapStore from '../../store/useMapStore';

const BottomBar = memo(function BottomBar() {
  const aqiMode = useMapStore((s) => s.aqiMode);

  // AQI TimeSlider self-positions as a centered bottom dock; wrapper must not offset it
  // or capture map pointer events outside the dock.
  if (aqiMode) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 28,
          pointerEvents: 'none',
        }}
      >
        <TimeSlider />
      </div>
    );
  }

  return (
    <div className="ur-timeline" style={{
      position: 'fixed',
      left: 'calc(20px + min(540px, calc(100vw - 40px)) + 18px)',
      right: 420,
      bottom: 20,
      zIndex: 55,
      width: '100%',
      minWidth: 360,
      maxWidth: 480,
      display: 'flex',
      justifyContent: 'flex-start',
      pointerEvents: 'none',
    }}>
      <div
        style={{
          pointerEvents: 'auto',
          width: '100%',
          transform: 'translateY(2px)',
          transition: 'transform 180ms cubic-bezier(0.4,0,0.2,1)',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(2px)'; }}
      >
        <TimeSlider />
      </div>
    </div>
  );
});

export default BottomBar;
