import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The viewer inside a shared dashboard file (src/share/viewer.tsx): one script and one stylesheet,
// built into public/share so the app ships them and bi/share.ts can put them in the file.
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "public/share",
    emptyOutDir: true,
    copyPublicDir: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000, // fonts and pictures go into the file too
    lib: { entry: "src/share/viewer.tsx", formats: ["iife"], name: "FlowLabsShare", fileName: () => "viewer.js", cssFileName: "viewer" },
  },
});
