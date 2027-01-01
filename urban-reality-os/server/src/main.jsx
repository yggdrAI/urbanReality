import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "./context/AuthContext";
import { GoogleOAuthProvider } from "@react-oauth/google";

import { addResourceHints } from "./utils/performance";
import runtimePerfMonitor from "./core/RuntimePerfMonitor";
import VideoIntro from "./components/system/VideoIntro";
const MapCompareDemo = lazy(() => import("./pages/MapCompareDemo"));
const PasswordReset = lazy(() => import("./ui/components/PasswordReset"));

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

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[RootErrorBoundary]', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = String(this.state.error?.message || this.state.error || '');
    const webgl = /webgl|GL_VENDOR|hardware acceleration|GPU/i.test(msg);
    return (
      <div style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: '#020617',
        color: '#e2e8f0',
        fontFamily: 'Segoe UI, system-ui, sans-serif',
      }}>
        <div style={{ maxWidth: 520 }}>
          <div style={{ color: '#38bdf8', fontSize: 12, letterSpacing: '0.12em', fontWeight: 700 }}>URBAN REALITY OS</div>
          <h1 style={{ margin: '10px 0 0', fontSize: 28 }}>{webgl ? 'Map could not start' : 'Something went wrong'}</h1>
          <p style={{ color: '#94a3b8', lineHeight: 1.5 }}>
            {webgl
              ? 'WebGL is unavailable in this browser session. Enable hardware acceleration, open the app in Chrome/Edge (not a sandboxed preview), then reload.'
              : msg.slice(0, 400)}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 16,
              border: 0,
              borderRadius: 8,
              padding: '10px 16px',
              background: '#38bdf8',
              color: '#04111f',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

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
        {location.pathname.startsWith('/reset/') ? (
          <Suspense fallback={<LoadingFallback />}><PasswordReset /></Suspense>
        ) : DEMO_MODE === 'compare' ? (
          <Suspense fallback={<LoadingFallback />}><MapCompareDemo /></Suspense>
        ) : (
          <>
            {!introFinished && <VideoIntro onFinish={handleIntroFinish} />}
            <Suspense fallback={<LoadingFallback />}>
              {introFinished && (
                <RootErrorBoundary>
                  <MapView />
                </RootErrorBoundary>
              )}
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
