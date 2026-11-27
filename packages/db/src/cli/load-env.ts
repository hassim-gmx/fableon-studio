import { existsSync } from "node:fs";
import path from "node:path";

/** Load the repo-root .env for local CLI use. Deployed environments inject env directly. */
export function loadRootEnv(): void {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, ".env");
    if (existsSync(candidate) && existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
      process.loadEnvFile(candidate);
      return;
    }
    dir = path.dirname(dir);
  }
}
