// The architecture diagram (docs/architecture/README.md): `pnpm docs:architecture` writes
// docs/architecture/architecture.json from the project's files and draws docs/architecture/index.html;
// `pnpm check:architecture` (part of `pnpm check`) checks the committed JSON is current.
//
// Both run the Itaca stack's own CLI at exactly the project's stack version (itaca.json "version"),
// with `pnpm dlx`: nothing in the project's dependencies, lockfile or images. pnpm keeps it after the
// first run, so only that first run on a machine needs the network.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(path.join(root, "itaca.json"), "utf8")) as {
  version: string;
};
const args = process.argv.slice(2);

const result = spawnSync("pnpm", ["dlx", `create-itaca@${version}`, "architecture", ...args], {
  cwd: root,
  encoding: "utf8",
});
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
// pnpm's own lines (installing the CLI the first time): only the CLI's are worth showing.
const pnpmLine =
  /^(\.\.\.\/|Progress: |Packages: |Packages are |Content-addressable store is at|Virtual store is at|\+ create-itaca|\+{3,}|dependencies:|Done in |$)/;
const own = output
  .split("\n")
  .filter((line) => !pnpmLine.test(line.trim()))
  .join("\n")
  .trim();

if (result.status === 0) {
  if (own) console.log(own);
  // pnpm 12 says ERR_PNPM_RESOLVING_NPM_RESOLVER_NETWORK_ERROR ("Failed to fetch metadata…") for no network or no DNS.
} else if (
  /ERR_PNPM_\w*NETWORK_ERROR|ERR_PNPM_(META_FETCH_FAIL|FETCH_\w+)|Failed to fetch metadata|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|getaddrinfo/.test(
    output,
  )
) {
  console.error(
    `The architecture check needs the network once, to fetch create-itaca ${version} (pnpm keeps it afterwards). Connect and run it again.`,
  );
  process.exit(1);
} else {
  console.error(own || output.trim());
  process.exit(result.status ?? 1);
}
