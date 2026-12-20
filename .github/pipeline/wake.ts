// Waking staging up on its next deploy (.github/workflows/deploy.yml, job "Deploy to staging"; docs/DEPLOY.md,
// "Staging asleep and awake"). sleep.ts put it to sleep; Terraform's apply brings back most of it by itself,
// because infra/ sets it: the containers (desired_count), alarm actions (actions_enabled, true unless set),
// the database's event subscription (enabled, true unless set) and Scheduler schedules (state, ENABLED unless
// set). What this script does is what Terraform doesn't:
//
//   node .github/pipeline/wake.ts database --project <name>
//   node .github/pipeline/wake.ts rules --project <name> < plan.json
//
// database (before Terraform, so migrations never run against a stopped database)
//   Starts staging's database when it's stopped (waiting first while it's stopping), and waits until it's
//   available: up to 30 minutes, AWS's own waiter (`aws rds wait db-instance-available`).
//   Finds it by its tags, Project and Stage=staging (infra/providers.tf), and refuses (exit 2) if what it
//   finds looks like production's. No database (a stack without one, or a staging never created): nothing.
//   Outputs: asleep, "true" when staging was asleep (its database stopped, or a service at 0 containers).
//
// rules (after Terraform's apply)
//   Reads `terraform show -json` of the plan just applied, on its standard input. An EventBridge rule's
//   `state` that infra/ doesn't set is left as it is by Terraform (the provider ignores it), so a scheduled
//   rule that sleep.ts turned off would stay off. This turns back on every scheduled rule of staging in the
//   plan whose configuration sets neither `state` nor `is_enabled` and that is off now. A rule whose
//   configuration sets them is Terraform's to decide, and stays as it says.
//
// Environment: AWS_REGION, and AWS credentials (staging's deploy role). Calls the AWS CLI, never a shell.
// Exit: 0; 2 when something found doesn't belong to staging; 1 on an error (AWS's API, a database that
// doesn't become available, a plan that can't be read).
import { readFileSync } from "node:fs";
import { command, env, parseArgs, setOutput, summary } from "./lib.ts";
import { AwsError, aws, databases, guard, projectName, services, tagged } from "./sleep.ts";

const MINUTE = 60 * 1000;

// --- database ---

export type DatabaseCalls = {
  /** The database's status now, or nothing when it's gone. */
  status: () => string | undefined;
  start: () => void;
  /** Waits until it's available; throws when AWS's waiter gives up. */
  waitAvailable: () => void;
  pause: (milliseconds: number) => void;
};

export type Woken = "awake" | "started" | "waited" | "gone";

/**
 * Brings a database to "available": nothing when it is; started when it's stopped (after waiting for a
 * "stopping" to end, up to `stopping` milliseconds); waited for when it's on its way (starting, modifying…).
 */
export function wakeDatabase(
  name: string,
  calls: DatabaseCalls,
  { stopping = 15 * MINUTE, poll = 20 * 1000 } = {},
): Woken {
  let status = calls.status();
  if (status === undefined) return "gone";
  if (status === "available") return "awake";
  for (let waited = 0; status === "stopping"; waited += poll) {
    if (waited >= stopping)
      throw new Error(
        `Staging's database ${name} is still stopping after ${Math.round(stopping / MINUTE)} minutes, so it can't be started. Run the deploy again in a few minutes.`,
      );
    calls.pause(poll);
    status = calls.status();
    if (status === undefined) return "gone";
  }
  let started = false;
  if (status === "stopped") {
    calls.start();
    started = true;
  }
  try {
    calls.waitAvailable();
  } catch (error) {
    const now = calls.status();
    throw new Error(
      `Staging's database ${name} didn't become available within AWS's 30 minutes (it's "${now ?? "gone"}"), so the deploy stops before Terraform and the migrations. Look at it in the RDS console (Events), then run the deploy again. ${(error as Error).message}`,
      { cause: error },
    );
  }
  return started ? "started" : "waited";
}

// --- rules ---

type PlannedResource = {
  address: string;
  mode?: string;
  type: string;
  values?: Record<string, unknown>;
};
type PlannedModule = { resources?: PlannedResource[]; child_modules?: PlannedModule[] };
type ConfigModule = {
  resources?: {
    address: string;
    type: string;
    mode?: string;
    expressions?: Record<string, unknown>;
  }[];
  module_calls?: Record<string, { module?: ConfigModule }>;
};
export type Plan = {
  planned_values?: { root_module?: PlannedModule };
  configuration?: { root_module?: ConfigModule };
};

/** A resource instance's address without its keys: `module.jobs["a"].aws_x.y[0]` → `module.jobs.aws_x.y`. */
export const configAddress = (address: string): string =>
  address.replace(/\[(?:"(?:[^"\\]|\\.)*"|\d+)\]/g, "");

/** Every resource block of the configuration, by its full address, with its expressions. */
function configured(
  module: ConfigModule | undefined,
  prefix = "",
  into = new Map<string, Record<string, unknown>>(),
): Map<string, Record<string, unknown>> {
  for (const resource of module?.resources ?? [])
    into.set(`${prefix}${resource.address}`, resource.expressions ?? {});
  for (const [name, call] of Object.entries(module?.module_calls ?? {}))
    configured(call.module, `${prefix}module.${name}.`, into);
  return into;
}

function planned(module: PlannedModule | undefined): PlannedResource[] {
  return [...(module?.resources ?? []), ...(module?.child_modules ?? []).flatMap(planned)];
}

export type Rule = { name: string; bus?: string; region: string; tags: Record<string, string> };

/** The scheduled rules of the plan whose state Terraform leaves as it is. `region`: where the provider's are. */
export function rulesToWake(plan: Plan, region: string): Rule[] {
  const config = configured(plan.configuration?.root_module);
  return planned(plan.planned_values?.root_module)
    .filter(
      (resource) =>
        resource.type === "aws_cloudwatch_event_rule" && (resource.mode ?? "managed") === "managed",
    )
    .filter((resource) => Boolean(resource.values?.schedule_expression))
    .filter((resource) => {
      const expressions = config.get(configAddress(resource.address)) ?? {};
      return !("state" in expressions) && !("is_enabled" in expressions);
    })
    .map((resource) => {
      const values = resource.values ?? {};
      const bus = String(values.event_bus_name ?? "default");
      return {
        name: String(values.name ?? ""),
        ...(bus && bus !== "default" ? { bus } : {}),
        region: String(values.region || region),
        tags: (values.tags_all ?? values.tags ?? {}) as Record<string, string>,
      };
    });
}

// --- The commands ---

function databaseCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["project"] });
  const project = projectName(options);
  const found = tagged(project, ["rds:db", "ecs:service"], env("AWS_REGION"));
  guard(found, project);
  const dbs = databases(found);
  const asleep =
    dbs.some((db) => ["stopped", "stopping", "starting"].includes(db.status)) ||
    services(found).some((service) => service.desired === 0);
  const lines: string[] = [];
  for (const db of dbs) {
    const began = Date.now();
    const status = () => {
      try {
        return aws<{ DBInstances: { DBInstanceStatus: string }[] }>(
          ["rds", "describe-db-instances", "--db-instance-identifier", db.name],
          db.region,
        ).DBInstances[0]?.DBInstanceStatus;
      } catch (error) {
        if (error instanceof AwsError && error.code === "DBInstanceNotFound") return undefined;
        throw error;
      }
    };
    const woken = wakeDatabase(db.name, {
      status,
      start: () =>
        aws(["rds", "start-db-instance", "--db-instance-identifier", db.name], db.region),
      waitAvailable: () =>
        aws(
          ["rds", "wait", "db-instance-available", "--db-instance-identifier", db.name],
          db.region,
        ),
      pause: (milliseconds) =>
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds),
    });
    const minutes = Math.max(1, Math.round((Date.now() - began) / MINUTE));
    if (woken === "started")
      lines.push(`- Database \`${db.name}\` started: available after about ${minutes} minute(s).`);
    if (woken === "waited")
      lines.push(
        `- Database \`${db.name}\` was "${db.status}": available after about ${minutes} minute(s).`,
      );
  }
  setOutput("asleep", String(asleep));
  if (asleep) {
    summary(
      [
        "### Staging was asleep: waking it up",
        ...lines,
        "- Terraform's apply below brings back the containers, the alarm actions, the database's event subscription and the schedules; the scheduled rules come back after it.",
      ].join("\n"),
    );
  }
}

function rulesCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["project"] });
  const project = projectName(options);
  let plan: Plan;
  try {
    plan = JSON.parse(readFileSync(0, "utf8")) as Plan;
  } catch (error) {
    throw new Error(
      `The plan (terraform show -json) can't be read from the standard input: ${(error as Error).message}`,
      { cause: error },
    );
  }
  if (!plan.planned_values || !plan.configuration)
    throw new Error(
      "That isn't a plan from `terraform show -json`: it has no planned_values or configuration.",
    );
  const rules = rulesToWake(plan, env("AWS_REGION"));
  guard(
    rules.map((rule) => ({ kind: "rule", name: rule.name, tags: rule.tags })),
    project,
  );
  const woken: string[] = [];
  for (const rule of rules) {
    const bus = rule.bus ? ["--event-bus-name", rule.bus] : [];
    const now = aws<{ State: string }>(
      ["events", "describe-rule", "--name", rule.name, ...bus],
      rule.region,
    );
    if (now.State !== "DISABLED") continue;
    aws(["events", "enable-rule", "--name", rule.name, ...bus], rule.region);
    woken.push(rule.name);
  }
  setOutput("woken", String(woken.length));
  if (woken.length)
    summary(`### Scheduled jobs back on\n\n${woken.map((name) => `- \`${name}\``).join("\n")}`);
}

if (import.meta.main) {
  command(() => {
    const [action, ...rest] = process.argv.slice(2);
    if (action === "database") databaseCommand(rest);
    else if (action === "rules") rulesCommand(rest);
    else
      throw new Error(
        "Usage: node .github/pipeline/wake.ts database --project <name> | rules --project <name> < plan.json",
      );
  });
}
