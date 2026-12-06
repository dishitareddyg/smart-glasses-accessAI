import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the dashboard can talk to the server directly (set
// VITE_PUBLIC_URL) or through this proxy when VITE_PUBLIC_URL is empty.  The
// proxy keeps local development same-origin, so the server's CORS setting does
// not need to change.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8000", changeOrigin: true },
      "/ws": { target: "ws://localhost:8000", ws: true },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
