import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier/flat";
import globals from "globals";

export default defineConfig([
  globalIgnores(["dist", "node_modules", "public/**/*.d.ts"]),

  {
    files: ["public/**/*.js"],
    extends: [js.configs.recommended, prettier],
    // Chromium 69 (Navico displays) cannot parse newer syntax.
    languageOptions: { ecmaVersion: 2019, globals: globals.browser },
  },

  {
    files: ["*.js", "*.ts"],
    extends: [js.configs.recommended, tseslint.configs.recommended, prettier],
    languageOptions: {
      parser: tseslint.parser,
      globals: globals.node,
    },
  },

  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    extends: [
      js.configs.recommended,
      // Type-checked tier: the tracker is async-heavy (camera I/O, timers), and
      // an unawaited promise in a control loop is exactly the failure to catch.
      tseslint.configs.recommendedTypeChecked,
      prettier,
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: ["./tsconfig.test.json"],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.node,
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },

  {
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/unbound-method": "off",
    },
  },
]);
