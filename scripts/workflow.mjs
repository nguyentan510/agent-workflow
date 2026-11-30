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

// ---------------------------------------------------------------------------
// Cấu hình dự án: `agent-workflow.json` ở root repo, phần máy đọc được của lớp ghi đè.
// Phần văn xuôi (ngôn ngữ, quy tắc riêng) nằm trong CLAUDE.md của dự án.

export const SKILL_VERSION = "2.0.0";
const CONFIG_FILE = "agent-workflow.json";
const DEFAULT_CONFIG = {
  schema_version: 1,
  skill_version: SKILL_VERSION,
  project: null,
  workflow_dir: ".agent-workflow",
  remote: "origin",
  base_branch: "main",
  enum_style: "snake",
  lanes: ["A", "B", "C"],
  models: {
    orchestrator: { model: "claude-opus-5-5", effort: "medium" },
    builder: { model: "claude-sonnet-5-5", effort: "medium" },
    reviewer: { model: "claude-sonnet-5-5", effort: "medium" },
  },
  sequential_slot: 1,
  session_reset: { builder_max_packages: 3, reviewer_max_reviews: 5, on_auto_compaction: true },
  state_write: "pr",
  state_paths: [],
  checks: [],
  capabilities: {},
};
const ROLES = ["orchestrator", "builder", "reviewer"];
const MODEL_ALIASES = ["opus", "sonnet", "haiku", "fable"];

function readConfig(root, report) {
  const path = join(root, CONFIG_FILE);
  if (!stat(path)?.isFile()) {
    report?.warnings.push({ code: "CONFIG_MISSING", file: CONFIG_FILE, message: "chưa có cấu hình; dùng mặc định" });
    return structuredClone(DEFAULT_CONFIG);
  }
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  } catch {
    report?.errors.push({ code: "CONFIG_JSON", file: CONFIG_FILE, message: "không phải JSON hợp lệ" });
    return structuredClone(DEFAULT_CONFIG);
  }
  const config = { ...structuredClone(DEFAULT_CONFIG), ...data };
  const error = (message) => report?.errors.push({ code: "CONFIG_INVALID", file: CONFIG_FILE, message });
  if (!["snake", "kebab"].includes(config.enum_style)) error("`enum_style` phải là `snake` hoặc `kebab`");
  if (typeof config.project !== "string" || !/^[a-z0-9][a-z0-9._-]*$/.test(config.project)) {
    error("`project` phải là tên ngắn viết thường, dùng làm tiền tố tên phiên");
  }
  const dirProblem = pathProblem(config.workflow_dir);
  if (dirProblem) error("`workflow_dir` " + dirProblem);
  if (!Array.isArray(config.lanes) || !config.lanes.length || config.lanes.some((lane) => typeof lane !== "string" || lane === "sequential")) {
    error("`lanes` là list tên làn khác rỗng, không chứa `sequential`");
  }
  if (!["direct", "pr"].includes(config.state_write)) error("`state_write` phải là `direct` hoặc `pr`");
  for (const role of ROLES) {
    const entry = config.models?.[role];
    const model = entry?.model;
    if (typeof model !== "string") { error("`models." + role + ".model` bị thiếu"); continue; }
    if (!model.startsWith("claude-") && !MODEL_ALIASES.includes(model)) {
      report?.errors.push({ code: "CROSS_MODEL", file: CONFIG_FILE, message: "`models." + role + "` = `" + model + "`: chỉ dùng model Claude" });
    }
  }
  return config;
}

// Enum lưu nội bộ ở dạng snake_case; dự án chọn cách viết trong file qua `enum_style`.
const toCanon = (value) => (typeof value === "string" ? value.replace(/-/g, "_") : value);
function toStyle(config, value) {
  return typeof value === "string" && config.enum_style === "kebab" ? value.replace(/_/g, "-") : value;
}
function styleMessage(config, message) {
  if (config.enum_style !== "kebab") return message;
  return message.replace(/`([a-z]+(?:_[a-z]+)+)`/g, (match, word) => (STATES.includes(word) ? "`" + toStyle(config, word) + "`" : match));
}

const asset = (name) => () => readFileSync(new URL("../assets/" + name, import.meta.url), "utf8");

function scaffold(config) {
  const dir = config.workflow_dir;
  const protocol = readFileSync(new URL("../references/protocol.md", import.meta.url), "utf8");
  return [
    [CONFIG_FILE, () => JSON.stringify(config, null, 2) + "\n"],
    ["docs/agents.md", () => "<!-- Sinh từ skill agent-workflow " + SKILL_VERSION
      + ". Tệp này là giao thức của dự án; ghi đè đặt trong CLAUDE.md và " + CONFIG_FILE + ". -->\n\n" + protocol],
    [dir + "/events.jsonl", () => ""],
    [dir + "/.gitignore", () => "events.lock\n"],
    [dir + "/packages/_template.yaml", asset("package.template.yaml")],
    [dir + "/packages/_example.yaml", asset("package.example.yaml")],
    [dir + "/templates/handoff.md", asset("handoff.template.md")],
    [dir + "/templates/review.md", asset("review.template.md")],
    [dir + "/templates/claude-md-overrides.md", asset("claude-md-overrides.md")],
  ];
}

function setup(target, apply, project) {
  const detected = detect(target);
  const root = detected.repository_root;
  if (!root) throw new Error("NO_GIT_REPOSITORY: setup requires a Git repository");
  const report = { errors: [], warnings: [] };
  const existing = stat(join(root, CONFIG_FILE))?.isFile();
  const config = existing ? readConfig(root, report) : { ...structuredClone(DEFAULT_CONFIG), project: project ?? null };
  if (!existing && !project) {
    throw new Error("PROJECT_REQUIRED: lần setup đầu cần `--project <tên>` (tiền tố tên phiên, ví dụ okol)");
  }
  if (report.errors.length) throw new Error("CONFIG_INVALID: " + report.errors.map((e) => e.message).join("; "));
  const actions = scaffold(config).map(([path, contents]) => {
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
    skill_version: SKILL_VERSION,
    mode: apply ? "applied" : "preview",
    files: actions.map(({ path, content }) => ({
      path, action: content === null ? "preserve" : apply ? "created" : "create",
    })),
    next: "Gộp nội dung " + config.workflow_dir + "/templates/claude-md-overrides.md vào CLAUDE.md của dự án.",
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
// Package, sổ event và máy trạng thái.

// Cấu hình của lần chạy hiện tại; `load` nạp từ repo.
let CONFIG = structuredClone(DEFAULT_CONFIG);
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
  if (data.lane !== "sequential" && !CONFIG.lanes.includes(data.lane)) {
    error("INVALID_FIELD", "`lane` phải là `sequential` hoặc một làn trong cấu hình: " + CONFIG.lanes.join(", "));
  }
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
  const dir = join(root, CONFIG.workflow_dir, "packages");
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

// Gói `sequential` chạy một mình; mỗi làn có đúng một Builder nên mỗi làn chỉ một gói chạy cùng lúc.
function laneConflict(first, second) {
  if (first.lane === "sequential" || second.lane === "sequential") return "sequential";
  if (first.lane === second.lane) return "lane";
  return null;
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
    return ["`expected_revision` = " + ev.expected_revision + " nhưng sổ event đang ở " + st.version + " (report cũ hoặc trùng)"];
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
      const lane = laneConflict(data, other.data);
      need(!lane, lane === "lane"
        ? "`" + other.id + "` đang chạy trên làn `" + data.lane + "`; mỗi làn một gói"
        : "`" + other.id + "` đang chạy; gói `sequential` không chạy song song");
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

function eventsPath(root) {
  return join(root, CONFIG.workflow_dir, "events.jsonl");
}

// Đưa event về enum nội bộ (snake_case); báo lỗi nếu viết sai kiểu dự án đã chọn.
function normalizeEvent(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ev: raw, problems: [] };
  const ev = { ...raw };
  const problems = [];
  for (const key of ["from", "to", "resume_to"]) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const wrong = CONFIG.enum_style === "kebab" ? value.includes("_") : value.includes("-");
    if (wrong) problems.push("`" + key + "` = `" + value + "` sai kiểu enum `" + CONFIG.enum_style + "` của dự án");
    ev[key] = toCanon(value);
  }
  return { ev, problems };
}

function replay(root, packages, report) {
  const states = new Map([...packages.keys()].map((id) => [id, freshState()]));
  const eventIds = new Set();
  const path = eventsPath(root);
  const file = repoPath(root, path);
  if (!stat(path)?.isFile()) {
    report.warnings.push({ code: "EVENTS_MISSING", file, message: "chưa có sổ event; mọi gói đang `pending`" });
    return { states, eventIds };
  }
  readFileSync(path, "utf8").split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const where = file + ":" + (index + 1);
    let raw;
    try {
      raw = JSON.parse(line);
    } catch {
      report.errors.push({ code: "EVENT_JSON", file: where, message: "dòng không phải JSON" });
      return;
    }
    const { ev, problems: styleProblems } = normalizeEvent(raw);
    const problems = [...styleProblems, ...eventProblems(ev, packages, states, eventIds)];
    if (problems.length) {
      for (const message of problems) report.errors.push({ code: "EVENT_INVALID", file: where, message: styleMessage(CONFIG, message) });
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
  CONFIG = readConfig(root, report);
  if (CONFIG.skill_version !== SKILL_VERSION) {
    report.warnings.push({
      code: "SKILL_VERSION", file: CONFIG_FILE,
      message: "dự án dựng từ skill " + CONFIG.skill_version + ", script là " + SKILL_VERSION + "; so docs/agents.md với protocol mới",
    });
  }
  const packages = loadPackages(root, report);
  const { states, eventIds } = replay(root, packages, report);
  return { root, report, packages, states, eventIds };
}

function shown(st) {
  return {
    ...st,
    state: toStyle(CONFIG, st.state),
    held_from: toStyle(CONFIG, st.held_from),
    resume_to: toStyle(CONFIG, st.resume_to),
  };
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
  return { repository_root: root, skill_version: SKILL_VERSION, packages: ids.length, valid: report.errors.length === 0, ...report };
}

function status(target) {
  const { root, report, packages, states } = load(target);
  const rows = [];
  const ready = [];
  for (const [id, st] of states) {
    const data = packages.get(id).data;
    const row = {
      id, state: toStyle(CONFIG, st.state), next_expected_revision: st.version, lane: data.lane,
      session: sessionName(data, "builder"),
      review_round: st.review_round, returns: st.return_count + "/" + data.max_returns,
      ci_returns: st.ci_return_count, package_revision: st.package_revision, head_sha: st.head_sha,
      merge_sha: st.merge_sha, last_event_at: st.last_event_at,
    };
    if (HOLD.has(st.state)) {
      Object.assign(row, { held_from: toStyle(CONFIG, st.held_from), reason: st.reason, resume_to: toStyle(CONFIG, st.resume_to) });
    }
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
        const lane = laneConflict(data, other.data);
        if (lane) waiting.push("`" + other.id + "` đang chạy (" + lane + ")");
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
      const lane = laneConflict(first, second);
      if (lane) conflicts.push({ packages: [ready[a], ready[b]], reason: lane });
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
  CONFIG = readConfig(root);
  const dir = join(root, CONFIG.workflow_dir);
  if (!stat(dir)?.isDirectory()) throw new Error("NOT_SET_UP: chưa có " + CONFIG.workflow_dir + "; chạy `setup --apply`");
  const lockPath = join(dir, "events.lock");
  let lock;
  try {
    lock = openSync(lockPath, "wx");
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error("EVENTS_LOCKED: có writer khác đang ghi. Chỉ xóa " + CONFIG.workflow_dir + "/events.lock khi chắc chắn không còn writer nào.");
    }
    throw error;
  }
  try {
    const raw = JSON.parse(readFileSync(source === "-" ? 0 : resolve(source), "utf8").replace(/^﻿/, ""));
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      raw.event_id ??= randomUUID();
      raw.at ??= new Date().toISOString();
    }
    const { report, packages, states, eventIds } = load(root);
    const eventErrors = report.errors.filter((item) => item.code.startsWith("EVENT"));
    if (eventErrors.length) return { recorded: false, reason: "sổ event hiện có lỗi; sửa trước khi ghi tiếp", errors: eventErrors };
    const pkg = packages.get(raw?.package_id);
    if (pkg && !pkg.valid) {
      return { recorded: false, reason: "package `" + raw.package_id + "` chưa hợp lệ", errors: report.errors.filter((item) => item.file === pkg.file) };
    }
    const { ev, problems: styleProblems } = normalizeEvent(raw);
    const problems = [...styleProblems, ...eventProblems(ev, packages, states, eventIds)];
    if (problems.length) return { recorded: false, errors: problems.map((message) => styleMessage(CONFIG, message)) };
    appendFileSync(eventsPath(root), JSON.stringify(raw) + "\n", "utf8");
    applyEvent(ev, states.get(ev.package_id));
    return { recorded: true, event: raw, state: shown(states.get(ev.package_id)) };
  } finally {
    closeSync(lock);
    unlinkSync(lockPath);
  }
}

// ---------------------------------------------------------------------------
// Phiên cố định và phiếu giao việc.

function sessionName(data, role) {
  if (role === "orchestrator") return CONFIG.project + "/orchestrator";
  if (role === "reviewer") return CONFIG.project + "/reviewer";
  const index = CONFIG.lanes.indexOf(data.lane);
  return CONFIG.project + "/builder-" + (index >= 0 ? index + 1 : CONFIG.sequential_slot ?? 1);
}

const ALWAYS_ASK = "(luôn có) đặt quy ước mới; đổi hợp đồng; ghi ngoài owns; số đo trái giả định thiết kế; câu cần xem hoặc nghe";

function reviewFile(id, round) {
  return CONFIG.workflow_dir + "/review/" + id + (round > 1 ? ".r" + round : "") + ".md";
}

function ticket(target, id, role, reportTo, revision) {
  const { report, packages, states } = load(target);
  if (!["builder", "reviewer"].includes(role)) throw new Error("ROLE_REQUIRED: `--role builder` hoặc `--role reviewer`");
  if (typeof reportTo !== "string" || !reportTo.trim()) throw new Error("REPORT_TO_REQUIRED: cần `--report-to <session-id của Orchestrator>`");
  const pkg = packages.get(id);
  if (!pkg) throw new Error("UNKNOWN_PACKAGE: không có package `" + id + "`");
  if (!pkg.valid) throw new Error("INVALID_PACKAGE: chạy `validate` và sửa " + pkg.file + " trước");
  const eventErrors = report.errors.filter((item) => item.code.startsWith("EVENT"));
  if (eventErrors.length) throw new Error("EVENTS_INVALID: sổ event đang lỗi; chạy `validate`");
  const st = states.get(id);
  const allowed = role === "builder" ? ["pending", "assigned", "returned"] : ["submitted", "in_review"];
  if (!allowed.includes(st.state)) {
    throw new Error("WRONG_STATE: phiếu " + role + " cần gói ở " + allowed.map((s) => toStyle(CONFIG, s)).join(" | ")
      + ", hiện là " + toStyle(CONFIG, st.state));
  }
  const data = pkg.data;
  const round = role === "reviewer" && st.state === "in_review" ? st.review_round : st.review_round + 1;
  const ticketId = id + "-" + role + "-r" + round + "-v" + st.version;
  const list = (values) => (arr(values).length ? arr(values).join(", ") : "-");
  const lines = (values, render) => (arr(values).length ? arr(values).map(render) : ["-"]);
  let roundContext = "-";
  if (role === "builder" && round > 1) {
    roundContext = "Sửa theo báo cáo Reviewer lượt " + (round - 1) + ": " + reviewFile(id, round - 1)
      + ". Head đã duyệt: " + (st.reviewed_head ?? st.head_sha ?? "-") + ".";
  }
  if (role === "reviewer") {
    roundContext = "Duyệt head " + st.head_sha + ". Ghi báo cáo vào " + reviewFile(id, round) + "."
      + (round > 1 ? " Lượt trước: " + reviewFile(id, round - 1) + "." : "");
  }
  const identity = [
    "ticket_id: " + ticketId,
    "role: " + role,
    "session: " + sessionName(data, role),
    "package: " + id,
    "package_revision: " + (revision ?? st.package_revision ?? "-"),
    "round: " + round,
    "branch: wp/" + id.toLowerCase(),
    "lane: " + data.lane,
    role === "reviewer" ? "head_sha: " + st.head_sha : "base: " + CONFIG.remote + "/" + CONFIG.base_branch,
  ];
  return [
    "Bỏ qua ngữ cảnh của gói trước; chỉ dựa vào phiếu này và file gói.",
    "",
    "# " + role.toUpperCase() + " " + id + " r" + round,
    "",
    "## 1. identity", ...identity,
    "",
    "## 2. goal", data.goal,
    "",
    "## 3. scope",
    "owns: " + list(data.owns),
    "reads: " + list(data.reads),
    "out_of_scope: " + list(data.out_of_scope),
    "adr: " + (data.adr_path ?? "-"),
    "",
    "## 4. context",
    ...lines(data.context, (item) => "- " + item.path + ": " + item.why),
    ...arr(data.environment).map((item) => "- env: " + item),
    "",
    "## 5. round_context", roundContext,
    "",
    "## 6. done_when",
    "verify:", ...lines(data.verify, (item) => "- [" + item.id + "] (cwd " + item.cwd + ", " + item.shell + ") " + item.run),
    "done:", ...lines(data.done, (item) => "- " + (typeof item === "string" ? item : item.criterion + " | bằng chứng: " + item.evidence)),
    "",
    "## 7. ask_before",
    ...arr(data.ask_before).map((item) => "- " + item), "- " + ALWAYS_ASK,
    "",
    "## 8. report",
    "report_to: " + reportTo,
    "ack: trả lời `ACK " + ticketId + "` cho report_to ngay khi nhận phiếu",
    "format: dòng đầu `" + role.toUpperCase() + " " + id + " r" + round + ": <status>`, các khoá theo docs/agents.md mục Báo cáo",
    "read_first: CLAUDE.md, docs/agents.md, " + pkg.file,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Khóa dùng chung giữa các phiên: một ref Git trên remote. Tạo ref không `--force`
// là thao tác nguyên tử, nên hai phiên không cùng giữ được một khóa.

function gitRun(root, args, input) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", input, windowsHide: true,
    env: {
      ...process.env, GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "agent-workflow", GIT_AUTHOR_EMAIL: "agent-workflow@localhost",
      GIT_COMMITTER_NAME: "agent-workflow", GIT_COMMITTER_EMAIL: "agent-workflow@localhost",
    },
  });
  if (result.error) throw result.error;
  return { ok: result.status === 0, out: result.stdout.trim(), err: result.stderr.trim() };
}

function leaseRef(name) {
  return "refs/heads/agent-lease/" + CONFIG.project + "/" + name;
}

function readLease(root, name) {
  const ref = leaseRef(name);
  const listed = gitRun(root, ["ls-remote", CONFIG.remote, ref]);
  if (!listed.ok) throw new Error("REMOTE_ERROR: " + listed.err);
  if (!listed.out) return { name, ref, held: false };
  const sha = listed.out.split(/\s+/)[0];
  const fetched = gitRun(root, ["fetch", "--quiet", CONFIG.remote, ref]);
  if (!fetched.ok) throw new Error("REMOTE_ERROR: " + fetched.err);
  const message = gitRun(root, ["log", "-1", "--format=%B", sha]).out;
  const field = (key) => new RegExp("^" + key + ": (.*)$", "m").exec(message)?.[1] ?? null;
  return { name, ref, held: true, sha, holder: field("holder"), at: field("at") };
}

function lease(target, action, name, holder) {
  const root = repositoryRoot(target);
  const report = { errors: [], warnings: [] };
  CONFIG = readConfig(root, report);
  if (report.errors.length) throw new Error("CONFIG_INVALID: " + report.errors.map((e) => e.message).join("; "));
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name ?? "")) throw new Error("LEASE_NAME: tên khóa viết thường, ví dụ `orchestrator`, `perf`");
  if (action === "show") return readLease(root, name);
  if (typeof holder !== "string" || !holder.trim()) throw new Error("HOLDER_REQUIRED: cần `--holder <session-id>`");
  const current = readLease(root, name);
  if (action === "acquire") {
    if (current.held) return { ...current, acquired: current.holder === holder };
    const tree = gitRun(root, ["mktree"], "").out;
    const at = new Date().toISOString();
    const commit = gitRun(root, ["commit-tree", tree, "-m", "agent-lease\n\nholder: " + holder + "\nname: " + name + "\nat: " + at]);
    if (!commit.ok) throw new Error("GIT_ERROR: " + commit.err);
    const pushed = gitRun(root, ["push", "--quiet", CONFIG.remote, commit.out + ":" + current.ref]);
    if (pushed.ok) return { name, ref: current.ref, held: true, holder, at, acquired: true };
    const after = readLease(root, name);
    return { ...after, acquired: after.holder === holder };
  }
  if (action === "release") {
    if (!current.held) return { ...current, released: true };
    if (current.holder !== holder) {
      return { ...current, released: false, reason: "khóa thuộc `" + current.holder + "`; chỉ người giữ hoặc chủ dự án được gỡ" };
    }
    const pushed = gitRun(root, ["push", "--quiet", "--force-with-lease=" + current.ref + ":" + current.sha, CONFIG.remote, ":" + current.ref]);
    if (!pushed.ok) return { ...current, released: false, reason: pushed.err };
    return { name, ref: current.ref, held: false, released: true };
  }
  throw new Error("LEASE_ACTION: dùng acquire | release | show");
}

// ---------------------------------------------------------------------------

const USAGE = [
  "Usage: node workflow.mjs <command> ...",
  "  detect <target>",
  "  setup <target> [--project <name>] [--apply]",
  "  validate <target>",
  "  status <target>",
  "  record <target> <event.json|->",
  "  ticket <target> <package-id> --role builder|reviewer --report-to <session-id> [--revision <rev>]",
  "  lease <target> acquire|release|show <name> [--holder <session-id>]",
].join("\n");

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") flags.apply = true;
    else if (arg.startsWith("--")) {
      if (i + 1 >= argv.length) throw new Error(USAGE);
      flags[arg.slice(2)] = argv[++i];
    } else positional.push(arg);
  }
  return { positional, flags };
}

const COMMANDS = {
  detect: { args: 1, flags: [], run: ([target]) => detect(target) },
  setup: { args: 1, flags: ["apply", "project"], run: ([target], f) => setup(target, f.apply === true, f.project) },
  validate: { args: 1, flags: [], run: ([target]) => validate(target) },
  status: { args: 1, flags: [], run: ([target]) => status(target) },
  record: { args: 2, flags: [], run: ([target, source]) => record(target, source) },
  ticket: {
    args: 2, flags: ["role", "report-to", "revision"],
    run: ([target, id], f) => ticket(target, id, f.role, f["report-to"], f.revision),
  },
  lease: { args: 3, flags: ["holder"], run: ([target, action, name], f) => lease(target, action, name, f.holder) },
};

try {
  const [command, ...rest] = process.argv.slice(2);
  const spec = COMMANDS[command];
  if (!spec) throw new Error(USAGE);
  const { positional, flags } = parseArgs(rest);
  if (positional.length !== spec.args || Object.keys(flags).some((key) => !spec.flags.includes(key))) throw new Error(USAGE);
  const result = spec.run(positional, flags);
  if (typeof result === "string") {
    process.stdout.write(result);
  } else {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    const failed = result.valid === false || result.recorded === false || result.acquired === false
      || result.released === false || (command === "status" && result.errors.length);
    if (failed) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
