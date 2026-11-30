import { spawnSync } from "node:child_process";
import {
  lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const markers = [
  "package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock",
  "pnpm-lock.yaml", "pnpm-workspace.yaml", "bun.lock", "bun.lockb",
  "pyproject.toml", "requirements.txt", "uv.lock", "poetry.lock",
  "Cargo.toml", "Cargo.lock", "go.mod", "go.work", "pom.xml",
  "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts",
  "Makefile", "justfile",
];
const instructions = ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md", "README.md"];
const locks = {
  "package-lock.json": "npm", "npm-shrinkwrap.json": "npm", "yarn.lock": "yarn",
  "pnpm-lock.yaml": "pnpm", "bun.lock": "bun", "bun.lockb": "bun",
  "uv.lock": "uv", "poetry.lock": "poetry",
};

function stat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function git(cwd, args, { nul = false, required = false } = {}) {
  const result = spawnSync("git", ["--no-optional-locks", "-C", cwd, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status === 0) return nul ? result.stdout.split("\0").filter(Boolean) : result.stdout.trim();
  if (required) throw new Error("Git failed: " + args.join(" ") + " (" + result.status + ")");
  return null;
}

function repoPath(root, path) {
  return relative(root, path).split(sep).join("/") || ".";
}

function chain(root, directory) {
  const rel = relative(root, directory);
  if (isAbsolute(rel) || rel.split(sep).includes("..")) throw new Error("Target escapes repository");
  const dirs = [root];
  if (rel) for (const part of rel.split(sep)) dirs.push(join(dirs.at(-1), part));
  return dirs;
}

function localFiles(root, directory, names) {
  return names.filter((name) => stat(join(directory, name))?.isFile())
    .map((name) => repoPath(root, join(directory, name)));
}

function packageScripts(root, dir) {
  const filename = join(dir, "package.json");
  if (!stat(filename)?.isFile()) return {};
  const content = JSON.parse(readFileSync(filename, "utf8").replace(/^\uFEFF/, ""));
  return {
    path: repoPath(root, filename),
    package_manager: typeof content.packageManager === "string" ? content.packageManager : null,
    workspace_declaration: Array.isArray(content.workspaces) || Array.isArray(content.workspaces?.packages),
    scripts: Object.keys(content.scripts ?? {}),
  };
}

function detect(target) {
  const targetPath = realpathSync(resolve(target));
  const dir = stat(targetPath).isDirectory() ? targetPath : dirname(targetPath);
  const rootHint = git(dir, ["rev-parse", "--show-toplevel"]);
  const root = rootHint ? realpathSync(rootHint) : dir;
  const directories = chain(root, dir);
  const blockers = [];
  const profiles = directories.map((path) => {
    const files = markers.filter((name) => stat(join(path, name))?.isFile());
    const managerCandidates = [...new Set(files.map((name) => locks[name]).filter(Boolean))];
    const jsManagers = managerCandidates.filter((manager) => manager !== "uv" && manager !== "poetry");
    const pythonManagers = managerCandidates.filter((manager) => manager === "uv" || manager === "poetry");
    for (const candidates of [jsManagers, pythonManagers]) {
      if (candidates.length > 1) {
        blockers.push({ code: "CONFLICTING_LOCKFILES", cwd: repoPath(root, path), managers: candidates });
      }
    }
    let manifest = {};
    try {
      manifest = packageScripts(root, path);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      blockers.push({ code: "INVALID_MANIFEST", cwd: repoPath(root, path) });
    }
    const declaredManager = manifest.package_manager?.split("@")[0];
    if (declaredManager && jsManagers.length === 1 && declaredManager !== jsManagers[0]) {
      blockers.push({ code: "PACKAGE_MANAGER_MISMATCH", cwd: repoPath(root, path) });
    }
    return { cwd: repoPath(root, path), markers: files, manager_candidates: managerCandidates, ...manifest };
  });
  const ciDirectory = join(root, ".github", "workflows");
  const workflowNames = !stat(join(root, ".github"))?.isSymbolicLink() && stat(ciDirectory)?.isDirectory()
    ? readdirSync(ciDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name)).map((entry) => entry.name).sort()
    : [];
  const originHead = rootHint ? git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]) : null;
  const branch = rootHint ? git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]) : null;
  if (!rootHint) blockers.push({ code: "NO_GIT_REPOSITORY" });
  const nestedMarkers = [
    "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts",
  ];
  const nested = rootHint ? git(dir, [
    "ls-files", "-z", "--", ...nestedMarkers.map((name) => ":(glob)**/" + name),
  ], { nul: true, required: true }).filter((name) => name.includes("/")) : [];
  return {
    repository_root: rootHint ? root : null,
    target_path: repoPath(root, targetPath),
    target_directory: repoPath(root, dir),
    head_sha: rootHint ? git(root, ["rev-parse", "--verify", "HEAD"]) : null,
    current_branch: branch,
    base_branch_hint: originHead
      ? { ref: originHead.slice("origin/".length), source: "origin/HEAD (local)" }
      : branch ? { ref: branch, source: "current checkout" } : null,
    instructions: [
      ...directories.flatMap((path) => localFiles(root, path, instructions)),
      ...(stat(join(root, "docs"))?.isDirectory() ? localFiles(root, join(root, "docs"), ["agents.md"]) : []),
    ],
    profiles,
    target_candidates: nested.map((name) => repoPath(root, resolve(dir, dirname(name))))
      .filter((value, index, array) => array.indexOf(value) === index).sort(),
    ci_files: [
      ...workflowNames.map((name) => ".github/workflows/" + name),
      ...localFiles(root, root, [".gitlab-ci.yml", "azure-pipelines.yml", "Jenkinsfile"]),
    ],
    blockers,
  };
}

const scaffold = [
  ["docs/agents.md", () => readFileSync(new URL("../references/protocol.md", import.meta.url), "utf8")],
  [".agent-workflow/project.json", () => JSON.stringify({
    schema_version: 1, base_branch: null, capabilities: {}, checks: [],
  }, null, 2) + "\n"],
  [".agent-workflow/packages/_template.yaml", () => readFileSync(new URL("../assets/package.template.yaml", import.meta.url), "utf8")],
];

function setup(target, apply) {
  const detected = detect(target);
  const root = detected.repository_root;
  if (!root) throw new Error("NO_GIT_REPOSITORY: setup requires a Git repository");
  const actions = scaffold.map(([path, contents]) => {
    const fullPath = join(root, path);
    for (const dir of chain(root, dirname(fullPath))) {
      const entry = stat(dir);
      if (entry && !entry.isDirectory()) throw new Error("Unsafe scaffold directory: " + repoPath(root, dir));
    }
    const entry = stat(fullPath);
    if (entry && !entry.isFile()) throw new Error("Unsafe scaffold target: " + path);
    return { path, fullPath, content: entry ? null : contents() };
  });
  if (apply) {
    for (const action of actions.filter(({ content }) => content !== null)) {
      mkdirSync(dirname(action.fullPath), { recursive: true });
      writeFileSync(action.fullPath, action.content, { flag: "wx", encoding: "utf8" });
    }
  }
  return {
    repository_root: root,
    mode: apply ? "applied" : "preview",
    files: actions.map(({ path, content }) => ({
      path, action: content === null ? "preserve" : apply ? "created" : "create",
    })),
    blockers: detected.blockers,
  };
}

try {
  const [command, target, flag, ...extra] = process.argv.slice(2);
  if (!target || extra.length || !["detect", "setup"].includes(command)
      || (flag !== undefined && (command !== "setup" || flag !== "--apply"))) {
    throw new Error("Usage: node workflow.mjs detect <target> | setup <target> [--apply]");
  }
  const result = command === "detect" ? detect(target) : setup(target, flag === "--apply");
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
