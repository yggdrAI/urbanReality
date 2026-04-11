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
      // Intel API (Express) — list before `/api` so this prefix wins
      '/api/city': {
        target: 'http://localhost:5002',
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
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
