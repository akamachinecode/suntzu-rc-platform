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
    // The agents' files, and Claude Code's worktrees (other checkouts of this repository, each linted on its own).
    ".claude/**",
  ]),
  // Accessibility in JSX (alt text, labels, keyboard support, valid ARIA), as errors. The plugin is
  // registered by eslint-config-next, which only turns on a few of its rules, as warnings.
  // Pages are also checked in a browser by the end-to-end tests (docs/ACCESSIBILITY.md).
  { name: "accessibility", files: ["**/*.{jsx,tsx}"], rules: jsxA11y.flatConfigs.strict.rules },
  // An IntersectionObserver callback that reads only its first entry keeps a stale state when the browser
  // hands over several at once: use useOnScreen (src/hooks/use-on-screen.ts), which reads the newest.
  {
    name: "intersection-observer",
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(NewExpression[callee.name='IntersectionObserver'], NewExpression[callee.property.name='IntersectionObserver']) > :function > ArrayPattern",
          message:
            "Don't read only the first entry (`([entry]) =>`): the browser can hand over several at once and the first is the oldest. Use useOnScreen from src/hooks/use-on-screen.ts, or read entries.at(-1).",
        },
      ],
    },
  },
]);
