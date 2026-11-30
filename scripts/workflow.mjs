import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync,
  unlinkSync, writeFileSync,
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

const asset = (name) => () => readFileSync(new URL("../assets/" + name, import.meta.url), "utf8");
const scaffold = [
  ["docs/agents.md", asset("agents.project.md")],
  [".agent-workflow/project.json", () => JSON.stringify({
    schema_version: 1, base_branch: null, capabilities: {}, checks: [],
  }, null, 2) + "\n"],
  [".agent-workflow/ledger.jsonl", () => ""],
  [".agent-workflow/.gitignore", () => "ledger.lock\n"],
  [".agent-workflow/packages/_template.yaml", asset("package.template.yaml")],
  [".agent-workflow/packages/_example.yaml", asset("package.example.yaml")],
  [".agent-workflow/templates/handoff.yaml", asset("handoff.template.yaml")],
  [".agent-workflow/templates/review.yaml", asset("review.template.yaml")],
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

// ---------------------------------------------------------------------------
// YAML tối giản cho package: mapping, sequence dạng khối, flow list `[a, b]`,
// chuỗi thường hoặc có ngoặc, số nguyên, true/false/null và comment `#`.
// Không hỗ trợ anchor, block scalar `|`/`>`, flow map khác `{}` hay khóa có ngoặc.

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function splitFlow(inner) {
  const parts = [];
  let quote = null;
  let current = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      if (c === "\\" && quote === '"') { current += c + inner[++i]; continue; }
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ",") { parts.push(current); current = ""; continue; }
    else if ("[]{}".includes(c)) throw new Error("flow lồng nhau không được hỗ trợ");
    current += c;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part, index, all) => part !== "" || index < all.length - 1);
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "" || s === "~" || s === "null") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (s.startsWith('"')) return JSON.parse(s);
  if (s.startsWith("'")) {
    if (s.length < 2 || !s.endsWith("'")) throw new Error("chuỗi ' chưa đóng");
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith("[")) {
    if (!s.endsWith("]")) throw new Error("flow list chưa đóng");
    return splitFlow(s.slice(1, -1)).map(parseScalar);
  }
  if (s === "{}") return {};
  if (s.startsWith("{")) throw new Error("flow map không được hỗ trợ, dùng mapping dạng khối");
  if (s === "|" || s === ">" || /^[|>][+-]?\d*$/.test(s)) throw new Error("block scalar không được hỗ trợ, dùng chuỗi có ngoặc");
  if (s.startsWith("&") || s.startsWith("*") || s.startsWith("!")) throw new Error("anchor, alias và tag không được hỗ trợ");
  return s;
}

const KEY = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*))?$/;
const isItem = (line) => line.body === "-" || line.body.startsWith("- ");

function parseYaml(text) {
  const lines = [];
  text.replace(/^﻿/, "").split(/\r?\n/).forEach((raw, index) => {
    const body = stripComment(raw).replace(/\s+$/, "");
    if (!body.trim() || body.trim() === "---") return;
    const indent = body.length - body.trimStart().length;
    if (body.slice(0, indent).includes("\t")) throw new Error("dòng " + (index + 1) + ": không dùng tab để thụt lề");
    lines.push({ n: index + 1, indent, body: body.trim() });
  });
  let i = 0;
  const fail = (line, message) => { throw new Error("dòng " + line.n + ": " + message); };
  const scalarAt = (line, raw) => {
    try { return parseScalar(raw); } catch (error) { return fail(line, error.message); }
  };
  function block(indent) {
    return isItem(lines[i]) ? sequence(indent) : mapping(indent);
  }
  function mapping(indent) {
    const object = {};
    while (i < lines.length && lines[i].indent === indent && !isItem(lines[i])) {
      const line = lines[i];
      const match = KEY.exec(line.body);
      if (!match) fail(line, "cần dạng `key: value`");
      if (Object.hasOwn(object, match[1])) fail(line, "khóa `" + match[1] + "` bị lặp");
      i++;
      if (match[2] !== undefined && match[2] !== "") object[match[1]] = scalarAt(line, match[2]);
      else if (i < lines.length && lines[i].indent > indent) object[match[1]] = block(lines[i].indent);
      else if (i < lines.length && lines[i].indent === indent && isItem(lines[i])) object[match[1]] = sequence(indent);
      else object[match[1]] = null;
    }
    if (i < lines.length && lines[i].indent > indent) fail(lines[i], "thụt lề không hợp lệ");
    return object;
  }
  function sequence(indent) {
    const array = [];
    while (i < lines.length && lines[i].indent === indent && isItem(lines[i])) {
      const line = lines[i];
      const rest = line.body === "-" ? "" : line.body.slice(2).trim();
      if (rest === "") {
        i++;
        array.push(i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null);
      } else if (KEY.test(rest) && !/^["'[{]/.test(rest)) {
        const childIndent = indent + line.body.length - rest.length;
        lines[i] = { ...line, indent: childIndent, body: rest };
        array.push(mapping(childIndent));
      } else {
        i++;
        array.push(scalarAt(line, rest));
      }
    }
    if (i < lines.length && lines[i].indent > indent) fail(lines[i], "thụt lề không hợp lệ");
    return array;
  }
  if (!lines.length) return {};
  if (lines[0].indent !== 0) fail(lines[0], "dòng đầu không được thụt lề");
  const result = mapping(0);
  if (i < lines.length) fail(lines[i], "nội dung thừa ở cấp gốc");
  return result;
}

// ---------------------------------------------------------------------------
// Package, ledger và máy trạng thái.

const WORKFLOW_DIR = ".agent-workflow";
const STATES = [
  "pending", "assigned", "submitted", "in_review", "returned", "awaiting_ci", "passed",
  "ready_to_queue", "queued", "merged", "cancelled", "blocked", "needs_decision",
];
const HOLD = new Set(["blocked", "needs_decision"]);
const TERMINAL = new Set(["merged", "cancelled"]);
const TRANSITIONS = {
  pending: ["assigned"],
  assigned: ["submitted"],
  returned: ["submitted"],
  submitted: ["in_review"],
  in_review: ["returned", "awaiting_ci", "passed", "ready_to_queue", "submitted"],
  awaiting_ci: ["returned", "passed", "ready_to_queue", "submitted"],
  passed: ["merged", "submitted"],
  ready_to_queue: ["queued", "submitted"],
  queued: ["merged", "returned", "submitted"],
  merged: [],
  cancelled: [],
};
// Các trạng thái mà verdict pass phải gắn với đúng head đã review.
const BOUND_TO_REVIEW = new Set(["awaiting_ci", "passed", "ready_to_queue", "queued"]);
const NEEDS_EVIDENCE = new Set(["awaiting_ci", "passed", "ready_to_queue", "merged"]);
const VERIFY_STATUS = ["confirmed", "proposed", "unavailable"];
const PACKAGE_KEYS = [
  "schema_version", "id", "goal", "milestone", "lane", "depends", "owns", "reads", "out_of_scope",
  "adr_path", "context", "environment", "ask_before", "verify", "done", "human_gate", "max_returns",
];
// SHA đầy đủ (SHA-1 hoặc SHA-256), chữ thường, để so sánh trực tiếp không nhầm.
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function repositoryRoot(target) {
  const dir = resolve(target);
  const root = git(stat(dir)?.isDirectory() ? dir : dirname(dir), ["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error("NO_GIT_REPOSITORY: lệnh này cần chạy trong Git repository");
  return realpathSync(root);
}

function pathProblem(value, { allowRoot = false } = {}) {
  if (typeof value !== "string" || value === "") return "phải là chuỗi khác rỗng";
  if (allowRoot && value === ".") return null;
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value)) return "phải là đường dẫn tương đối với root";
  if (value.includes("\\")) return "dùng `/` thay vì `\\`";
  if (/[*?[\]]/.test(value)) return "không dùng glob; ghi tên tệp hoặc thư mục kết thúc bằng `/`";
  if (value.replace(/\/$/, "").split("/").some((part) => part === "" || part === "." || part === "..")) {
    return "không chứa `.`, `..` hoặc `//`";
  }
  return null;
}

const arr = (value) => (Array.isArray(value) ? value : []);

// `outer` bao trọn `inner`: trùng nhau, hoặc `outer` là thư mục chứa `inner`.
function covers(outer, inner) {
  return outer === inner || (outer.endsWith("/") && inner.startsWith(outer));
}

function overlaps(a, b) {
  return covers(a, b) || covers(b, a);
}

// Phạm vi Builder được ghi: `owns` cộng `adr_path` đã cấp.
function writable(data) {
  return [...arr(data.owns), data.adr_path].filter((path) => typeof path === "string" && path !== "");
}

function excluded(data, path) {
  return arr(data.out_of_scope).some((blocked) => typeof blocked === "string" && covers(blocked, path));
}

// Hai gói chỉ xung đột khi phần giao nhau không bị `out_of_scope` của một trong hai loại trừ.
function scopeOverlap(first, second) {
  const pairs = [];
  for (const a of writable(first)) {
    for (const b of writable(second)) {
      if (!overlaps(a, b)) continue;
      const shared = covers(a, b) ? b : a;
      if (excluded(first, shared) || excluded(second, shared)) continue;
      pairs.push([a, b]);
    }
  }
  return pairs;
}

function checkPackage(data, file, report) {
  const error = (code, message) => report.errors.push({ code, file, message });
  if (typeof data !== "object" || data === null || Array.isArray(data)) return error("INVALID_PACKAGE", "package phải là mapping");
  for (const key of Object.keys(data)) {
    if (!PACKAGE_KEYS.includes(key)) report.warnings.push({ code: "UNKNOWN_KEY", file, message: "khóa lạ `" + key + "`" });
  }
  const list = (key, { nonEmpty = false } = {}) => {
    const value = data[key];
    if ((value === undefined || value === null) && !nonEmpty) return [];
    if (!Array.isArray(value)) { error("INVALID_FIELD", "`" + key + "` phải là list"); return []; }
    if (nonEmpty && !value.length) error("EMPTY_FIELD", "`" + key + "` không được rỗng");
    return value;
  };
  if (data.schema_version !== 1) error("INVALID_FIELD", "`schema_version` phải là 1");
  if (typeof data.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(data.id)) error("INVALID_FIELD", "`id` không hợp lệ");
  else if (!/^(.*\/)?([^/]+)\.ya?ml$/i.exec(file)[2].startsWith(data.id)) {
    report.warnings.push({ code: "FILE_NAME", file, message: "nên đặt tên tệp là `" + data.id + ".yaml`" });
  }
  if (typeof data.goal !== "string" || !data.goal.trim()) error("EMPTY_FIELD", "`goal` phải mô tả kết quả cần đạt");
  if (!["sequential", "parallel"].includes(data.lane)) error("INVALID_FIELD", "`lane` phải là `sequential` hoặc `parallel`");
  for (const dep of list("depends")) if (typeof dep !== "string") error("INVALID_FIELD", "`depends` chỉ chứa package id");
  const owns = list("owns", { nonEmpty: true });
  const outOfScope = list("out_of_scope");
  for (const [key, values] of [["owns", owns], ["out_of_scope", outOfScope], ["reads", list("reads")]]) {
    for (const value of values) {
      const problem = pathProblem(value);
      if (problem) error("INVALID_PATH", "`" + key + "`: `" + value + "` " + problem);
    }
  }
  // `out_of_scope` nằm trong `owns` là loại trừ một phần, hợp lệ. Chỉ lỗi khi nó bao trọn một mục `owns`.
  for (const own of owns) {
    const blocked = outOfScope.find((item) => typeof own === "string" && typeof item === "string" && covers(item, own));
    if (blocked) error("SCOPE_CONFLICT", "`owns` `" + own + "` bị `out_of_scope` `" + blocked + "` loại trừ hoàn toàn");
  }
  if (data.adr_path !== null && data.adr_path !== undefined) {
    const problem = pathProblem(data.adr_path);
    if (problem) error("INVALID_PATH", "`adr_path` " + problem);
    else if (data.adr_path.endsWith("/")) error("INVALID_PATH", "`adr_path` phải là một tệp");
    else if (excluded(data, data.adr_path)) error("SCOPE_CONFLICT", "`adr_path` nằm trong `out_of_scope`");
  }
  for (const item of list("context")) {
    if (typeof item?.path !== "string" || typeof item?.why !== "string") error("INVALID_FIELD", "mỗi mục `context` cần `path` và `why`");
  }
  list("environment");
  list("ask_before");
  const ids = new Set();
  for (const item of list("verify", { nonEmpty: true })) {
    if (typeof item !== "object" || item === null) { error("INVALID_VERIFY", "mỗi mục `verify` phải là mapping"); continue; }
    for (const key of ["id", "cwd", "shell", "run", "source"]) {
      if (typeof item[key] !== "string" || !item[key].trim()) error("INVALID_VERIFY", "`verify` `" + (item.id ?? "?") + "` thiếu `" + key + "`");
    }
    if (!VERIFY_STATUS.includes(item.status)) {
      error("INVALID_VERIFY", "`verify` `" + (item.id ?? "?") + "`: `status` phải là " + VERIFY_STATUS.join(" | "));
    } else if (item.status !== "confirmed") {
      report.warnings.push({ code: "UNCONFIRMED_VERIFY", file, message: "`verify` `" + item.id + "` đang là `" + item.status + "`" });
    }
    const problem = pathProblem(item.cwd, { allowRoot: true });
    if (typeof item.cwd === "string" && problem) error("INVALID_VERIFY", "`verify` `" + item.id + "`: `cwd` " + problem);
    if (ids.has(item.id)) error("INVALID_VERIFY", "`verify` id `" + item.id + "` bị lặp");
    ids.add(item.id);
  }
  for (const item of list("done", { nonEmpty: true })) {
    const ok = (typeof item === "string" && item.trim()) || (typeof item?.criterion === "string" && typeof item?.evidence === "string");
    if (!ok) error("INVALID_DONE", "mỗi mục `done` là chuỗi hoặc có `criterion` và `evidence`");
  }
  if (data.human_gate !== null && data.human_gate !== undefined && typeof data.human_gate !== "string") {
    error("INVALID_FIELD", "`human_gate` là null hoặc mô tả điều kiện cần người duyệt");
  }
  if (!Number.isInteger(data.max_returns) || data.max_returns < 0) error("INVALID_FIELD", "`max_returns` phải là số nguyên ≥ 0");
}

function loadPackages(root, report) {
  const packages = new Map();
  const dir = join(root, WORKFLOW_DIR, "packages");
  if (!stat(dir)?.isDirectory()) {
    report.errors.push({ code: "NOT_SET_UP", file: repoPath(root, dir), message: "chưa có thư mục packages; chạy `setup --apply`" });
    return packages;
  }
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name) && !entry.name.startsWith("_"))
    .map((entry) => entry.name).sort();
  for (const name of files) {
    const file = repoPath(root, join(dir, name));
    let data;
    try {
      data = parseYaml(readFileSync(join(dir, name), "utf8"));
    } catch (error) {
      report.errors.push({ code: "YAML_ERROR", file, message: error.message });
      continue;
    }
    const before = report.errors.length;
    checkPackage(data, file, report);
    if (typeof data?.id !== "string") continue;
    if (packages.has(data.id)) {
      report.errors.push({ code: "DUPLICATE_PACKAGE", file, message: "id `" + data.id + "` đã có ở " + packages.get(data.id).file });
      continue;
    }
    packages.set(data.id, { file, data, valid: report.errors.length === before });
  }
  for (const [id, { file, data }] of packages) {
    for (const dep of arr(data.depends)) {
      if (dep === id) report.errors.push({ code: "SELF_DEPENDENCY", file, message: "`" + id + "` phụ thuộc chính nó" });
      else if (!packages.has(dep)) report.errors.push({ code: "UNKNOWN_DEPENDENCY", file, message: "không tìm thấy package `" + dep + "`" });
    }
  }
  const color = new Map();
  const visit = (id, path) => {
    color.set(id, 1);
    for (const dep of arr(packages.get(id).data.depends)) {
      if (!packages.has(dep) || dep === id) continue;
      if (color.get(dep) === 1) {
        const cycle = [...path.slice(path.indexOf(dep)), dep];
        report.errors.push({ code: "DEPENDENCY_CYCLE", file: packages.get(id).file, message: cycle.join(" → ") });
      } else if (!color.has(dep)) visit(dep, [...path, dep]);
    }
    color.set(id, 2);
  };
  for (const id of packages.keys()) if (!color.has(id)) visit(id, [id]);
  return packages;
}

function freshState() {
  return {
    state: "pending", version: 0, holds_scope: false, return_count: 0, ci_return_count: 0, review_round: 0,
    package_revision: null, base_sha: null, head_sha: null, reviewed_head: null, merge_sha: null,
    held_from: null, resume_to: null, reason: null, last_event_at: null,
  };
}

// Trạng thái thực của gói: khi đang tạm dừng thì là trạng thái ngay trước lúc dừng.
function baseState(st) {
  return HOLD.has(st.state) ? st.held_from : st.state;
}

// Khi tạm dừng chỉ được hẹn quay lại đúng chỗ cũ, một bước hợp lệ tiếp theo, hoặc giao lại.
function resumeTargets(base) {
  return [...new Set([base, ...TRANSITIONS[base], "assigned"])].filter((state) => state !== "cancelled");
}

function activeOthers(states, packages, id) {
  return [...states].filter(([other, st]) => other !== id && st.holds_scope && !TERMINAL.has(st.state))
    .map(([other]) => ({ id: other, data: packages.get(other)?.data ?? {} }));
}

function laneConflict(first, second) {
  return first.lane === "sequential" || second.lane === "sequential";
}

function eventProblems(ev, packages, states, eventIds) {
  const problems = [];
  const need = (cond, message) => { if (!cond) problems.push(message); };
  if (typeof ev !== "object" || ev === null || Array.isArray(ev)) return ["event phải là JSON object"];
  for (const key of ["event_id", "package_id", "operation_id", "from", "to", "package_revision"]) {
    need(typeof ev[key] === "string" && ev[key] !== "", "thiếu `" + key + "`");
  }
  for (const key of ["expected_revision", "review_round"]) need(Number.isInteger(ev[key]), "`" + key + "` phải là số nguyên");
  if (problems.length) return problems;
  if (eventIds.has(ev.event_id)) return ["`event_id` `" + ev.event_id + "` đã ghi trước đó"];
  const pkg = packages.get(ev.package_id);
  if (!pkg) return ["không có package `" + ev.package_id + "`"];
  const st = states.get(ev.package_id);
  if (ev.expected_revision !== st.version) {
    return ["`expected_revision` = " + ev.expected_revision + " nhưng ledger đang ở " + st.version + " (report cũ hoặc trùng)"];
  }
  if (ev.from !== st.state) return ["`from` = `" + ev.from + "` nhưng trạng thái hiện tại là `" + st.state + "`"];
  if (TERMINAL.has(st.state)) return ["package đã `" + st.state + "`, không ghi thêm event"];
  if (!STATES.includes(ev.to)) return ["`to` = `" + ev.to + "` không phải trạng thái hợp lệ"];
  for (const key of ["base_sha", "head_sha", "merge_sha"]) {
    need(ev[key] === undefined || ev[key] === null || SHA.test(ev[key]), "`" + key + "` phải là SHA đầy đủ 40 hoặc 64 ký tự hex thường");
  }
  const base = baseState(st);
  const hasReason = typeof ev.reason === "string" && ev.reason.trim();
  if (ev.to === "cancelled") {
    need(hasReason, "hủy gói cần `reason`");
  } else if (HOLD.has(ev.to)) {
    need(hasReason, "chuyển sang `" + ev.to + "` cần `reason`");
    const targets = resumeTargets(base);
    need(targets.includes(ev.resume_to), "`resume_to` phải là một trong: " + targets.join(", "));
  } else if (HOLD.has(st.state)) {
    need(ev.to === st.resume_to, "đang `" + st.state + "`, chỉ được quay lại `" + st.resume_to + "`");
  } else {
    need(TRANSITIONS[st.state].includes(ev.to), "không được chuyển `" + st.state + "` → `" + ev.to + "`");
  }
  // Revision chỉ được đổi khi giao lại; tạm dừng không mở đường vòng để đổi hợp đồng.
  const changingRevision = st.package_revision && ev.package_revision !== st.package_revision;
  need(!changingRevision || ev.to === "assigned",
    "`package_revision` đang là `" + st.package_revision + "`; muốn đổi thì ghi `needs_decision` với `resume_to: assigned` rồi giao lại");
  const expectedRound = ev.to === "in_review" ? st.review_round + 1 : st.review_round;
  need(ev.review_round === expectedRound, "`review_round` phải là " + expectedRound);
  const data = pkg.data;
  if (ev.to === "assigned") {
    need(typeof ev.base_sha === "string", "giao gói cần `base_sha`");
    for (const dep of arr(data.depends)) {
      need(states.get(dep)?.state === "merged", "dependency `" + dep + "` chưa merged");
    }
    if (data.human_gate) need(typeof ev.human_gate_approved_by === "string" && ev.human_gate_approved_by.trim(),
      "package có `human_gate`; cần `human_gate_approved_by`");
    for (const other of activeOthers(states, packages, ev.package_id)) {
      need(!laneConflict(data, other.data), "`" + other.id + "` đang chạy; gói `sequential` không chạy song song");
      for (const [a, b] of scopeOverlap(data, other.data)) {
        problems.push("scope `" + a + "` chồng với `" + b + "` của `" + other.id + "` đang chạy");
      }
    }
  }
  if (ev.to === "submitted") need(typeof ev.head_sha === "string", "bàn giao cần `head_sha`");
  if (ev.to === "in_review") {
    need(st.head_sha !== null && ev.head_sha === st.head_sha, "review phải ở đúng head đã bàn giao `" + st.head_sha + "`");
  }
  if (base === "in_review" && ev.to === "returned") {
    need(st.return_count < data.max_returns,
      "đã dùng hết " + data.max_returns + " lượt trả về; cần quyết định của người và revision mới");
  }
  if (BOUND_TO_REVIEW.has(ev.to)) {
    need(st.reviewed_head !== null && ev.head_sha === st.reviewed_head,
      "`" + ev.to + "` phải gắn với head đã review `" + st.reviewed_head + "`");
  }
  if (NEEDS_EVIDENCE.has(ev.to)) need(Array.isArray(ev.evidence) && ev.evidence.length, "`" + ev.to + "` cần `evidence`");
  if (ev.to === "merged") need(typeof ev.merge_sha === "string", "chỉ ghi `merged` khi có `merge_sha` từ nhà cung cấp");
  return problems;
}

function applyEvent(ev, st) {
  const base = baseState(st);
  const wasHeld = HOLD.has(st.state);
  const newRevision = st.package_revision !== null && ev.package_revision !== st.package_revision;
  st.version++;
  st.state = ev.to;
  st.last_event_at = ev.at ?? st.last_event_at;
  st.package_revision = ev.package_revision;
  st.review_round = ev.review_round;
  if (HOLD.has(ev.to)) {
    if (!wasHeld) st.held_from = base;
    st.resume_to = ev.resume_to;
    st.reason = ev.reason;
    return;
  }
  st.held_from = null;
  st.resume_to = null;
  st.reason = null;
  if (ev.to === "cancelled") {
    st.reason = ev.reason;
    st.holds_scope = false;
    return;
  }
  if (ev.to === "assigned") {
    st.holds_scope = true;
    st.base_sha = ev.base_sha;
    st.head_sha = null;
    st.reviewed_head = null;
    // Hợp đồng mới thì đếm lại lượt trả về; giao lại cùng revision thì giữ nguyên.
    if (newRevision) {
      st.return_count = 0;
      st.ci_return_count = 0;
    }
  }
  if (ev.to === "submitted") {
    st.head_sha = ev.head_sha;
    st.reviewed_head = null;
  }
  if (ev.to === "in_review") st.reviewed_head = st.head_sha;
  if (ev.to === "returned") {
    if (base === "in_review") st.return_count++;
    else st.ci_return_count++;
  }
  if (ev.to === "merged") {
    st.merge_sha = ev.merge_sha;
    st.holds_scope = false;
  }
}

function replay(root, packages, report) {
  const states = new Map([...packages.keys()].map((id) => [id, freshState()]));
  const eventIds = new Set();
  const file = repoPath(root, join(root, WORKFLOW_DIR, "ledger.jsonl"));
  const path = join(root, WORKFLOW_DIR, "ledger.jsonl");
  if (!stat(path)?.isFile()) {
    report.warnings.push({ code: "LEDGER_MISSING", file, message: "chưa có ledger; mọi gói đang `pending`" });
    return { states, eventIds };
  }
  readFileSync(path, "utf8").split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const where = file + ":" + (index + 1);
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      report.errors.push({ code: "LEDGER_JSON", file: where, message: "dòng không phải JSON" });
      return;
    }
    const problems = eventProblems(ev, packages, states, eventIds);
    if (problems.length) {
      for (const message of problems) report.errors.push({ code: "LEDGER_EVENT", file: where, message });
      return;
    }
    eventIds.add(ev.event_id);
    applyEvent(ev, states.get(ev.package_id));
  });
  return { states, eventIds };
}

function load(target) {
  const root = repositoryRoot(target);
  const report = { errors: [], warnings: [] };
  const packages = loadPackages(root, report);
  const { states, eventIds } = replay(root, packages, report);
  return { root, report, packages, states, eventIds };
}

function validate(target) {
  const { root, report, packages } = load(target);
  const ids = [...packages.keys()];
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) {
      const pairs = scopeOverlap(packages.get(ids[a]).data, packages.get(ids[b]).data);
      if (pairs.length) {
        report.warnings.push({
          code: "SCOPE_OVERLAP", file: packages.get(ids[a]).file,
          message: "`" + ids[a] + "` và `" + ids[b] + "` chồng scope (" + pairs.map((p) => p.join(" ~ ")).join(", ") + "); không chạy cùng lúc",
        });
      }
    }
  }
  return { repository_root: root, packages: ids.length, valid: report.errors.length === 0, ...report };
}

function status(target) {
  const { root, report, packages, states } = load(target);
  const rows = [];
  const ready = [];
  for (const [id, st] of states) {
    const data = packages.get(id).data;
    const row = {
      id, state: st.state, next_expected_revision: st.version, lane: data.lane,
      review_round: st.review_round, returns: st.return_count + "/" + data.max_returns,
      ci_returns: st.ci_return_count, package_revision: st.package_revision, head_sha: st.head_sha,
      merge_sha: st.merge_sha, last_event_at: st.last_event_at,
    };
    if (HOLD.has(st.state)) Object.assign(row, { held_from: st.held_from, reason: st.reason, resume_to: st.resume_to });
    if (st.state === "cancelled") row.reason = st.reason;
    if (st.state === "pending") {
      const waiting = [];
      for (const dep of arr(data.depends)) {
        const depState = states.get(dep)?.state;
        if (depState === "cancelled") waiting.push("dependency `" + dep + "` đã cancelled; cần sửa `depends`");
        else if (depState !== "merged") waiting.push("chờ `" + dep + "` merged");
      }
      if (!packages.get(id).valid) waiting.push("package chưa hợp lệ");
      for (const other of activeOthers(states, packages, id)) {
        if (laneConflict(data, other.data)) waiting.push("`" + other.id + "` đang chạy (sequential)");
        else if (scopeOverlap(data, other.data).length) waiting.push("chồng scope với `" + other.id + "`");
      }
      if (data.human_gate) waiting.push("cần người duyệt: " + data.human_gate);
      row.waiting_for = waiting;
      if (!waiting.length) ready.push(id);
    }
    rows.push(row);
  }
  // Các gói sẵn sàng có thể loại trừ nhau; chỉ ra cặp xung đột và một nhóm giao cùng lúc được.
  const conflicts = [];
  for (let a = 0; a < ready.length; a++) {
    for (let b = a + 1; b < ready.length; b++) {
      const first = packages.get(ready[a]).data;
      const second = packages.get(ready[b]).data;
      if (laneConflict(first, second)) conflicts.push({ packages: [ready[a], ready[b]], reason: "sequential" });
      else if (scopeOverlap(first, second).length) conflicts.push({ packages: [ready[a], ready[b]], reason: "scope" });
    }
  }
  const batch = [];
  for (const id of ready) {
    if (!conflicts.some(({ packages: pair }) => pair.includes(id) && pair.some((other) => batch.includes(other)))) batch.push(id);
  }
  return {
    repository_root: root, packages: rows, ready_to_assign: ready, ready_conflicts: conflicts,
    assignable_together: batch, ...report,
  };
}

function record(target, source) {
  const root = repositoryRoot(target);
  const dir = join(root, WORKFLOW_DIR);
  if (!stat(dir)?.isDirectory()) throw new Error("NOT_SET_UP: chưa có " + WORKFLOW_DIR + "; chạy `setup --apply`");
  const lockPath = join(dir, "ledger.lock");
  let lock;
  try {
    lock = openSync(lockPath, "wx");
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("LEDGER_LOCKED: có writer khác đang ghi. Chỉ xóa " + WORKFLOW_DIR + "/ledger.lock khi chắc chắn không còn writer nào.");
    throw error;
  }
  try {
    const ev = JSON.parse(readFileSync(source === "-" ? 0 : resolve(source), "utf8").replace(/^﻿/, ""));
    if (typeof ev === "object" && ev !== null && !Array.isArray(ev)) {
      ev.event_id ??= randomUUID();
      ev.at ??= new Date().toISOString();
    }
    const { report, packages, states, eventIds } = load(root);
    const ledgerErrors = report.errors.filter((item) => item.code.startsWith("LEDGER"));
    if (ledgerErrors.length) {
      return { recorded: false, reason: "ledger hiện có lỗi; sửa trước khi ghi tiếp", errors: ledgerErrors };
    }
    const pkg = packages.get(ev?.package_id);
    if (pkg && !pkg.valid) {
      return { recorded: false, reason: "package `" + ev.package_id + "` chưa hợp lệ", errors: report.errors.filter((item) => item.file === pkg.file) };
    }
    const problems = eventProblems(ev, packages, states, eventIds);
    if (problems.length) return { recorded: false, errors: problems };
    appendFileSync(join(dir, "ledger.jsonl"), JSON.stringify(ev) + "\n", "utf8");
    applyEvent(ev, states.get(ev.package_id));
    return { recorded: true, event: ev, state: states.get(ev.package_id) };
  } finally {
    closeSync(lock);
    unlinkSync(lockPath);
  }
}

const USAGE = "Usage: node workflow.mjs detect <target> | setup <target> [--apply] | validate <target>"
  + " | status <target> | record <target> <event.json|->";

try {
  const [command, target, arg, ...extra] = process.argv.slice(2);
  const ok = target && !extra.length && (
    (["detect", "validate", "status"].includes(command) && arg === undefined)
    || (command === "setup" && (arg === undefined || arg === "--apply"))
    || (command === "record" && arg !== undefined));
  if (!ok) throw new Error(USAGE);
  const result = {
    detect: () => detect(target),
    setup: () => setup(target, arg === "--apply"),
    validate: () => validate(target),
    status: () => status(target),
    record: () => record(target, arg),
  }[command]();
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (result.valid === false || result.recorded === false || (command === "status" && result.errors.length)) {
    process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
