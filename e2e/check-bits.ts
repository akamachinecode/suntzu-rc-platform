// Checks that every bit is documented and tested (part of `pnpm check`):
// - each docs/bits/<id>.md has a row in the catalog (docs/bits/README.md);
// - its "Screen:" field names the pages a person uses it on (`/notes`, `/notes/[id]`), or says
//   `none — <reason>` (an API, a webhook, a scheduled job);
// - its "Test:" field names test files that exist and mention the bit's id;
// - a bit with a screen is tested in a browser: one of its `.e2e.ts` files opens the screen and checks
//   accessibility with `expectAccessible(page)` (e2e/a11y.ts). A bit without a screen can be tested
//   through its API, and its `.e2e.ts` says `// a11y: none — <reason>` when it opens no page;
// - each `test.describe("<id>")` in e2e/ and each `@Bit("<id>")` in the code has a bit doc;
// - each `.e2e.ts` takes `test` from e2e/fixtures.ts, which fails a test when its page throws an error;
// - each route of a NestJS controller (`@Get()`, `@Post()`…) names its bit with `@Bit("<id>")`, or
//   says why it has none with a `// bit: none — <reason>` comment above it (a health check).
//
// Bits that were already `manual:`, or had no browser test, and routes that had no `@Bit()` when a
// stack upgrade brought these rules are recorded in e2e/bits-baseline.json (docs/bits/README.md,
// "Known problems"): those don't fail, a new one does, and so does fixing one without running
// `pnpm baseline:prune`, so the list only shrinks. Run it alone with `pnpm check:bits`.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What can be on the known problems list, worst first. */
const KINDS = ["manual", "no-browser-test", "no-a11y-check"] as const;
type Kind = (typeof KINDS)[number];
const EXPLAIN: Record<Kind, string> = {
  manual: 'is tested by hand ("manual:"): write its end-to-end test',
  "no-browser-test":
    'has a screen but no browser test: name its `e2e/<id>.e2e.ts` in "Test:", one that opens the screen',
  "no-a11y-check":
    "has a screen but its end-to-end test doesn't check accessibility: call expectAccessible(page) after each screen and state",
};

const root = path.resolve(import.meta.dirname, "..");
const bitsDir = path.join(root, "docs", "bits");
const baselineFile = path.join(import.meta.dirname, "bits-baseline.json");
const errors: string[] = [];
const notes: string[] = [];
const problems: Record<string, Kind> = {};

const docs = readdirSync(bitsDir)
  .filter((name) => name.endsWith(".md") && name !== "README.md" && !name.startsWith("_"))
  .map((name) => name.slice(0, -".md".length));
const catalog = readFileSync(path.join(bitsDir, "README.md"), "utf8");
// A doc's "- **Name:** value" line (the first one). Plain string matching: Semgrep flags a RegExp built from a variable.
const field = (source: string, name: string) => {
  const prefix = `- **${name}:**`;
  return source
    .split("\n")
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
};

for (const id of docs) {
  const doc = `docs/bits/${id}.md`;
  const source = readFileSync(path.join(root, doc), "utf8");
  if (!catalog.includes(`(./${id}.md)`))
    errors.push(`${doc}: no row in the catalog (docs/bits/README.md).`);

  const screen = field(source, "Screen");
  // Undefined until the doc says it: the screen rules wait for a valid "Screen:" line.
  let hasScreen: boolean | undefined;
  if (!screen) {
    errors.push(
      `${doc}: missing the "- **Screen:**" line: the pages it's used on (\`/notes\`) or "none — <reason>".`,
    );
  } else if (/^none\b/i.test(screen)) {
    hasScreen = false;
    if (!/^none — \S/.test(screen))
      errors.push(
        `${doc}: "Screen: none" needs a reason: "none — <reason>" (for example "none — API only").`,
      );
  } else if ([...screen.matchAll(/`([^`]+)`/g)].some((match) => match[1].startsWith("/"))) {
    hasScreen = true;
  } else {
    errors.push(
      `${doc}: "Screen:" must name the pages in backticks (\`/notes\`, \`/notes/[id]\`) or say "none — <reason>".`,
    );
  }

  const test = field(source, "Test");
  if (!test) {
    errors.push(`${doc}: missing the "- **Test:**" line.`);
    continue;
  }
  if (/^manual:/i.test(test)) {
    problems[id] = "manual";
    continue;
  }
  const files = [...test.matchAll(/`([^`]+\.(?:ts|tsx))`/g)].map((match) => match[1]);
  if (!files.length) {
    errors.push(`${doc}: "Test:" must name the test file (\`e2e/${id}.e2e.ts\`).`);
    continue;
  }
  const browserTests: { file: string; checks: boolean; optOut?: string }[] = [];
  for (const file of files) {
    const full = path.join(root, file);
    if (!existsSync(full)) {
      errors.push(`${doc}: test file ${file} doesn't exist.`);
      continue;
    }
    const code = readFileSync(full, "utf8");
    if (!code.includes(id))
      errors.push(`${file} doesn't mention "${id}" (use test.describe("${id}", …)).`);
    if (/\.e2e\.ts$/.test(file)) {
      browserTests.push({
        file,
        checks: code.includes("expectAccessible("),
        optOut: code.match(/^\/\/ a11y: none — (.+)$/m)?.[1],
      });
    }
  }
  if (hasScreen === undefined) continue;
  if (hasScreen) {
    // A bit with a screen: at least one of its end-to-end tests opens it and checks accessibility.
    // `// a11y: none` doesn't excuse it: that's for bits with no screen.
    if (!browserTests.length) problems[id] = "no-browser-test";
    else if (!browserTests.some((t) => t.checks)) problems[id] = "no-a11y-check";
    else {
      for (const t of browserTests.filter((t) => !t.checks && !t.optOut)) {
        errors.push(
          `${t.file} doesn't check accessibility: call expectAccessible(page) after each screen and state (see docs/ACCESSIBILITY.md).`,
        );
      }
    }
  } else {
    for (const t of browserTests) {
      if (t.checks) continue;
      if (t.optOut) notes.push(`${id} has no screen and no accessibility check: ${t.optOut}`);
      else
        errors.push(
          `${t.file} doesn't check accessibility: call expectAccessible(page), or say why it opens no page with "// a11y: none — <reason>".`,
        );
    }
  }
}

// Bits named in tests and in the code must be documented too.
const SKIP = new Set([
  "node_modules",
  "dist",
  ".next",
  ".astro",
  "test-results",
  "playwright-report",
  "coverage",
]);
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith(".")) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}
const named = [
  ...sourceFiles(path.join(root, "e2e")).map((file) => ({
    file,
    pattern: /test\.describe\("([a-z0-9-]+\.[a-z0-9.-]+)"/g,
  })),
  ...["src", "apps"]
    .flatMap((dir) => sourceFiles(path.join(root, dir)))
    .map((file) => ({ file, pattern: /@Bit\("([^"]+)"\)/g })),
];
for (const { file, pattern } of named) {
  for (const [, id] of readFileSync(file, "utf8").matchAll(pattern)) {
    if (!docs.includes(id))
      errors.push(
        `${path.relative(root, file)} names bit "${id}", which has no docs/bits/${id}.md.`,
      );
  }
}

// Every end-to-end test takes `test` from e2e/fixtures.ts, so an error a page throws fails it.
for (const file of sourceFiles(path.join(root, "e2e")).filter((name) => name.endsWith(".e2e.ts"))) {
  for (const [, names] of readFileSync(file, "utf8").matchAll(
    /import\s*\{([^}]*)\}\s*from\s*["']@playwright\/test["']/g,
  )) {
    if (names.split(",").some((name) => /^test\b/.test(name.trim()))) {
      errors.push(
        `${path.relative(root, file)} takes \`test\` from "@playwright/test": import it from "./fixtures" (e2e/fixtures.ts), so an error the page throws fails the test.`,
      );
    }
  }
}

// Every route of a NestJS controller names its bit, one by one: a controller with one @Bit() and
// five routes has four without. Read with TypeScript's parser (in every project), only where there
// are controllers.
const routes: { route: string; file: string }[] = [];
const controllers = ["src", "apps"]
  .flatMap((dir) => sourceFiles(path.join(root, dir)))
  .filter((file) => readFileSync(file, "utf8").includes("@Controller("));
if (controllers.length) {
  const ts = (await import("typescript")).default;
  const METHODS: Record<string, string> = {
    Get: "GET",
    Post: "POST",
    Put: "PUT",
    Patch: "PATCH",
    Delete: "DELETE",
    All: "ALL",
    Options: "OPTIONS",
    Head: "HEAD",
    Search: "SEARCH",
    Sse: "GET",
  };
  const decorators = (node: import("typescript").Node) =>
    (ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []).flatMap((d) =>
      ts.isCallExpression(d.expression) && ts.isIdentifier(d.expression.expression)
        ? [{ name: d.expression.expression.text, args: d.expression.arguments }]
        : [],
    );
  // The path a decorator names: "notes", ["a", "b"] (the first), { path: "notes" }, or nothing.
  const pathOf = (
    args: import("typescript").NodeArray<import("typescript").Expression> | undefined,
  ): string => {
    let arg = args?.[0];
    if (arg && ts.isArrayLiteralExpression(arg)) arg = arg.elements[0];
    if (arg && ts.isObjectLiteralExpression(arg)) {
      const prop = arg.properties.find(
        (p) => ts.isPropertyAssignment(p) && p.name.getText() === "path",
      );
      arg = prop && ts.isPropertyAssignment(prop) ? prop.initializer : undefined;
    }
    return arg && ts.isStringLiteralLike(arg) ? arg.text : arg ? arg.getText() : "";
  };
  for (const file of controllers) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: import("typescript").Node) => {
      if (ts.isClassDeclaration(node)) {
        const controller = decorators(node).find((d) => d.name === "Controller");
        if (controller) {
          const prefix = pathOf(controller.args);
          for (const member of node.members) {
            if (!ts.isMethodDeclaration(member)) continue;
            const found = decorators(member);
            const http = found.find((d) => d.name in METHODS);
            if (!http) continue;
            const where = `/${[prefix, pathOf(http.args)]
              .flatMap((p) => p.split("/"))
              .filter(Boolean)
              .join("/")}`;
            const route = `${METHODS[http.name]} ${where}`;
            const bit = found.find((d) => d.name === "Bit");
            const none = member.getFullText().match(/\/\/ bit: none — (.+)$/m)?.[1];
            if (bit) continue; // its id is checked above with every other @Bit()
            if (none) notes.push(`${route} has no bit: ${none}`);
            else routes.push({ route, file: path.relative(root, file) });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

// Known problems. `pnpm baseline:record` and `pnpm baseline:prune` (e2e/baseline.ts) collect what's
// found here instead of failing on it.
if (process.env.BITS_BASELINE && process.env.BITS_OBSERVED) {
  writeFileSync(
    process.env.BITS_OBSERVED,
    `${JSON.stringify({ bits: problems, routes: routes.map((r) => r.route) })}\n`,
  );
} else {
  const list = existsSync(baselineFile)
    ? (JSON.parse(readFileSync(baselineFile, "utf8")) as {
        bits?: Record<string, Kind>;
        routes?: string[];
      })
    : {};
  const known = list.bits ?? {};
  const knownRoutes = new Set(list.routes ?? []);
  for (const { route, file } of routes) {
    if (!knownRoutes.has(route))
      errors.push(
        `${file}: ${route} doesn't name its bit: add @Bit("<area>.<action>") (with its doc in docs/bits/), or "// bit: none — <reason>" above it.`,
      );
  }
  const fixedRoutes = [...knownRoutes].filter((route) => !routes.some((r) => r.route === route));
  if (fixedRoutes.length) {
    errors.push(
      `Known problems fixed, well done: run \`pnpm baseline:prune\` to take them off e2e/bits-baseline.json: ${fixedRoutes.join(", ")}.`,
    );
  }
  if (knownRoutes.size)
    notes.push(
      `known problems (e2e/bits-baseline.json): ${knownRoutes.size} route(s) without @Bit(). Name their bits and run \`pnpm baseline:prune\`.`,
    );
  const rank = (kind: Kind | undefined) => (kind ? KINDS.length - KINDS.indexOf(kind) : 0);
  for (const [id, kind] of Object.entries(problems)) {
    if (rank(kind) > rank(known[id])) errors.push(`${id} ${EXPLAIN[kind]}.`);
  }
  const better = Object.entries(known)
    .filter(([id, kind]) => rank(problems[id]) < rank(kind))
    .map(([id, kind]) => `${id} (${kind} → ${problems[id] ?? "fixed"})`);
  if (better.length) {
    errors.push(
      `Known problems fixed, well done: run \`pnpm baseline:prune\` to take them off e2e/bits-baseline.json: ${better.join(", ")}.`,
    );
  }
  const counts = KINDS.map(
    (kind) => [kind, Object.values(known).filter((k) => k === kind).length] as const,
  ).filter(([, n]) => n);
  if (counts.length) {
    notes.push(
      `known problems (e2e/bits-baseline.json): ${counts.map(([kind, n]) => `${n} ${kind}`).join(", ")}. Fix them and run \`pnpm baseline:prune\`.`,
    );
  }
}

for (const note of notes) console.log(`note: ${note}`);
if (errors.length) {
  console.error(`Bits check failed:\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  console.error(
    "Every bit needs a doc in docs/bits/, a row in its catalog and a test; a bit with a screen, a browser test. See docs/bits/README.md.",
  );
  process.exit(1);
}
console.log(`Bits check passed: ${docs.length} bit(s) documented and tested.`);
