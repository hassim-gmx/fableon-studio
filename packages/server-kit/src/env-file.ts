import { existsSync } from "node:fs";
import path from "node:path";

/** Load the repo-root .env for local runs. Deployed environments inject env directly. */
export function loadRootEnv(): void {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, ".env");
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
      if (existsSync(candidate)) process.loadEnvFile(candidate);
      return;
    }
    dir = path.dirname(dir);
  }
}
