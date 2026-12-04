/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// `base: "./"` keeps the static build portable (GitHub Pages, any subpath, file server).
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 2000 },
  test: { environment: "node", testTimeout: 120_000 },
});
