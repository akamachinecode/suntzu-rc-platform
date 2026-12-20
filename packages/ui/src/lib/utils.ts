// Merges class names, the later one winning: cn("p-2", big && "p-4") gives "p-4". It has to know the
// theme's own font sizes (each `--text-<name>` in the theme CSS, for example `--text-label`): it would
// take an unknown `text-label` for a colour and drop the colour next to it. `pnpm test` checks
// (e2e/cn.test.ts).
//
// The theme adds one size, `--text-display` (the big headings), so `cn` is made here with it in `text`.
// A new `--text-<name>` in the theme goes in the list too.
import { createCn } from "cn/config";

export const cn = createCn({ extend: { theme: { text: ["display"] } } });
