import { defineConfig } from "vitest/config";

// Rendering a board loads fonts and native image libraries on first use; allow for a busy CI box.
export default defineConfig({ test: { testTimeout: 30_000 } });
