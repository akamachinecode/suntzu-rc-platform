// Runs before the end-to-end tests (`pnpm test:e2e`): the servers they start (e2e/playwright.config.ts,
// `webServer`) need their ports free. Something already answering there is usually another checkout's
// server, or this one's `pnpm dev`, and the tests would run against it without anyone noticing, so they
// stop here and say which port.
import { registerHooks } from "node:module";
import net from "node:net";
import type { PlaywrightTestConfig } from "@playwright/test";

// Node runs this file and the config as they are, but Playwright, which also reads the config, follows an
// import without its extension (`import { DATABASE } from "./local-db"`, as the tests import their
// helpers), and Node alone doesn't: a config that imports a local helper that way would stop every run
// here, before any test. So this process resolves a relative import the way Playwright does: `<path>.ts`
// or `<path>/index.ts` when `<path>` isn't a file, and `.ts` for `.js`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!/^\.\.?\//.test(specifier)) throw error;
      const candidates = specifier.endsWith(".js")
        ? [specifier.replace(/\.js$/, ".ts")]
        : [`${specifier}.ts`, `${specifier}/index.ts`];
      for (const candidate of candidates) {
        try {
          return nextResolve(candidate, context);
        } catch {
          // Not this one: the next.
        }
      }
      throw error;
    }
  },
});

// The import needs its .ts extension, which some tsconfigs refuse in a static import: a dynamic one
// through a variable reads the same file.
const configFile = "./playwright.config.ts";
const { default: config } = (await import(configFile)) as { default: PlaywrightTestConfig };

function answers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

if (!process.env.E2E_REUSE_SERVER) {
  const busy: string[] = [];
  for (const server of [config.webServer ?? []].flat()) {
    const url = new URL(server.url ?? `http://localhost:${server.port}`);
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    if ((await answers(port, "127.0.0.1")) || (await answers(port, "::1")))
      busy.push(`${url.origin} (port ${port})`);
  }
  if (busy.length) {
    console.error(
      `Something is already running on ${busy.join(", ")}: another checkout's server, or this one's \`pnpm dev\`. ` +
        "Stop it and run the tests again. If it really is this checkout's own production build, `E2E_REUSE_SERVER=1 pnpm test:e2e` uses it as it is. " +
        'Several checkouts at once: see AGENTS.md, "Several checkouts at once".',
    );
    process.exit(1);
  }
}
