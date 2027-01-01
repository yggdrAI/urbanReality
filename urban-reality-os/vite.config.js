import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import cesium from "vite-plugin-cesium";

/*
 * Optional map plugins are loaded with dynamic import() on first use. If one
 * isn't installed yet (for example after a pull without `npm install`), Vite's
 * import analysis would stop the whole app. This resolves a missing optional
 * package to a stub that rejects, so only that one feature turns off.
 */
const OPTIONAL_DEPS = [
  "maplibre-ui-translations",
  "@mapbox-controls/image",
  "@maplibre/maplibre-gl-compare",
  "terra-draw",
  "terra-draw-maplibre-gl-adapter",
  "maplibre-contour",
];
const isOptional = (id) => OPTIONAL_DEPS.some((d) => id === d || id.startsWith(d + "/"));
function optionalDeps() {
  const PREFIX = "\0ur-optional:";
  const warned = new Set();
  return {
    name: "ur-optional-deps",
    enforce: "pre",
    async resolveId(id, importer, opts) {
      if (!isOptional(id)) return null;
      const found = await this.resolve(id, importer, { ...opts, skipSelf: true });
      if (found) return found;
      if (!warned.has(id)) {
        warned.add(id);
        this.warn(`Optional package "${id}" is not installed; that map feature is off. Run npm install.`);
      }
      return PREFIX + id;
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null;
      if (/\.css$/.test(id)) return ""; // a missing stylesheet is simply empty
      const name = JSON.stringify(id.slice(PREFIX.length));
      return `throw new Error("Optional package " + ${name} + " is not installed. Run npm install.");\nexport default undefined;`;
    },
  };
}

export default defineConfig({
  // Client configuration only. Provider secrets stay in the API processes.
  envPrefix: ['VITE_AQI_FORECAST_URL','VITE_BACKEND_URL','VITE_CITY_INTEL_API',
    'VITE_GEE_PROXY_URL','VITE_GEMINI_BACKEND_URL','VITE_GOOGLE_CLIENT_ID',
    'VITE_GOOGLE_MAPS_3D_KEY','VITE_GOOGLE_MAPS_API_KEY','VITE_MAPLIBRE_DEVTOOLS',
    'VITE_MAPTILER_API_KEY','VITE_MAPTILER_KEY','VITE_TOMTOM_API_KEY'],
  plugins: [optionalDeps(), react({ fastRefresh: true }), cesium()],
  server: {
    host: true, // 0.0.0.0 — reachable on LAN Wi‑Fi
    port: 5173,
    strictPort: true,
    // Let Vite advertise the correct LAN host for HMR (don't force localhost)
    hmr: {
      protocol: 'ws',
      clientPort: 5173,
    },
    middlewareMode: false,
    proxy: {
      // Optional Urban Reality backend (OpenAQ / Overpass / auth / …).
      // When :5000 is down, do NOT surface HTTP 500 for optional env enrichment —
      // AQI forecasting uses `/aqi-api` and must remain unaffected.
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path,
        configure: (proxy) => {
          proxy.on('error', (err, req, res) => {
            const url = String(req?.url || '');
            const canWrite =
              res &&
              typeof res.writeHead === 'function' &&
              typeof res.end === 'function' &&
              !res.headersSent &&
              !res.writableEnded;

            if (!canWrite) {
              console.warn('[vite] /api proxy error (no response writable):', err?.code || err?.message);
              return;
            }

            if (url.includes('/openaq/locations')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  provider: 'openaq',
                  results: [],
                  fallback: true,
                  error: 'optional OpenAQ backend unavailable',
                  detail: err?.code || err?.message || 'proxy_error',
                }),
              );
              return;
            }

            if (url.includes('/environment/overpass')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  elements: [],
                  fallback: true,
                  error: 'optional Overpass backend unavailable',
                  detail: err?.code || err?.message || 'proxy_error',
                }),
              );
              return;
            }

            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: 'Urban Reality backend unavailable',
                detail: err?.code || err?.message || 'proxy_error',
              }),
            );
          });
        },
      },
      // Delhi NCR AQI Forecasting API (SIH) — same-origin to avoid CORS
      '/aqi-api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false,
        // Cold LightGBM station-card can take 30–60s on first hit.
        timeout: 180000,
        proxyTimeout: 180000,
        rewrite: (path) => path.replace(/^\/aqi-api/, ''),
      },
      // Grounded Gemini decision-support (server-side API key on :3001)
      '/gemini-api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        secure: false,
        timeout: 60000,
        proxyTimeout: 60000,
        rewrite: (path) => path.replace(/^\/gemini-api/, ''),
      },
    },
  },
  build: {
    target: 'esnext',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          'maplibre': ['maplibre-gl'],
          'deck': ['@deck.gl/core', '@deck.gl/layers', '@deck.gl/mapbox', 'h3-js'],
          'vendor': ['react', 'react-dom'],
          'ui': ['framer-motion'],
          'charts': ['recharts']
        }
      }
    },
    chunkSizeWarningLimit: 600,
    reportCompressedSize: false,
    cssCodeSplit: true
  },
  optimize: {
    esbuildOptions: {
      target: 'esnext'
    }
  }
});
