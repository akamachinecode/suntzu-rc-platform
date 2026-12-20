// Checks that nothing a stage creates can reach production (part of `pnpm test`). Staging's deploy role is
// refused any IAM role without staging's permissions boundary (infra/bootstrap/staging-guard.tf;
// docs/TERRAFORM.md, "The wall between the stages"), so a role written without it would only fail at the
// next staging deploy, in AWS. This test fails first, when:
// - an `aws_iam_role` in infra/ or its modules doesn't set `permissions_boundary = local.permissions_boundary`
//   (`var.permissions_boundary` inside a module), or isn't named after its stage (`local.name`, or the
//   module's `var.name`, cut to no fewer than 26 characters): staging's role may only pass and tag its own;
// - a call to a module of infra/ that takes `permissions_boundary` doesn't pass it, or the stage's name;
// - infra/boundary.tf or the bootstrap no longer put staging's boundary and guard in place;
// - an ARN in infra/ is one IAM refuses when the policy is created.
// Read from the files as `terraform fmt` writes them: a block starts at the beginning of a line and ends
// at the next line that is only `}`.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const infra = path.join(root, "infra");

/** The .tf files under `dir`, relative to the project. */
function terraformFiles(dir: string, { bootstrap = false } = {}): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name.startsWith(".") || (name === "bootstrap" && !bootstrap)) return [];
      return terraformFiles(full, { bootstrap });
    }
    return name.endsWith(".tf") ? [path.relative(root, full)] : [];
  });
}

const read = (file: string) => readFileSync(path.join(root, file), "utf8");

type Block = { file: string; address: string; body: string; inModule: boolean };

/** The top-level blocks whose first line matches `header` (its first group names them). */
function blocks(files: string[], header: RegExp, kind: string): Block[] {
  return files.flatMap((file) => {
    const lines = read(file).split("\n");
    return lines.flatMap((line, i) => {
      const name = header.exec(line)?.[1];
      if (!name) return [];
      const end = lines.findIndex((other, j) => j > i && other === "}");
      const body = lines.slice(i, end === -1 ? undefined : end + 1).join("\n");
      const inModule = path.dirname(file) !== "infra";
      return [{ file, address: `${kind}.${name}`, body, inModule }];
    });
  });
}

const files = terraformFiles(infra);
const roles = blocks(files, /^resource "aws_iam_role" "([\w-]+)" \{$/, "aws_iam_role");
const calls = blocks(files, /^module "([\w-]+)" \{$/, "module");
const where = (block: Block) => `${block.file}: ${block.address}`;
const boundaryOf = (block: Block) =>
  block.inModule ? "var.permissions_boundary" : "local.permissions_boundary";

// What each check looks for, written out for the root (local.*) and for a module (var.*): literal patterns,
// so nothing builds a regular expression at run time.
const STAGE = {
  root: {
    boundary: /^\s+permissions_boundary\s+=\s+local\.permissions_boundary$/m,
    named: /^\$\{local\.name\}-/,
    cut: /^\$\{substr\((?:"\$\{local\.name\}[^"]*"|local\.name), 0, (\d+)\)\}-/,
    given: /^\s+name\s+=\s+(local\.name|"\$\{local\.name\}[^"]*")$/m,
  },
  module: {
    boundary: /^\s+permissions_boundary\s+=\s+var\.permissions_boundary$/m,
    named: /^\$\{var\.name\}-/,
    cut: /^\$\{substr\((?:"\$\{var\.name\}[^"]*"|var\.name), 0, (\d+)\)\}-/,
    given: /^\s+name\s+=\s+(var\.name|"\$\{var\.name\}[^"]*")$/m,
  },
};
const stageOf = (block: Block) => (block.inModule ? STAGE.module : STAGE.root);

/** The directory a local module call points to, relative to the project. */
const sourceOf = (call: Block) => {
  const source = /^\s+source\s+=\s+"(\.\.?\/[^"]+)"$/m.exec(call.body)?.[1];
  return source ? path.join(path.dirname(call.file), source) : undefined;
};
const takesBoundary = (dir: string) =>
  terraformFiles(path.join(root, dir)).some((file) =>
    /^variable "permissions_boundary" \{$/m.test(read(file)),
  );

test("every IAM role in infra/ is read by this test", () => {
  // A role written in a shape this test can't read would otherwise go unchecked.
  const written = files.flatMap((file) =>
    read(file)
      .split("\n")
      .filter((line) => /^\s*resource\s+"aws_iam_role"\s+"/.test(line))
      .map(() => file),
  );
  expect(roles.map((role) => role.file).sort(), "run `terraform fmt -recursive infra`").toEqual(
    written.sort(),
  );
});

test("every IAM role in infra/ carries the stage's permissions boundary", () => {
  const missing = roles
    .filter((role) => !stageOf(role).boundary.test(role.body))
    .map((role) => `${where(role)}: permissions_boundary = ${boundaryOf(role)}`);
  expect(missing, "set the stage's boundary (infra/boundary.tf; null in production)").toEqual([]);
});

test("every IAM role in infra/ is named after its stage", () => {
  // Staging's guard lets its role pass, tag and change only roles whose name starts with
  // "<project>-<stage>-", cut to 26 characters: local.name, or the name a module is given.
  const wrong = roles
    .filter((role) => {
      const name = /^\s+name(?:_prefix)?\s+=\s+"(.+)"$/m.exec(role.body)?.[1] ?? "";
      if (stageOf(role).named.test(name)) return false;
      if (!role.inModule && name.startsWith("${local.project}-${local.stage}-")) return false;
      const cut = stageOf(role).cut.exec(name);
      return !(cut && Number(cut[1]) >= 26);
    })
    .map(
      (role) =>
        `${where(role)}: name or name_prefix starts with "\${${role.inModule ? "var" : "local"}.name}-"`,
    );
  expect(wrong, "or staging's deploy can't create it").toEqual([]);
});

test("every module that takes the boundary is given it, and the stage's name", () => {
  const missing = calls.flatMap((call) => {
    const dir = sourceOf(call);
    if (!dir || !takesBoundary(dir)) return [];
    const wrong: string[] = [];
    if (!stageOf(call).boundary.test(call.body)) {
      wrong.push(`${where(call)}: permissions_boundary = ${boundaryOf(call)}`);
    }
    if (!stageOf(call).given.test(call.body)) {
      wrong.push(
        `${where(call)}: name = ${call.inModule ? "var" : "local"}.name, or a name that starts with it`,
      );
    }
    return wrong;
  });
  expect(missing).toEqual([]);
});

test("staging's boundary and guard stay in place", () => {
  expect(read("infra/boundary.tf")).toMatch(
    /^\s+permissions_boundary = local\.is_production \? null : "arn:aws:iam::\$\{[^}]+\}:policy\/\$\{local\.project\}-staging-boundary"$/m,
  );
  const guard = path.join(infra, "bootstrap", "staging-guard.tf");
  expect(existsSync(guard), "infra/bootstrap/staging-guard.tf").toBe(true);
  const [attachment] = blocks(
    [path.relative(root, guard)],
    /^resource "aws_iam_role_policy_attachment" "(staging_guard)" \{$/,
    "attachment",
  );
  expect(attachment, "the bootstrap attaches the guard to staging's deploy role").toBeDefined();
  expect(attachment?.body).toMatch(/^\s+role\s+= aws_iam_role\.deploy_staging\.name$/m);
  expect(attachment?.body).toMatch(/^\s+policy_arn = aws_iam_policy\.staging_guard\.arn$/m);
});

// IAM's policy simulator and Access Analyzer accept these ARNs, but creating the policy refuses them: "Resource
// vendor must be fully qualified", "IAM resource … cannot contain region information", "IAM resource path
// must either be "*", root, or start with user/, …". The same rules as create-itaca's scripts/staging-guard.mjs.
const GLOBAL_SERVICES = [
  "budgets",
  "chatbot",
  "cloudfront",
  "iam",
  "organizations",
  "route53",
  "s3",
  "sts",
];
const IAM_KINDS = [
  "access-report",
  "federated-user",
  "group",
  "instance-profile",
  "mfa",
  "oidc-provider",
  "policy",
  "report",
  "role",
  "role-template",
  "saml-provider",
  "server-certificate",
  "sms-mfa",
  "user",
];

/** Why IAM would refuse this ARN, or null. */
function arnRefusal(arn: string): string | null {
  const [prefix, partition, service = "", region, , ...rest] = arn.split(":");
  const resource = rest.join(":");
  if (prefix !== "arn" || partition !== "aws" || !/^[a-z0-9-]+$/.test(service))
    return "name the service: arn:aws:<service>:…";
  if (GLOBAL_SERVICES.includes(service) && region !== "")
    return `leave the region empty: ${service} is global`;
  if (
    service === "iam" &&
    !(
      resource === "*" ||
      resource === "root" ||
      IAM_KINDS.some((kind) => resource.startsWith(`${kind}/`))
    )
  ) {
    return "start an IAM resource with its kind (role/, policy/…)";
  }
  return null;
}

test("every ARN in infra/ is one IAM accepts when the policy is created", () => {
  const refused = terraformFiles(infra, { bootstrap: true }).flatMap((file) =>
    read(file)
      .split("\n")
      .flatMap((line, i) => {
        if (/^\s*(#|\/\/)/.test(line)) return [];
        // Interpolations stand for a value: `${local.account}` is some account, never a wildcard service.
        const arns = [...line.matchAll(/arn:aws:[^"\s,\]]*/g)].map((m) =>
          m[0].replace(/\$\{[^}]*\}/g, "x"),
        );
        return arns.flatMap((arn) => {
          const why = arnRefusal(arn);
          return why ? [`${file}:${i + 1}: ${arn} (${why})`] : [];
        });
      }),
  );
  expect(refused).toEqual([]);
});
