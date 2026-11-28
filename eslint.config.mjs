// @ts-check
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.next-verify/**",
      "**/coverage/**",
      "**/next-env.d.ts",
      "packages/db/migrations/**",
      "docs/**",
      "modal/**",
      // k6 scripts run in k6's JavaScript runtime, not Node or TypeScript.
      "load/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: ["*.mjs", "*.config.ts", "apps/web/*.mjs"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true },
      ],
      "@typescript-eslint/no-confusing-void-expression": "off",
      "no-console": "error",
      eqeqeq: ["error", "always"],
      // Rule: every model call goes through packages/gateway. Nothing else may import the SDK.
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "openai", message: "Model calls go through @storyforge/gateway only." }],
          patterns: [
            { group: ["openai/*"], message: "Model calls go through @storyforge/gateway only." },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/gateway/**/*.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    // CLI scripts print a report to the terminal by design.
    files: ["scripts/**/*.ts", "packages/db/src/cli/**/*.ts"],
    rules: { "no-console": "off" },
  },
  {
    files: ["**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
);
