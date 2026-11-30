import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: ".",
  server: { port: 5173 },
  build: {
    outDir: "dist",
    // dist/ also holds the runtime bundles (build:runtime) and Rust
    // outputs; never wipe it.
    emptyOutDir: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        baby: fileURLToPath(new URL("./examples/baby/index.html", import.meta.url)),
        hello: fileURLToPath(new URL("./examples/hello/index.html", import.meta.url)),
      },
    },
  },
});
