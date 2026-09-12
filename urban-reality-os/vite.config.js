import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react({ fastRefresh: true })],
  server: {
    port: 5173,
    strictPort: true,
    hmr: { protocol: 'ws', host: 'localhost', port: 5173 },
    middlewareMode: false,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path,
      },
      // Delhi NCR AQI Forecasting API (SIH) — same-origin to avoid CORS
      '/aqi-api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/aqi-api/, ''),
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
