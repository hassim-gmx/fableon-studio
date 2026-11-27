import { defineConfig } from "tsup";

// Self-contained bundle: workspace packages and pure-JS dependencies are inlined. Packages with
// native code, worker threads or runtime file loading stay external and ship in node_modules.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Inline everything except packages that need their own files at runtime.
  noExternal: [
    /^(?!@temporalio\/|@swc\/|@sentry\/|pino$|pdfjs-dist|sharp|satori|@resvg\/|@fontsource\/|pg-native$).*/,
  ],
  external: [
    /^@temporalio\//,
    /^@swc\//,
    /^@sentry\//,
    "pino",
    /^pdfjs-dist/,
    "sharp",
    "satori",
    /^@resvg\//,
    /^@fontsource\//,
    "pg-native",
  ],
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
});
