import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

import { viteStaticCopy } from "vite-plugin-static-copy";

export default defineConfig(({ mode }) => ({
  plugins: [react(), viteStaticCopy({
    targets: [
      { src: "node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx", dest: "vad" },
      { src: "node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js", dest: "vad" },
      { src: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{mjs,wasm}", dest: "vad" },
    ],
  })],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: `http://localhost:${process.env.PORT || loadEnv(mode, process.cwd(), "PORT").PORT || 3001}`,
        ws: true,
      },
    },
  },
}));
