import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "./context/AuthContext";
import { GoogleOAuthProvider } from "@react-oauth/google";

import { addResourceHints } from "./utils/performance";
import runtimePerfMonitor from "./core/RuntimePerfMonitor";
import VideoIntro from "./components/system/VideoIntro";
import MapCompareDemo from "./pages/MapCompareDemo";

// Inject DNS prefetch and preconnect tags early
addResourceHints();
runtimePerfMonitor.start();
runtimePerfMonitor.mark('app-bootstrap-start');

const mapViewImport = import("./components/MapView");
const MapView = lazy(() => mapViewImport);
const INTRO_SEEN_KEY = 'introSeen';
const INTRO_VERSION_KEY = 'introVersion';
const INTRO_VERSION = 'v2';
const FORCE_INTRO = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('intro') === '1';
const DEMO_MODE = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('demo') : null;

const GOOGLE_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;

// Loading fallback component
const LoadingFallback = () => (
  <div style={{
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100vh',
    background: '#0f172a',
    color: '#fff',
    fontSize: '18px',
    fontFamily: 'system-ui'
  }}>
    <div>
      <div style={{ marginBottom: '20px' }}>🗺️ Loading Urban Reality OS...</div>
      <div style={{ fontSize: '12px', color: '#94a3b8' }}>Initializing map and data layers</div>
    </div>
  </div>
);

const root = ReactDOM.createRoot(document.getElementById("root"));

function RootApp() {
  const [introFinished, setIntroFinished] = useState(() => {
    try {
      if (FORCE_INTRO) return false;
      const hasSeenIntro = localStorage.getItem(INTRO_SEEN_KEY) === 'true';
      const storedVersion = localStorage.getItem(INTRO_VERSION_KEY);
      const shouldShowIntro = !hasSeenIntro || storedVersion !== INTRO_VERSION;
      return !shouldShowIntro;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    // Keep the main app preloaded while the intro is playing.
    void mapViewImport;
  }, []);

  const handleIntroFinish = useCallback((persistSeen = true) => {
    if (persistSeen) {
      try {
        localStorage.setItem(INTRO_SEEN_KEY, 'true');
        localStorage.setItem(INTRO_VERSION_KEY, INTRO_VERSION);
      } catch {
        // no-op
      }
    }
    setIntroFinished(true);
  }, []);

  // Optimized AppWrapper with Google OAuth
  const AppWrapper = ({ children }) => {
    if (GOOGLE_ID) {
      return (
        <GoogleOAuthProvider clientId={GOOGLE_ID}>
          {children}
        </GoogleOAuthProvider>
      );
    }
    return children;
  };

  return (
    <AppWrapper>
      <AuthProvider>
        {DEMO_MODE === 'compare' ? (
          <MapCompareDemo />
        ) : (
          <>
            {!introFinished && <VideoIntro onFinish={handleIntroFinish} />}
            <Suspense fallback={<LoadingFallback />}>
              {introFinished && <MapView />}
            </Suspense>
          </>
        )}
      </AuthProvider>
    </AppWrapper>
  );
}

const appTree = <RootApp />;

root.render(appTree);
runtimePerfMonitor.mark('app-bootstrap-end');
runtimePerfMonitor.measure('app-bootstrap-total', 'app-bootstrap-start', 'app-bootstrap-end');
