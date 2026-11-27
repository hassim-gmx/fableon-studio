import { defineConfig } from "drizzle-kit";

// drizzle-kit is used only to generate SQL from the schema. Migrations are applied by
// src/cli/migrate.ts with the owner connection (DATABASE_URL_UNPOOLED).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  strict: true,
  verbose: true,
});
