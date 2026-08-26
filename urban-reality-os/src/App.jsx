import React, { useState } from "react";
import Dashboard from "./pages/Dashboard";
import MapCompareDemo from "./pages/MapCompareDemo";

export default function App() {
  const [view, setView] = useState("dashboard");

  return (
    <div style={{ height: '100vh' }}>
      <nav style={{ padding: 8, background: '#0b1220', color: '#fff', display: 'flex', gap: 8 }}>
        <button onClick={() => setView('dashboard')}>Dashboard</button>
        <button onClick={() => setView('compare')}>Map Compare</button>
      </nav>
      {view === 'dashboard' ? <Dashboard /> : <MapCompareDemo />}
    </div>
  );
}
