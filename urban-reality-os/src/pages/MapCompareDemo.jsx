import React from 'react';
import MapCompare from '../components/MapCompare';

export default function MapCompareDemo() {
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ padding: 12, background: '#0f172a', color: 'white' }}>
        <h2 style={{ margin: 0 }}>Map Compare Demo</h2>
      </header>
      <main style={{ flex: 1 }}>
        <MapCompare leftStyle="default" rightStyle="satellite" height="100%" />
      </main>
    </div>
  );
}
