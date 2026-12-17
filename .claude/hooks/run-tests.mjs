// Claude Code Stop hook: runs `npm test` before Claude finishes a turn that
// changed code, and blocks the stop (exit 2) with the failures so Claude
// fixes them first. Skips when nothing relevant changed since the last
// passing run. Registered in .claude/settings.json.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const PATHS = ["src", "tests", "drizzle", "package.json", "package-lock.json", "vitest.config.mts", "tsconfig.json"];

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {}
// Already continuing because of this hook: don't loop forever.
if (input.stop_hook_active) process.exit(0);

function git(args) {
  const res = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return res.status === 0 ? res.stdout : "";
}

// HEAD plus the contents of every changed or untracked file we care about.
function fingerprint() {
  const hash = createHash("sha256").update(git(["rev-parse", "HEAD"]));
  const files = git(["ls-files", "-m", "-o", "--exclude-standard", "--", ...PATHS])
    .split("\n")
    .filter(Boolean)
    .sort();
  for (const file of files) {
    hash.update(file);
    const path = join(root, file);
    hash.update(existsSync(path) ? readFileSync(path) : "deleted");
  }
  return hash.digest("hex");
}

const stamp = join(tmpdir(), `claude-tests-${createHash("sha256").update(root).digest("hex").slice(0, 12)}`);
const current = fingerprint();
if (existsSync(stamp) && readFileSync(stamp, "utf8") === current) process.exit(0);

const res = spawnSync("npm", ["test"], { cwd: root, encoding: "utf8", shell: true });
if (res.status === 0) {
  writeFileSync(stamp, current);
  process.exit(0);
}

const output = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.replace(/\x1b\[[0-9;]*m/g, "");
process.stderr.write(
  `npm test failed. Fix the failing tests (or the code) before finishing:\n\n${output.slice(-6000)}`,
);
process.exit(2);
