// Puts an installable copy of the plugin on the `plugin` branch: the commit
// being released plus its built `dist/`. The marketplace entry installs from
// that branch, so `main` carries source only and a user needs no build step.
//
// The working tree and its index are left alone: the commit is assembled in a
// temporary index and written straight to the branch.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRANCH = "plugin";
const git = (args, env = {}) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } }).trim();

if (git(["status", "--porcelain", "--untracked-files=no"])) {
  console.error("Commit or stash tracked changes first: the release is built from HEAD.");
  process.exit(1);
}

execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });

const head = git(["rev-parse", "HEAD"]);
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "popui-release-")), "index");
const env = { GIT_INDEX_FILE: index };

git(["read-tree", head], env);
git(["add", "--force", "dist/server.js", "dist/view.html", "dist/popout.html"], env);
const tree = git(["write-tree"], env);

// The previous release is the first parent, so the branch only moves forward.
const parents = ["-p", head];
try {
  parents.unshift("-p", git(["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCH}`]));
} catch {
  // First release: the branch starts here.
}
const commit = git(["commit-tree", tree, ...parents, "-m", `plugin ${version}: built from ${head.slice(0, 7)}`]);
git(["update-ref", `refs/heads/${BRANCH}`, commit]);

console.log(`${BRANCH} is at ${commit.slice(0, 7)} (${version}, built from ${head.slice(0, 7)}).`);
console.log(`Publish it with: git push origin ${BRANCH}`);
