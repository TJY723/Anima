import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built files go inside the Python package so `jiurecall serve` can serve them.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "../src/jiurecall/server/webui", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8730" } },
});
