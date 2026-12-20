// Staging asleep when nobody uses it (.github/workflows/staging-sleep.yml; docs/DEPLOY.md, "Staging asleep
// and awake"). Asleep, staging keeps everything Terraform made, and stops what costs by the hour: its
// containers and its database. The next staging deploy wakes it (wake.ts).
//
//   node .github/pipeline/sleep.ts check [--sleep-days <days>]
//   node .github/pipeline/sleep.ts sleep --project <name>
//
// check (job "Should staging sleep?")
//   --sleep-days  `sleep_days` from infra/staging.tfvars.json, as the workflow reads it: the whole days
//                 without a successful staging deploy after which a nightly run puts staging to sleep.
//                 Empty or not given: 3. `0`: staging never sleeps on its own.
//   Reads:        whether `infra/staging.tfvars.json` exists in the current folder (the project has staging).
//   Environment:  GITHUB_REF, GITHUB_EVENT_NAME (`schedule` or `workflow_dispatch`), GITHUB_REPOSITORY.
//                 GH_TOKEN with `actions: read` (staging.yml's runs and their jobs), used on a schedule only.
//   Decides:
//     - without staging, nothing sleeps;
//     - from the button (`workflow_dispatch`), staging sleeps: a person asked for it;
//     - every night (`schedule`), staging sleeps only when all of these hold:
//         - sleep_days isn't 0;
//         - no Staging run on main is queued or running (staging is being deployed, so it's in use);
//         - staging's last deploy ended sleep_days days ago or more, or there is none among the newest
//           Staging runs. The last deploy is the newest `staging.yml` run of main's own (a push or its
//           button) whose "Deploy to staging" job succeeded, by that name or inside the called workflow
//           (`Deploy / Deploy to staging`): the run the gate of a publish looks for.
//       It asks again every night after that: putting staging to sleep only changes what's still awake, and
//       stops the database again when AWS started it (AWS starts a stopped database after 7 days).
//   Outputs:
//     sleep         "true" when the next job puts staging to sleep, "false" otherwise.
//     last_deploy   when staging's last deploy ended (ISO 8601). Empty when there is none or it wasn't read.
//
// sleep (job "Put staging to sleep", with staging's deploy role)
//   --project     the project's name (`<project>-staging-…` names staging's resources).
//   Environment:  GITHUB_REF, AWS_REGION, and AWS credentials. Calls the AWS CLI (`aws`), never a shell.
//   Finds staging's resources by the tags Terraform puts on everything (infra/providers.tf: Project and
//   Stage), in AWS_REGION and in us-east-1 (the uptime alarms), and EventBridge Scheduler schedules (which
//   have no tags) by name, `<project>-staging-…`. Refuses (exit 2), and changes nothing, if any of them
//   looks like production's: a Stage tag that isn't staging, another project's tag, or a production name.
//   Then, only for what is still awake, in this order:
//     1. alarm actions off (CloudWatch alarms), so nothing tells anyone that staging is down;
//     2. the database's RDS event subscription off;
//     3. scheduled EventBridge rules and Scheduler schedules off (their jobs would fail without a database);
//        rules on events (a failed deployment, a failed job) stay;
//     4. every ECS service to 0 containers;
//     5. the database stopped, when it's available (also when AWS started it again).
//   Outputs: changed, how many changes it made (0 when staging was already asleep).
//
// Exit: 0; 2 when it refuses (not on main, or something looks like production); 1 on an error (GitHub's or
// AWS's API, a sleep_days that isn't a whole number, an event that isn't a schedule or the button).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  MAIN,
  Refusal,
  STAGING_VARS,
  command,
  env,
  jobsNamed,
  onMain,
  parseArgs,
  repository,
  runJobs,
  setOutput,
  summary,
  workflowRuns,
  type Job,
  type RunWithJobs,
  type WorkflowRun,
} from "./lib.ts";
import { DEPLOY_STAGING } from "./gate.ts";

export const DEFAULT_SLEEP_DAYS = 3;
/** How many finished Staging runs are read, newest first, to find the last deploy (one request each). */
export const MAX_READ = 30;
/** The stage this script and wake.ts may touch: the only one, written here. */
export const STAGE = "staging";
/** Where the uptime alarms are (Route 53's metrics only exist there). */
export const US_EAST_1 = "us-east-1";

const DAY = 24 * 60 * 60 * 1000;

// --- check: should staging sleep? ---

/** A run's moment: when the job that counts ended, and the run, for its link. */
export type Moment = { at: string; run: WorkflowRun };

export type Decision = { sleep: boolean; why: string };

/** `sleep_days` as the workflow passes it: empty means the default. */
export function sleepDays(value: string | undefined): number {
  const days = (value ?? "").trim();
  if (!days) return DEFAULT_SLEEP_DAYS;
  if (!/^\d+$/.test(days))
    throw new Error(
      `sleep_days in infra/staging.tfvars.json is a whole number of days (0: staging never sleeps on its own), not "${days.slice(0, 40)}".`,
    );
  return Number(days);
}

/** When a job that succeeded ended: its own end, else its run's last change, else the run's start. */
function ended(
  run: WorkflowRun & { updated_at?: string },
  job: Job & { completed_at?: string | null },
): string {
  return job.completed_at || run.updated_at || run.created_at || "";
}

/** When a run of main's own staging.yml deployed staging, or nothing when it didn't. */
export function deployedAt({ run, jobs }: RunWithJobs, repo: string): string | undefined {
  if (
    !onMain(run, {
      repo,
      workflow: "staging.yml",
      sha: run.head_sha,
      events: ["push", "workflow_dispatch"],
    })
  )
    return undefined;
  const job = jobsNamed(jobs, DEPLOY_STAGING).find((one) => one.conclusion === "success");
  return job ? ended(run, job) : undefined;
}

/** A Staging run of main's own that hasn't ended: staging is being deployed. */
export function deploying(runs: WorkflowRun[], repo: string): WorkflowRun | undefined {
  return runs.find(
    (run) =>
      run.status !== "completed" &&
      onMain(run, {
        repo,
        workflow: "staging.yml",
        sha: run.head_sha,
        events: ["push", "workflow_dispatch"],
      }),
  );
}

const link = (run: WorkflowRun) => `[run ${run.run_number}](${run.html_url})`;
const WAKE =
  "Any staging deploy wakes it: a push to main, a change of the `staging` label, or **Actions → Staging → Run workflow**.";

/** Whether to put staging to sleep now. `now` in milliseconds. */
export function decide(input: {
  event: string;
  hasStaging: boolean;
  sleepDays: number;
  now: number;
  lastDeploy?: Moment;
  deploying?: WorkflowRun;
}): Decision {
  const awake = (why: string): Decision => ({ sleep: false, why });
  if (input.event !== "schedule" && input.event !== "workflow_dispatch")
    throw new Error(`Staging sleep runs every night or from its button, not on "${input.event}".`);
  if (!input.hasStaging)
    return awake(
      "This project has no staging (no `infra/staging.tfvars.json`): nothing to put to sleep.",
    );
  if (input.event === "workflow_dispatch")
    return { sleep: true, why: `### Putting staging to sleep, as asked\n\n${WAKE}` };
  if (input.sleepDays === 0)
    return awake(
      "`sleep_days` is 0 in `infra/staging.tfvars.json`: staging never sleeps on its own.",
    );
  if (input.deploying)
    return awake(
      `Staging is being deployed now (${link(input.deploying)}): it's in use, so it stays awake.`,
    );
  const rule = `It sleeps after ${input.sleepDays} day(s) without a successful staging deploy (\`sleep_days\` in \`infra/staging.tfvars.json\`; 0 never).`;
  const last = input.lastDeploy;
  if (!last)
    return {
      sleep: true,
      why: `### No successful staging deploy among the newest Staging runs: staging sleeps\n\n${rule} ${WAKE}`,
    };
  const days = Math.floor((input.now - Date.parse(last.at)) / DAY);
  if (!(days >= input.sleepDays)) {
    return awake(
      `Staging's last deploy was ${Number.isNaN(days) ? "at an unknown time" : `${Math.max(days, 0)} day(s) ago`} (${link(last.run)}): it stays awake. ${rule}`,
    );
  }
  return {
    sleep: true,
    why: `### No staging deploy for ${days} days: staging sleeps\n\nThe last one: ${link(last.run)}. ${rule} ${WAKE}`,
  };
}

// --- AWS: finding staging, and what is awake ---

/** What an AWS resource's ARN says. `cluster` for an ECS service, `bus` for a rule on a bus that isn't the default. */
export type Arn = {
  arn: string;
  service: string;
  region: string;
  kind: string;
  name: string;
  cluster?: string;
  bus?: string;
};

export function parseArn(arn: string): Arn | undefined {
  const parts = arn.split(":");
  if (parts.length < 6 || parts[0] !== "arn") return undefined;
  const [, , service, region] = parts;
  const resource = parts.slice(5).join(":");
  const base = { arn, service, region };
  if (service === "ecs") {
    const [kind, cluster, name] = resource.split("/");
    return kind === "service" && cluster && name
      ? { ...base, kind: "service", cluster, name }
      : undefined;
  }
  if (service === "rds" || service === "cloudwatch") {
    const [kind, ...name] = resource.split(":");
    return kind && name.length ? { ...base, kind, name: name.join(":") } : undefined;
  }
  if (service === "events") {
    const [kind, ...path] = resource.split("/");
    if (kind !== "rule" || !path.length) return undefined;
    return path.length === 1
      ? { ...base, kind, name: path[0] }
      : { ...base, kind, bus: path.slice(0, -1).join("/"), name: path.at(-1)! };
  }
  return undefined;
}

/** A resource of staging, as the tagging API found it. */
export type Found = Arn & { tags: Record<string, string> };

/** The prefix of every name in a stage (infra/stage.tf: `<project>-<stage>`). */
export const stageName = (project: string, stage: string) => `${project}-${stage}`;

/**
 * Why a resource doesn't belong to staging, or nothing when it does: its tags must say this project and
 * staging, and its name can't be production's. RDS cuts a database's name prefix to 36 characters
 * (modules/database), so the production prefix is cut the same way.
 */
export function notStaging(
  resource: { kind: string; name: string; cluster?: string; tags?: Record<string, string> },
  project: string,
): string | undefined {
  const tags = resource.tags;
  if (tags) {
    if (tags.Stage !== STAGE) return `its Stage tag is "${tags.Stage ?? ""}"`;
    if (tags.Project !== project) return `its Project tag is "${tags.Project ?? ""}"`;
  }
  const production = stageName(project, "production");
  const names = [resource.name, resource.cluster ?? ""];
  if (names.some((name) => name.startsWith(production) || name.startsWith(production.slice(0, 36))))
    return "its name is production's";
  if (resource.cluster !== undefined && resource.cluster !== stageName(project, STAGE))
    return `its cluster is "${resource.cluster}", not ${stageName(project, STAGE)}`;
  return undefined;
}

/** The tagging API's answer, as resources. Anything it lists that this script doesn't know is left alone. */
export function foundResources(answer: {
  ResourceTagMappingList?: { ResourceARN: string; Tags?: { Key: string; Value: string }[] }[];
}): Found[] {
  const found: Found[] = [];
  for (const mapping of answer.ResourceTagMappingList ?? []) {
    const arn = parseArn(mapping.ResourceARN);
    if (arn)
      found.push({
        ...arn,
        tags: Object.fromEntries((mapping.Tags ?? []).map((tag) => [tag.Key, tag.Value])),
      });
  }
  return found;
}

/** Refuses when anything found doesn't belong to staging: then nothing is changed. */
export function guard(
  resources: {
    arn?: string;
    kind: string;
    name: string;
    cluster?: string;
    tags?: Record<string, string>;
  }[],
  project: string,
): void {
  const wrong = resources.flatMap((resource) => {
    const why = notStaging(resource, project);
    return why
      ? [
          {
            reason: `${resource.arn ?? resource.name} doesn't belong to staging: ${why}. Nothing was changed.`,
          },
        ]
      : [];
  });
  if (wrong.length) throw new Refusal(wrong);
}

/** What staging has, and how each part is now. */
export type Awake = {
  alarms: { name: string; region: string; enabled: boolean }[];
  subscriptions: { name: string; region: string; enabled: boolean }[];
  rules: { name: string; bus?: string; region: string; enabled: boolean; scheduled: boolean }[];
  schedules: { name: string; group: string; region: string; enabled: boolean }[];
  services: { cluster: string; name: string; region: string; desired: number }[];
  databases: { name: string; region: string; status: string }[];
};

export type Action =
  | { kind: "alarms"; region: string; names: string[] }
  | { kind: "subscription"; region: string; name: string }
  | { kind: "rule"; region: string; name: string; bus?: string }
  | { kind: "schedule"; region: string; name: string; group: string }
  | { kind: "service"; region: string; cluster: string; name: string; from: number }
  | { kind: "database"; region: string; name: string };

/** What putting staging to sleep changes: only what is awake, in the order that keeps everyone from being told. */
export function sleepPlan(state: Awake): { actions: Action[]; notes: string[] } {
  const actions: Action[] = [];
  const notes: string[] = [];
  for (const region of [
    ...new Set(state.alarms.filter((alarm) => alarm.enabled).map((alarm) => alarm.region)),
  ]) {
    const names = state.alarms
      .filter((alarm) => alarm.enabled && alarm.region === region)
      .map((alarm) => alarm.name);
    for (let i = 0; i < names.length; i += 100)
      actions.push({ kind: "alarms", region, names: names.slice(i, i + 100) });
  }
  for (const one of state.subscriptions.filter((subscription) => subscription.enabled))
    actions.push({ kind: "subscription", region: one.region, name: one.name });
  for (const one of state.rules.filter((rule) => rule.enabled && rule.scheduled))
    actions.push({
      kind: "rule",
      region: one.region,
      name: one.name,
      ...(one.bus ? { bus: one.bus } : {}),
    });
  for (const one of state.schedules.filter((schedule) => schedule.enabled))
    actions.push({ kind: "schedule", region: one.region, name: one.name, group: one.group });
  for (const one of state.services.filter((service) => service.desired > 0))
    actions.push({
      kind: "service",
      region: one.region,
      cluster: one.cluster,
      name: one.name,
      from: one.desired,
    });
  for (const one of state.databases) {
    if (one.status === "available")
      actions.push({ kind: "database", region: one.region, name: one.name });
    else if (!["stopped", "stopping"].includes(one.status))
      notes.push(
        `The database ${one.name} is "${one.status}", so it can't be stopped now: the next night tries again.`,
      );
  }
  return { actions, notes };
}

/** One line of the summary for a change. */
export function describeAction(action: Action): string {
  switch (action.kind) {
    case "alarms":
      return `Alarm actions off (${action.region}): ${action.names.map((name) => `\`${name}\``).join(", ")}`;
    case "subscription":
      return `Database event subscription off: \`${action.name}\``;
    case "rule":
      return `Scheduled rule off: \`${action.name}\``;
    case "schedule":
      return `Schedule off: \`${action.group}/${action.name}\``;
    case "service":
      return `Containers ${action.from} → 0: \`${action.cluster}/${action.name}\``;
    case "database":
      return `Database stopped: \`${action.name}\``;
  }
}

/** The run's summary after a sleep. */
export function sleepSummary(done: Action[], notes: string[]): string {
  const head = done.length
    ? `### Staging is asleep\n\n${done.map((action) => `- ${describeAction(action)}`).join("\n")}`
    : "### Staging was already asleep: nothing changed";
  const after = [
    "Everything else stays as Terraform left it: the load balancer (it answers 503 while staging sleeps), the network, DNS, Access, the data, the secrets.",
    WAKE,
  ];
  return [head, ...notes.map((note) => `- ⚠ ${note}`), after.join(" ")].join("\n\n");
}

// --- AWS's API, through the AWS CLI ---

export class AwsError extends Error {
  code: string | undefined;
  constructor(message: string, code: string | undefined) {
    super(message);
    this.code = code;
  }
}

/**
 * One call to the AWS CLI, its answer as JSON. Values travel as arguments, never through a shell.
 * `region` overrides AWS_REGION for this call.
 */
export function aws<T>(args: string[], region?: string): T {
  const result = spawnSync(
    "aws",
    [...args, "--output", "json", ...(region ? ["--region", region] : [])],
    {
      encoding: "utf8",
      env: { ...process.env, AWS_PAGER: "" },
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  if (result.status === 0)
    return (result.stdout.trim() ? JSON.parse(result.stdout) : undefined) as T;
  const said = `${result.stderr ?? ""}`.trim() || result.error?.message || "no answer";
  throw new AwsError(
    `AWS: aws ${args.slice(0, 2).join(" ")} failed: ${said.split("\n").filter(Boolean).at(-1)}`,
    said.match(/An error occurred \(([\w.]+)\)/)?.[1],
  );
}

/** Staging's tagged resources of these types (`ecs:service`, `rds:db`…) in a region. */
export function tagged(project: string, types: string[], region?: string): Found[] {
  return foundResources(
    aws(
      [
        "resourcegroupstaggingapi",
        "get-resources",
        "--tag-filters",
        `Key=Project,Values=${project}`,
        `Key=Stage,Values=${STAGE}`,
        "--resource-type-filters",
        ...types,
      ],
      region,
    ),
  );
}

/** Each database of staging and its status. One that's gone since the tagging API listed it is left out. */
export function databases(found: Found[]): Awake["databases"] {
  return found
    .filter((one) => one.service === "rds" && one.kind === "db")
    .flatMap((one) => {
      try {
        const answer = aws<{
          DBInstances: { DBInstanceIdentifier: string; DBInstanceStatus: string }[];
        }>(["rds", "describe-db-instances", "--db-instance-identifier", one.name], one.region);
        return answer.DBInstances.map((db) => ({
          name: db.DBInstanceIdentifier,
          region: one.region,
          status: db.DBInstanceStatus,
        }));
      } catch (error) {
        if (error instanceof AwsError && error.code === "DBInstanceNotFound") return [];
        throw error;
      }
    });
}

/** Items grouped by a key, in the order they come. */
function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** Each ECS service of staging and how many containers it asks for. */
export function services(found: Found[]): Awake["services"] {
  const all: Awake["services"] = [];
  const byCluster = groupBy(
    found.filter((one) => one.service === "ecs" && one.kind === "service"),
    (one) => `${one.region} ${one.cluster}`,
  );
  for (const group of byCluster.values()) {
    const { region, cluster } = group[0];
    for (let i = 0; i < group.length; i += 10) {
      const answer = aws<{
        services: { serviceName: string; desiredCount: number; status: string }[];
      }>(
        [
          "ecs",
          "describe-services",
          "--cluster",
          cluster!,
          "--services",
          ...group.slice(i, i + 10).map((one) => one.name),
        ],
        region,
      );
      for (const service of answer.services.filter((one) => one.status === "ACTIVE"))
        all.push({
          cluster: cluster!,
          name: service.serviceName,
          region,
          desired: service.desiredCount,
        });
    }
  }
  return all;
}

/** Everything staging has that sleeps, as it is now. */
function readStaging(
  project: string,
  region: string,
): {
  found: Found[];
  schedules: { name: string; group: string; region: string; enabled: boolean }[];
  state: Awake;
} {
  const found = [
    ...tagged(
      project,
      ["ecs:service", "rds:db", "rds:es", "cloudwatch:alarm", "events:rule"],
      region,
    ),
    ...(region === US_EAST_1 ? [] : tagged(project, ["cloudwatch:alarm"], US_EAST_1)),
  ];
  // Scheduler schedules have no tags: they're staging's by their name.
  const listed = aws<{ Schedules: { Name: string; GroupName: string; State: string }[] }>(
    ["scheduler", "list-schedules", "--name-prefix", `${stageName(project, STAGE)}-`],
    region,
  );
  const schedules = listed.Schedules.map((one) => ({
    name: one.Name,
    group: one.GroupName,
    region,
    enabled: one.State === "ENABLED",
  }));
  guard([...found, ...schedules.map((one) => ({ kind: "schedule", name: one.name }))], project);

  const alarms: Awake["alarms"] = [];
  const alarmsIn = groupBy(
    found.filter((one) => one.service === "cloudwatch" && one.kind === "alarm"),
    (one) => one.region,
  );
  for (const [where, group] of alarmsIn) {
    for (let i = 0; i < group.length; i += 100) {
      const answer = aws<{
        MetricAlarms?: { AlarmName: string; ActionsEnabled: boolean }[];
        CompositeAlarms?: { AlarmName: string; ActionsEnabled: boolean }[];
      }>(
        [
          "cloudwatch",
          "describe-alarms",
          "--alarm-types",
          "MetricAlarm",
          "CompositeAlarm",
          "--alarm-names",
          ...group.slice(i, i + 100).map((one) => one.name),
        ],
        where,
      );
      for (const alarm of [...(answer.MetricAlarms ?? []), ...(answer.CompositeAlarms ?? [])])
        alarms.push({ name: alarm.AlarmName, region: where, enabled: alarm.ActionsEnabled });
    }
  }
  const subscriptions = found
    .filter((one) => one.service === "rds" && one.kind === "es")
    .flatMap((one) => {
      const answer = aws<{
        EventSubscriptionsList: { CustSubscriptionId: string; Enabled: boolean }[];
      }>(["rds", "describe-event-subscriptions", "--subscription-name", one.name], one.region);
      return answer.EventSubscriptionsList.map((subscription) => ({
        name: subscription.CustSubscriptionId,
        region: one.region,
        enabled: subscription.Enabled,
      }));
    });
  const rules = found
    .filter((one) => one.service === "events" && one.kind === "rule")
    .map((one) => {
      const rule = aws<{ State: string; ScheduleExpression?: string }>(
        [
          "events",
          "describe-rule",
          "--name",
          one.name,
          ...(one.bus ? ["--event-bus-name", one.bus] : []),
        ],
        one.region,
      );
      return {
        name: one.name,
        ...(one.bus ? { bus: one.bus } : {}),
        region: one.region,
        enabled: rule.State !== "DISABLED",
        scheduled: Boolean(rule.ScheduleExpression),
      };
    });
  return {
    found,
    schedules,
    state: {
      alarms,
      subscriptions,
      rules,
      schedules,
      services: services(found),
      databases: databases(found),
    },
  };
}

/** A schedule's own definition, as UpdateSchedule takes it: Scheduler has no call that only turns one off. */
export function scheduleInput(
  schedule: Record<string, unknown>,
  state: "ENABLED" | "DISABLED",
): Record<string, unknown> {
  const keep = [
    "Name",
    "GroupName",
    "ScheduleExpression",
    "ScheduleExpressionTimezone",
    "StartDate",
    "EndDate",
    "Description",
    "KmsKeyArn",
    "Target",
    "FlexibleTimeWindow",
    "ActionAfterCompletion",
  ];
  return {
    ...Object.fromEntries(
      keep
        .filter((key) => schedule[key] !== undefined && schedule[key] !== null)
        .map((key) => [key, schedule[key]]),
    ),
    State: state,
  };
}

function act(action: Action): void {
  const region = action.region;
  switch (action.kind) {
    case "alarms":
      aws(["cloudwatch", "disable-alarm-actions", "--alarm-names", ...action.names], region);
      break;
    case "subscription":
      aws(
        ["rds", "modify-event-subscription", "--subscription-name", action.name, "--no-enabled"],
        region,
      );
      break;
    case "rule":
      aws(
        [
          "events",
          "disable-rule",
          "--name",
          action.name,
          ...(action.bus ? ["--event-bus-name", action.bus] : []),
        ],
        region,
      );
      break;
    case "schedule": {
      const schedule = aws<Record<string, unknown>>(
        ["scheduler", "get-schedule", "--name", action.name, "--group-name", action.group],
        region,
      );
      aws(
        [
          "scheduler",
          "update-schedule",
          "--cli-input-json",
          JSON.stringify(scheduleInput(schedule, "DISABLED")),
        ],
        region,
      );
      break;
    }
    case "service":
      aws(
        [
          "ecs",
          "update-service",
          "--cluster",
          action.cluster,
          "--service",
          action.name,
          "--desired-count",
          "0",
        ],
        region,
      );
      break;
    case "database":
      aws(["rds", "stop-db-instance", "--db-instance-identifier", action.name], region);
      break;
  }
}

// --- The commands ---

/** The newest of `runs` (newest first) for which `at` finds a moment, reading their jobs one by one. */
function firstMoment(
  repo: string,
  runs: WorkflowRun[],
  at: (entry: RunWithJobs, repo: string) => string | undefined,
): Moment | undefined {
  for (const run of runs
    .filter((one) => one.status === "completed" && one.conclusion !== "skipped")
    .slice(0, MAX_READ)) {
    const when = at({ run, jobs: runJobs(repo, run.id) }, repo);
    if (when) return { at: when, run };
  }
  return undefined;
}

function requireMain(): void {
  const ref = env("GITHUB_REF");
  if (ref !== `refs/heads/${MAIN}`) {
    throw new Refusal(
      `Staging sleep only runs on main, and this run is on ${ref.replace("refs/heads/", "")}. Start it again and choose the branch main.`,
    );
  }
}

function checkCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["sleep-days"] });
  requireMain();
  const days = sleepDays(options["sleep-days"]);
  const event = env("GITHUB_EVENT_NAME");
  const hasStaging = existsSync(STAGING_VARS);

  let busy: WorkflowRun | undefined;
  let lastDeploy: Moment | undefined;
  if (hasStaging && event === "schedule" && days > 0) {
    const repo = repository();
    const runs = workflowRuns(repo, "staging.yml", { branch: MAIN }, 1);
    busy = deploying(runs, repo);
    if (!busy) lastDeploy = firstMoment(repo, runs, deployedAt);
  }

  const decision = decide({
    event,
    hasStaging,
    sleepDays: days,
    now: Date.now(),
    lastDeploy,
    deploying: busy,
  });
  setOutput("sleep", String(decision.sleep));
  setOutput("last_deploy", lastDeploy?.at ?? "");
  summary(decision.why);
}

/** The project's name, as the workflow writes it. */
export function projectName(options: Record<string, string>): string {
  const project = options.project ?? "";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project))
    throw new Error(
      `--project is the project's name (letters, numbers and dashes), not "${project.slice(0, 40)}".`,
    );
  return project;
}

function sleepCommand(argv: string[]): void {
  const { options } = parseArgs(argv, { options: ["project"] });
  requireMain();
  const project = projectName(options);
  const { state } = readStaging(project, env("AWS_REGION"));
  const { actions, notes } = sleepPlan(state);
  const done: Action[] = [];
  try {
    for (const action of actions) {
      act(action);
      done.push(action);
    }
  } finally {
    setOutput("changed", String(done.length));
    summary(sleepSummary(done, notes));
  }
  if (!state.services.length && !state.databases.length)
    summary(
      `Nothing of staging was found that runs by the hour (no ECS service or database tagged Project=${project}, Stage=${STAGE}).`,
    );
}

if (import.meta.main) {
  command(() => {
    const [action, ...rest] = process.argv.slice(2);
    if (action === "check") checkCommand(rest);
    else if (action === "sleep") sleepCommand(rest);
    else
      throw new Error(
        "Usage: node .github/pipeline/sleep.ts check [--sleep-days <days>] | sleep --project <name>",
      );
  });
}
