-- Runs once when the local Postgres volume is created.
-- storyforge_app is the runtime role: it has no BYPASSRLS, so row-level security always applies.
-- Migrations (packages/db) create the role too if it is missing, grant privileges and enable RLS.
-- The password below is for the local Docker stack only.
CREATE ROLE storyforge_app LOGIN PASSWORD 'storyforge_app_dev' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE storyforge_test;
CREATE DATABASE storyforge_test_api;
