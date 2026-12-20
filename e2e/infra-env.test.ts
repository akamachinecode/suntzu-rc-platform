// Checks that every container gets the environment variables its app needs to start (part of
// `pnpm test`). An app validates its variables at startup (`env.ts`) and refuses to start without a
// required one, and nothing else notices before the deploy: the container just keeps restarting.
//
// For each service in infra/ (a `module "<name>"` with `source = "./modules/service"`), it reads the
// app's env.ts (`apps/<name>/src/env.ts`, `apps/<name>/src/lib/env.ts`, or `src/lib/env.ts` in a
// one-app project) and fails when a required variable isn't in the service's `environment` or
// `secrets`, nor set with `ENV` in the app's Dockerfile. Required means:
// - no `.default(…)` and not `.optional()`: `DATABASE_URL: z.url()`;
// - or a default that only works on a laptop, marked with a comment that says "Required in
//   production" just above it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const infra = path.join(root, "infra");

type Service = { name: string; file: string; provided: Set<string> };

/** The `module` blocks that run a container, with the variable names they pass to it. */
function services(): Service[] {
  if (!existsSync(infra)) return [];
  return readdirSync(infra)
    .filter((name) => name.endsWith(".tf"))
    .flatMap((name) => {
      const source = readFileSync(path.join(infra, name), "utf8");
      return [...source.matchAll(/^module "([\w-]+)" \{/gm)].flatMap((match) => {
        const body = block(source, match.index + match[0].length - 1);
        if (!/^\s*source\s*=\s*"\.\/modules\/service"/m.test(body)) return [];
        const provided = new Set<string>();
        for (const map of ["environment", "secrets"]) {
          const at = new RegExp(`^  ${map}\\s*=\\s*`, "m").exec(body);
          if (!at) continue;
          const start = at.index + at[0].length;
          if (body[start] !== "{") {
            throw new Error(
              `infra/${name}, module "${match[1]}": write \`${map}\` as a map ({ NAME = value }) so this test can read it.`,
            );
          }
          for (const [, key] of block(body, start).matchAll(/^\s*"?([A-Za-z_][\w]*)"?\s*=/gm))
            provided.add(key);
        }
        return [{ name: match[1], file: `infra/${name}`, provided }];
      });
    });
}

/** The text between the brace at `open` and the one that closes it. */
function block(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** The variables an env.ts requires: the keys of its `z.object({ … })`. */
function required(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let schema: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node) => {
    if (
      !schema &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "object" &&
      node.expression.expression.getText(source) === "z" &&
      node.arguments[0] &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      schema = node.arguments[0];
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!schema) throw new Error(`${path.relative(root, file)}: no z.object({ … }) schema found.`);
  return schema.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property)) return [];
    const name = property.name.getText(source).replace(/^["']|["']$/g, "");
    const value = property.initializer.getText(source);
    const comments = (ts.getLeadingCommentRanges(source.text, property.pos) ?? [])
      .map((c) => source.text.slice(c.pos, c.end))
      .join("\n");
    const optional = /\.(default|optional|nullish|catch)\(/.test(value);
    return !optional || /required in production/i.test(comments) ? [name] : [];
  });
}

/** Where a service's app keeps its env.ts and Dockerfile. */
function appOf(service: string): { env?: string; dockerfile?: string } {
  const dirs = existsSync(path.join(root, "apps")) ? [path.join(root, "apps", service)] : [root];
  for (const dir of dirs) {
    const env = ["src/env.ts", "src/lib/env.ts"]
      .map((f) => path.join(dir, f))
      .find((f) => existsSync(f));
    const dockerfile = path.join(dir, "Dockerfile");
    if (env) return { env, dockerfile: existsSync(dockerfile) ? dockerfile : undefined };
  }
  return {};
}

const found = services();

test("every container gets the environment variables its app requires", () => {
  const missing: string[] = [];
  for (const service of found) {
    const { env, dockerfile } = appOf(service.name);
    if (!env) continue; // a container without an env.ts of ours (a collector, a third-party image)
    const baked = new Set(
      dockerfile
        ? [...readFileSync(dockerfile, "utf8").matchAll(/^ENV\s+([A-Za-z_]\w*)[=\s]/gm)].map(
            (m) => m[1],
          )
        : [],
    );
    for (const name of required(env)) {
      if (!service.provided.has(name) && !baked.has(name)) {
        missing.push(
          `${name}: required by ${path.relative(root, env)}, not passed by module "${service.name}" in ${service.file} (environment, or secrets for a value from SSM Parameter Store; docs/DEPLOY.md)`,
        );
      }
    }
  }
  expect(missing, "the app would refuse to start in AWS").toEqual([]);
});
