import { useState } from "react";
import { motion } from "framer-motion";

export default function BottomLayers({ layers, setLayers, mapStyle, setMapStyle, facilityViewMode, setFacilityViewMode }) {
  const [hover, setHover] = useState(false);

  const items = [
    { id: 'map', label: 'Map', icon: '🗺️' },
    { id: 'satellite', label: 'Satellite', icon: '🛰️' },
    { id: 'terrain', label: 'Terrain', icon: '🏔️' },
    { id: 'drainage', label: 'Drainage', icon: '💧' },
    { id: 'traffic', label: 'Traffic', icon: '🚦' },
    { id: 'transit', label: 'Transit', icon: '🚌', disabled: true },
    { id: 'facility', label: 'Facilities', icon: '🏥', hasModes: true }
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
        justifyContent: 'center'
      }}
    >
      <motion.div
        style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          padding: '12px 16px',
          borderRadius: 16,
          background: 'rgba(15, 23, 42, 0.88)',
          backdropFilter: 'blur(16px)',
          border: '1px solid rgba(148, 163, 184, 0.24)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)'
        }}
        animate={{
          gap: hover ? 12 : 8,
          padding: hover ? '12px 16px' : '12px 16px'
        }}
      >
        {items.map((item, idx) => (
          <motion.div
            key={item.id}
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.96 }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            <motion.button
              onClick={() => !item.disabled && handleSelect(item.id)}
              disabled={item.disabled}
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                border: item.id === selected ? '2px solid rgba(56, 189, 248, 0.8)' : '1.5px solid rgba(148, 163, 184, 0.32)',
                background: item.id === selected 
                  ? 'rgba(56, 189, 248, 0.15)'
                  : item.disabled
                  ? 'rgba(148, 163, 184, 0.08)'
                  : 'rgba(255, 255, 255, 0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: item.disabled ? 'not-allowed' : 'pointer',
                transition: 'all 0.2s ease',
                fontSize: 20,
                opacity: item.disabled ? 0.4 : 1,
                color: '#e2e8f0',
                boxShadow: item.id === selected
                  ? '0 0 20px rgba(56, 189, 248, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.1)'
                  : 'none'
              }}
              title={item.label}
            >
              {item.icon}
            </motion.button>

            {/* Divider between groups */}
            {(idx === 3 || idx === 5) && (
              <div style={{
                width: '1px',
                height: '24px',
                background: 'rgba(148, 163, 184, 0.16)',
                margin: '0 4px'
              }} />
            )}

            {/* Facility Mode Switcher */}
            {item.id === 'facility' && (layers.hospitals || layers.policeStations || layers.fireStations) && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                style={{
                  display: 'flex',
                  gap: 6,
                  background: 'rgba(15, 23, 42, 0.95)',
                  borderRadius: 10,
                  padding: '6px 8px',
                  border: '1px solid rgba(148, 163, 184, 0.24)',
                  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.2)'
                }}
              >
                {facilityModes.map(mode => (
                  <motion.button
                    key={mode.id}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setFacilityViewMode(mode.id)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: facilityViewMode === mode.id ? '1px solid rgba(56, 189, 248, 0.5)' : 'none',
                      background: facilityViewMode === mode.id 
                        ? 'rgba(56, 189, 248, 0.2)'
                        : 'transparent',
                      color: facilityViewMode === mode.id ? '#60a5fa' : '#94a3b8',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px'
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
