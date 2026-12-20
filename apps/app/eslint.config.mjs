import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src/components/ui/**",
    // Vendored Anatomy kit (MIT, github.com/wheresryan22/anatomy) and the skill itself.
    "src/components/iso/**",
    ".claude/**",
  ]),
  // Accessibility in JSX (alt text, labels, keyboard support, valid ARIA), as errors. The plugin is
  // registered by eslint-config-next, which only turns on a few of its rules, as warnings.
  // Pages are also checked in a browser by the end-to-end tests (docs/ACCESSIBILITY.md).
  { name: "accessibility", files: ["**/*.{jsx,tsx}"], rules: jsxA11y.flatConfigs.strict.rules },
]);
