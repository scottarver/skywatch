import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [tanstackStart({}), react()],
  ssr: { noExternal: true },
  build: { reportCompressedSize: false },
  environments: {
    client: {
      build: { rollupOptions: { output: { entryFileNames: "panel.js" } } },
    },
  },
});
