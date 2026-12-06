import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Built files go inside the Python package so `jiurecall serve` can serve them.
// Everything is bundled locally (fonts included): the server's CSP allows no third-party hosts.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  // assetsInlineLimit 0: small font subsets must stay files, the CSP blocks data: fonts.
  build: { outDir: "../src/jiurecall/server/webui", emptyOutDir: true, chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8730" } },
});
