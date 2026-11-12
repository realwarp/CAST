import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Dev server proxies /api to the local CAST server (default 127.0.0.1:4318)
 * so the SPA and API share one origin — no CORS, matching the local-first model.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5183,
    proxy: {
      "/api": {
        target: process.env.CAST_API_URL ?? "http://127.0.0.1:4318",
        changeOrigin: false,
      },
    },
  },
  build: {
    sourcemap: true,
  },
});
