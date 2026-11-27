/** Integration tests run against the local Docker stack (pnpm infra:up) or CI service containers. */
export const TEST_OWNER_URL =
  process.env.TEST_DATABASE_URL_OWNER ??
  "postgresql://postgres:postgres@localhost:5432/storyforge_test";
export const TEST_APP_URL =
  process.env.TEST_DATABASE_URL_APP ??
  "postgresql://storyforge_app:storyforge_app_dev@localhost:5432/storyforge_test";
