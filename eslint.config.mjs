import js from "@eslint/js";
import globals from "globals";
export default [
  {
    ignores: [
      "leaflet.js",
      "astronomy.js",
      "app.js",
      "dist/**",
      "src/routeTree.gen.ts",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.jsx"],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: { globals: { ...globals.browser, L: "readonly" } },
  },
  {
    files: ["**/*.cjs", "eslint.config.mjs", "**/*.test.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      "prefer-const": "error",
      "no-implicit-coercion": ["error", { allow: ["+", "!!"] }],
      "no-shadow": "error",
      "no-return-assign": "error",
      "no-unused-vars": ["error", { args: "all", argsIgnorePattern: "^_" }],
      "no-throw-literal": "error",
      "no-useless-return": "error",
      "no-unneeded-ternary": "error",
      "no-unsafe-optional-chaining": "error",
      "object-shorthand": "error",
      radix: "error",
      curly: ["error", "all"],
    },
  },
];
