import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  base: "./",
  build: { outDir: "dist/renderer", assetsInlineLimit: 0 },
  plugins: [react()],
});
