import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: { "/api": "http://localhost:8080" }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/scheduler/")) return "vendor-react";
          if (id.includes("/lucide-react/")) return "vendor-icons";
          if (id.includes("/@supabase/")) return "vendor-supabase";
          if (id.includes("/ethers/") || id.includes("/@noble/") || id.includes("/@adraffy/")) return "vendor-crypto";
          if (id.includes("/pdf-lib/")) return "vendor-pdf";
          if (id.includes("/exceljs/")) return "vendor-exceljs";
          if (id.includes("/qrcode/")) return "vendor-qrcode";
          return "vendor";
        }
      }
    }
  }
});
