// Runs the end-to-end tests one run at a time on this computer: `pnpm test:e2e` is
// `node e2e/lock.ts test:e2e:run`, which runs that package script while it holds the lock. Every
// checkout's tests start servers on the same ports (and browsers that compete for the same CPU), so two
// runs at once fail each other in ways that look like real bugs. The lock is a folder, created when a run
// starts (creating a folder is atomic) and removed when it ends, even when it fails or is stopped.
//
// - Another run holds it: this one waits for it (up to E2E_LOCK_WAIT_MINUTES, 60 by default), and says
//   who holds it.
// - The holder writes who it is in the folder (`owner-<pid>@<host>.json`: its process, computer, start
//   time and command). A run that was killed outright can't remove the lock; the next one sees its
//   process is gone on this computer and clears it, saying so. A lock that doesn't say who holds it (a
//   shell script's `mkdir`) is never cleared by anyone but its owner.
// - Where: E2E_LOCK, or, on a computer with Itaca's projects in ~/Repos/itaca-technologies, the lock every
//   Itaca project's tests on it share (`.e2e-lock` there), or one in the system's temporary folder.
// - Not taken in CI (each job has its own machine) or with E2E_LOCK=none (the caller already holds it).
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Owner = { pid: number; host: string; started: string; what: string };
type TakeOptions = {
  lock: string;
  /** What this run is, for whoever waits for it: "pnpm test:e2e in /path". */
  what: string;
  waitMinutes?: number;
  /** Something else to wait for before taking it, checked on each try: what it is ("ports 3000 to be free"), or nothing when ready. */
  blocked?: () => string | undefined;
  log?: (message: string) => void;
};

/** The lock this computer's runs share. */
export function defaultLock(): string {
  const fleet = path.join(homedir(), "Repos", "itaca-technologies");
  return existsSync(fleet) ? path.join(fleet, ".e2e-lock") : path.join(tmpdir(), "itaca-e2e-lock");
}

function owners(lock: string): { file: string; owner: Owner }[] {
  let names: string[];
  try {
    names = readdirSync(lock);
  } catch {
    return [];
  }
  return names.flatMap((file) => {
    if (!file.startsWith("owner-")) return [];
    try {
      return [{ file, owner: JSON.parse(readFileSync(path.join(lock, file), "utf8")) as Owner }];
    } catch {
      return [];
    }
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists, it's someone else's.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const describe = ({ pid, what, started }: Owner) => `pid ${pid}, ${what}, since ${started}`;

/**
 * Waits for the lock, takes it, and returns what releases it (safe to call more than once). Waiting
 * sleeps without blocking, so Ctrl-C or a kill stops a run that's still waiting.
 */
export async function takeLock({
  lock,
  what,
  waitMinutes = 60,
  blocked,
  log = console.log,
}: TakeOptions): Promise<() => void> {
  const deadline = Date.now() + waitMinutes * 60_000;
  let told = false;
  for (;;) {
    const waitingFor = blocked?.();
    if (!waitingFor) {
      try {
        mkdirSync(lock);
        const owner: Owner = {
          pid: process.pid,
          host: hostname(),
          started: new Date().toISOString(),
          what,
        };
        const file = path.join(lock, `owner-${owner.pid}@${owner.host}.json`);
        writeFileSync(file, `${JSON.stringify(owner)}\n`);
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          rmSync(file, { force: true });
          try {
            rmdirSync(lock);
          } catch {
            // Already gone: nothing to release.
          }
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      // Held. By a run on this computer whose process is gone (killed before it could release it)? Then
      // it's nobody's: clear it. Removing only its owner's file first means the folder is removed only if
      // nothing else is in it, so a run that took the lock meanwhile keeps it.
      const found = owners(lock);
      const dead =
        found.length === 1 && found[0].owner.host === hostname() && !alive(found[0].owner.pid)
          ? found[0]
          : undefined;
      if (dead) {
        log(
          `Cleared the end-to-end lock (${lock}) left by a run that was stopped (${describe(dead.owner)}).`,
        );
        rmSync(path.join(lock, dead.file), { force: true });
        try {
          rmdirSync(lock);
        } catch {
          // Someone else got there first.
        }
        continue;
      }
    }
    const holder = owners(lock)[0]?.owner;
    const why =
      waitingFor ??
      `the end-to-end lock (${lock}), held by ${holder ? describe(holder) : "a run that doesn't say who (a script's mkdir)"}`;
    if (Date.now() > deadline) {
      throw new Error(
        `Waited ${waitMinutes} min for ${why}.` +
          (waitingFor
            ? ""
            : ` If no tests are running on this computer, a stopped run left the lock behind: rm -r "${lock}"`),
      );
    }
    if (!told) log(`Waiting for ${why}…`);
    told = true;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

// `node e2e/lock.ts <package script> [args…]`: runs the script with the lock held.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [script, ...args] = process.argv.slice(2);
  if (!script) {
    console.error("Usage: node e2e/lock.ts <package script> [args…]");
    process.exit(2);
  }
  // The pnpm that runs `pnpm test:e2e` (its own executable, or its .js file run with Node), started
  // without a shell.
  const pnpm = process.env.npm_execpath;
  const [command, prefix]: [string, string[]] = !pnpm
    ? ["pnpm", []]
    : /\.[cm]?js$/.test(pnpm)
      ? [process.execPath, [pnpm]]
      : [pnpm, []];

  let release = () => {};
  let child: ReturnType<typeof spawn> | undefined = undefined;
  process.on("exit", () => release());
  // Before the lock is taken, not after: a stop between taking it and starting the tests would otherwise
  // end the process with the lock held. Ctrl-C reaches the tests too: wait for them to stop, then
  // release. A kill is passed on to them. Before the tests start, both stop this run (and release).
  process.on("SIGINT", () => {
    if (!child) process.exit(130);
  });
  process.on("SIGTERM", () => {
    if (child) child.kill("SIGTERM");
    else process.exit(143);
  });
  if (!process.env.CI && process.env.E2E_LOCK !== "none") {
    try {
      release = await takeLock({
        lock: process.env.E2E_LOCK || defaultLock(),
        what: `pnpm ${script} in ${process.cwd()}`,
        waitMinutes: Number(process.env.E2E_LOCK_WAIT_MINUTES ?? 60),
      });
    } catch (error) {
      console.error((error as Error).message);
      process.exit(1);
    }
  }

  child = spawn(command, [...prefix, "run", script, ...args], { stdio: "inherit" });
  child.on("error", (error) => {
    console.error(error.message);
    release();
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    release();
    process.exit(code ?? (signal ? 1 : 0));
  });
}
