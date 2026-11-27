export const OWNER_URL =
  process.env.TEST_API_DATABASE_URL_OWNER ??
  "postgresql://postgres:postgres@localhost:5432/storyforge_test_api";
export const APP_URL =
  process.env.TEST_API_DATABASE_URL_APP ??
  "postgresql://storyforge_app:storyforge_app_dev@localhost:5432/storyforge_test_api";
export const REDIS_URL = process.env.TEST_API_REDIS_URL ?? "redis://localhost:6379/13";
