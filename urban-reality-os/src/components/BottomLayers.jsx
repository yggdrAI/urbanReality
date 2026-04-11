import { useState } from "react";
import { motion } from "framer-motion";

function LayerGlyph({ id, active, disabled }) {
  const color = disabled ? 'rgba(148,163,184,0.5)' : active ? '#7dd3fc' : '#cbd5e1';
  const common = {
    width: 20,
    height: 20,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  };

  if (id === 'satellite') {
    return (
      <svg {...common}>
        <rect x="7" y="7" width="10" height="10" rx="2" />
        <line x1="4" y1="10" x2="7" y2="10" />
        <line x1="17" y1="14" x2="20" y2="14" />
        <line x1="10" y1="4" x2="10" y2="7" />
        <line x1="14" y1="17" x2="14" y2="20" />
      </svg>
    );
  }

  if (id === 'terrain') {
    return (
      <svg {...common}>
        <path d="M3 18l5-7 3 4 4-6 6 9" />
        <path d="M3 18h18" />
      </svg>
    );
  }

  if (id === 'drainage') {
    return (
      <svg {...common}>
        <path d="M6 15c1.2-2.1 2.6-3.3 4-3.3 2.2 0 2.8 2.6 5 2.6 1.3 0 2.3-.7 3-1.8" />
        <path d="M5 19c1.5-1.1 3.1-1.6 4.8-1.6 2.6 0 3.6 1.6 5.7 1.6 1.2 0 2.3-.3 3.5-.9" />
      </svg>
    );
  }

  if (id === 'traffic') {
    return (
      <svg {...common}>
        <line x1="12" y1="3" x2="12" y2="21" />
        <line x1="3" y1="12" x2="21" y2="12" />
        <circle cx="12" cy="12" r="2.2" />
      </svg>
    );
  }

  if (id === 'transit') {
    return (
      <svg {...common}>
        <rect x="5" y="6" width="14" height="10" rx="2" />
        <circle cx="8" cy="18" r="1.2" />
        <circle cx="16" cy="18" r="1.2" />
        <line x1="8" y1="10" x2="16" y2="10" />
      </svg>
    );
  }

  if (id === 'facility') {
    return (
      <svg {...common}>
        <rect x="5" y="5" width="14" height="14" rx="2" />
        <line x1="12" y1="8" x2="12" y2="16" />
        <line x1="8" y1="12" x2="16" y2="12" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <path d="M4 7l8-4 8 4-8 4-8-4z" />
      <path d="M4 12l8 4 8-4" />
      <path d="M4 16.5l8 4 8-4" />
    </svg>
  );
}

export default function BottomLayers({ layers, setLayers, mapStyle, setMapStyle, facilityViewMode, setFacilityViewMode }) {
  const [hover, setHover] = useState(false);

  const items = [
    { id: 'map', label: 'Map' },
    { id: 'satellite', label: 'Satellite' },
    { id: 'terrain', label: 'Terrain' },
    { id: 'drainage', label: 'Drainage' },
    { id: 'traffic', label: 'Traffic' },
    { id: 'transit', label: 'Transit', disabled: true },
    { id: 'facility', label: 'Facilities', hasModes: true }
  ];

  const selected = mapStyle === 'satellite' ? 'satellite' : mapStyle === 'terrain' ? 'terrain' : (layers.traffic ? 'traffic' : (layers.hospitals || layers.policeStations || layers.fireStations ? 'facility' : 'map'));

  const handleSelect = (id) => {
    if (id === 'satellite') setMapStyle(mapStyle === 'satellite' ? 'default' : 'satellite');
    else if (id === 'terrain') setMapStyle(mapStyle === 'terrain' ? 'default' : 'terrain');
    else if (id === 'traffic') setLayers(prev => ({ ...prev, traffic: !prev.traffic }));
    else if (id === 'facility') {
      const hasFacilities = layers.hospitals || layers.policeStations || layers.fireStations;
      if (hasFacilities) {
        setLayers(prev => ({ ...prev, hospitals: false, policeStations: false, fireStations: false }));
      } else {
        setLayers(prev => ({ ...prev, hospitals: true, policeStations: true, fireStations: true }));
      }
    }
    else {
      setMapStyle('default');
      setLayers(prev => ({ ...prev, traffic: false }));
    }
  };

  const facilityModes = [
    { id: 'coverage', label: 'Coverage' },
    { id: 'gap', label: 'Gap Analysis' },
    { id: 'heatmap', label: 'Heatmap' }
  ];

  return (
    <motion.div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'absolute',
        bottom: 20,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1001,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: 'auto'
      }}
    >
      <motion.div
        style={{
          position: 'relative',
          display: 'flex',
          gap: 2,
          alignItems: 'center',
          padding: '6px 8px',
          borderRadius: 999,
          background: 'rgba(8, 12, 22, 0.62)',
          backdropFilter: 'blur(18px)',
          border: '1px solid rgba(203, 213, 225, 0.18)',
          boxShadow: '0 12px 30px rgba(2, 6, 23, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)'
        }}
        animate={{
          gap: hover ? 3 : 2,
          padding: hover ? '6px 9px' : '6px 8px'
        }}
      >
        {items.map((item, idx) => (
          <motion.div
            key={item.id}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2
            }}
          >
            <motion.button
              onClick={() => !item.disabled && handleSelect(item.id)}
              disabled={item.disabled}
              style={{
                width: 70,
                height: 54,
                borderRadius: 12,
                border: item.id === selected ? '1px solid rgba(125, 211, 252, 0.45)' : '1px solid transparent',
                background: item.id === selected 
                  ? 'rgba(56, 189, 248, 0.15)'
                  : item.disabled
                  ? 'rgba(148, 163, 184, 0.06)'
                  : 'transparent',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                cursor: item.disabled ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s ease',
                opacity: item.disabled ? 0.4 : 1,
                boxShadow: item.id === selected
                  ? '0 0 0 1px rgba(125, 211, 252, 0.2), 0 0 18px rgba(56, 189, 248, 0.28)'
                  : 'none',
                fontFamily: 'Inter, sans-serif'
              }}
              title={item.label}
            >
              <LayerGlyph id={item.id} active={item.id === selected} disabled={item.disabled} />
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: '0.01em',
                  color: item.id === selected ? '#e2f4ff' : '#cbd5e1',
                  lineHeight: 1
                }}
              >
                {item.label}
              </span>
            </motion.button>

            {/* Divider between groups */}
            {(idx === 3 || idx === 5) && (
              <div style={{
                width: '1px',
                height: '28px',
                background: 'rgba(148, 163, 184, 0.18)',
                margin: '0 2px'
              }} />
            )}

            {/* Facility Mode Switcher */}
            {item.id === 'facility' && (layers.hospitals || layers.policeStations || layers.fireStations) && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                style={{
                  position: 'absolute',
                  bottom: 66,
                  right: 0,
                  display: 'flex',
                  gap: 4,
                  background: 'rgba(8, 12, 22, 0.72)',
                  borderRadius: 10,
                  padding: '6px',
                  border: '1px solid rgba(203, 213, 225, 0.2)',
                  backdropFilter: 'blur(14px)',
                  boxShadow: '0 6px 18px rgba(2, 6, 23, 0.45)'
                }}
              >
                {facilityModes.map(mode => (
                  <motion.button
                    key={mode.id}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setFacilityViewMode(mode.id)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: facilityViewMode === mode.id ? '1px solid rgba(125, 211, 252, 0.55)' : '1px solid transparent',
                      background: facilityViewMode === mode.id 
                        ? 'rgba(56, 189, 248, 0.18)'
                        : 'transparent',
                      color: facilityViewMode === mode.id ? '#d9f2ff' : '#9aa9bd',
                      fontSize: 10,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em'
                    }}
                  >
                    {mode.label}
                  </motion.button>
                ))}
              </motion.div>
            )}
          </motion.div>
        ))}
      </motion.div>
    </motion.div>
  );
}
