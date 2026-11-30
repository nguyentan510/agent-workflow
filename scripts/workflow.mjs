// agent-workflow 3.0.0: CLI không dependency. GitHub là nguồn sự thật; CLI chỉ kiểm file gói,
// kiểm phạm vi của PR và suy trạng thái từ PR.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const VERSION = "3.0.0";
const WORK_DIR = "work";

function stat(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error) throw result.error;
  return { ok: result.status === 0, out: result.stdout, err: (result.stderr ?? "").trim() };
}

function git(root, args) {
  const result = run("git", ["--no-optional-locks", "-C", root, ...args]);
  if (!result.ok) throw new Error("GIT_ERROR: git " + args.join(" ") + ": " + result.err);
  return result.out;
}

function repoRoot(target) {
  const dir = resolve(target);
  const result = run("git", ["-C", stat(dir)?.isDirectory() ? dir : dirname(dir), "rev-parse", "--show-toplevel"]);
  if (!result.ok) throw new Error("NO_GIT_REPOSITORY: cần chạy trong Git repository");
  return realpathSync(result.out.trim());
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
// File gói `work/<id>.yaml`.

const REQUIRED = ["id", "goal", "owns", "verify", "done"];
const OPTIONAL = ["depends", "context", "ask_before", "human_gate", "human_approved_by"];
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function pathProblem(value) {
  if (typeof value !== "string" || value === "") return "phải là chuỗi khác rỗng";
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value)) return "phải là đường dẫn tương đối với root";
  if (value.includes("\\")) return "dùng `/` thay vì `\\`";
  if (/[*?[\]]/.test(value)) return "không dùng glob; ghi tên tệp hoặc thư mục kết thúc bằng `/`";
  if (value.replace(/\/$/, "").split("/").some((part) => part === "" || part === "." || part === "..")) {
    return "không chứa `.`, `..` hoặc `//`";
  }
  return null;
}

const arr = (value) => (Array.isArray(value) ? value : []);
const covers = (outer, inner) => outer === inner || (outer.endsWith("/") && inner.startsWith(outer));
const overlaps = (a, b) => covers(a, b) || covers(b, a);

function ownsOverlap(first, second) {
  const pairs = [];
  for (const a of arr(first.owns)) for (const b of arr(second.owns)) if (overlaps(a, b)) pairs.push(a + " ~ " + b);
  return pairs;
}

function checkPackage(data, file, report) {
  const error = (message) => report.errors.push({ file, message });
  if (typeof data !== "object" || data === null || Array.isArray(data)) return error("file gói phải là mapping");
  for (const key of Object.keys(data)) {
    if (!REQUIRED.includes(key) && !OPTIONAL.includes(key)) report.warnings.push({ file, message: "khóa lạ `" + key + "`" });
  }
  if (typeof data.id !== "string" || !ID.test(data.id)) error("`id` không hợp lệ");
  else if (file.split("/").pop().replace(/\.ya?ml$/i, "") !== data.id) error("tên file phải là `" + data.id + ".yaml`");
  if (typeof data.goal !== "string" || !data.goal.trim()) error("`goal` phải mô tả kết quả cần đạt");
  for (const key of ["owns", "verify", "done"]) {
    if (!Array.isArray(data[key]) || !data[key].length) error("`" + key + "` phải là list khác rỗng");
    else if (data[key].some((item) => typeof item !== "string" || !item.trim())) error("`" + key + "` chỉ chứa chuỗi khác rỗng");
  }
  for (const own of arr(data.owns)) {
    const problem = pathProblem(own);
    if (problem) error("`owns` `" + own + "` " + problem);
    else if (own === WORK_DIR + "/" || own.startsWith(WORK_DIR + "/")) error("`owns` không được chứa file gói (`" + own + "`)");
  }
  for (const key of ["depends", "context", "ask_before"]) {
    if (data[key] === undefined || data[key] === null) continue;
    if (!Array.isArray(data[key]) || data[key].some((item) => typeof item !== "string")) error("`" + key + "` phải là list chuỗi");
  }
  for (const key of ["human_gate", "human_approved_by"]) {
    if (data[key] !== undefined && data[key] !== null && typeof data[key] !== "string") error("`" + key + "` là null hoặc chuỗi");
  }
}

// Đọc gói từ cây làm việc, hoặc từ một ref Git (`check-scope` đọc từ nhánh chính để PR không tự nới `owns`).
function readPackages(root, ref) {
  const report = { errors: [], warnings: [] };
  const packages = new Map();
  let names;
  if (ref) {
    names = git(root, ["ls-tree", "-z", "--name-only", ref, "--", WORK_DIR + "/"]).split("\0").filter(Boolean)
      .map((path) => path.slice(WORK_DIR.length + 1));
  } else {
    const dir = join(root, WORK_DIR);
    if (!stat(dir)?.isDirectory()) {
      report.errors.push({ file: WORK_DIR, message: "chưa có thư mục `work/`; chạy `init --apply`" });
      return { packages, report };
    }
    names = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  }
  for (const name of names.filter((n) => /\.ya?ml$/i.test(n) && !n.startsWith("_")).sort()) {
    const file = WORK_DIR + "/" + name;
    let data;
    try {
      const text = ref ? git(root, ["show", ref + ":" + file]) : readFileSync(join(root, file), "utf8");
      data = parseYaml(text);
    } catch (error) {
      report.errors.push({ file, message: error.message });
      continue;
    }
    const before = report.errors.length;
    checkPackage(data, file, report);
    if (typeof data?.id !== "string") continue;
    const key = data.id.toLowerCase();
    if (packages.has(key)) {
      report.errors.push({ file, message: "id `" + data.id + "` trùng với " + packages.get(key).file });
      continue;
    }
    packages.set(key, { id: data.id, file, data, valid: report.errors.length === before });
  }
  return { packages, report };
}

// Tập gói mà `id` phụ thuộc, trực tiếp hoặc gián tiếp.
function ancestors(packages, id, seen = new Set()) {
  for (const dep of arr(packages.get(id)?.data.depends)) {
    const key = dep.toLowerCase();
    if (!seen.has(key)) { seen.add(key); ancestors(packages, key, seen); }
  }
  return seen;
}

function validate(target) {
  const root = repoRoot(target);
  const { packages, report } = readPackages(root);
  for (const [key, { id, file, data }] of packages) {
    for (const dep of arr(data.depends)) {
      if (dep.toLowerCase() === key) report.errors.push({ file, message: "`" + id + "` phụ thuộc chính nó" });
      else if (!packages.has(dep.toLowerCase())) report.errors.push({ file, message: "không có gói `" + dep + "` trong `depends`" });
    }
    if (ancestors(packages, key).has(key)) report.errors.push({ file, message: "`depends` của `" + id + "` tạo vòng" });
    if (data.human_gate && !data.human_approved_by) {
      report.warnings.push({ file, message: "có `human_gate`; chưa giao được tới khi có `human_approved_by`" });
    }
  }
  // Hai gói độc lập (không gói nào phụ thuộc gói kia) mà chồng `owns` thì không chạy song song được.
  const keys = [...packages.keys()];
  for (let a = 0; a < keys.length; a++) {
    for (let b = a + 1; b < keys.length; b++) {
      if (ancestors(packages, keys[a]).has(keys[b]) || ancestors(packages, keys[b]).has(keys[a])) continue;
      const pairs = ownsOverlap(packages.get(keys[a]).data, packages.get(keys[b]).data);
      if (pairs.length) {
        report.warnings.push({
          file: packages.get(keys[a]).file,
          message: "`" + packages.get(keys[a]).id + "` và `" + packages.get(keys[b]).id + "` chồng `owns` (" + pairs.join(", ") + "); không chạy song song",
        });
      }
    }
  }
  return { version: VERSION, packages: packages.size, valid: report.errors.length === 0, ...report };
}

// ---------------------------------------------------------------------------
// `check-scope`: mọi file PR đổi phải nằm trong `owns` của file gói trên nhánh chính.

function packageKey(idOrBranch) {
  return idOrBranch.replace(/^(refs\/heads\/)?wp\//, "").toLowerCase();
}

function checkScope(target, idOrBranch, base, head) {
  const root = repoRoot(target);
  base ??= "origin/" + (process.env.GITHUB_BASE_REF || "main");
  head ??= "HEAD";
  const { packages, report } = readPackages(root, base);
  const pkg = packages.get(packageKey(idOrBranch));
  if (!pkg) return { valid: false, base, head, errors: ["không có `" + WORK_DIR + "/<id>.yaml` cho `" + idOrBranch + "` trên `" + base + "`"] };
  if (!pkg.valid) return { valid: false, base, head, package: pkg.id, errors: report.errors.filter((e) => e.file === pkg.file).map((e) => e.message) };
  const changed = git(root, ["diff", "--name-only", "--no-renames", "-z", base + "..." + head]).split("\0").filter(Boolean);
  const outside = changed.filter((path) => !pkg.data.owns.some((own) => covers(own, path)));
  return { valid: outside.length === 0, package: pkg.id, base, head, owns: pkg.data.owns, changed, outside };
}

// ---------------------------------------------------------------------------
// `status`: suy trạng thái từng gói từ PR của branch `wp/<id>`.

function repoSlug(root) {
  const url = git(root, ["remote", "get-url", "origin"]).trim();
  const match = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url) ?? /\/git\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (!match) throw new Error("REPO_UNKNOWN: không đọc được owner/repo từ remote `origin`; dùng `--repo owner/repo`");
  return match[1] + "/" + match[2];
}

function fetchPulls(root, repo) {
  const pulls = [];
  for (let page = 1; ; page++) {
    const result = run("gh", ["api", "repos/" + repo + "/pulls?state=all&per_page=100&page=" + page], root);
    if (!result.ok) throw new Error("GH_ERROR: " + result.err);
    const batch = JSON.parse(result.out);
    pulls.push(...batch);
    if (batch.length < 100) return pulls;
  }
}

const ACTIVE = new Set(["building", "in_review", "changes_requested", "passed"]);

function prState(pr) {
  if (pr.merged_at) return "merged";
  if (pr.state !== "open") return "closed";
  if (pr.draft) return "building";
  const labels = arr(pr.labels).map((label) => label.name);
  if (labels.includes("review-pass")) return "passed";
  if (labels.includes("changes-requested")) return "changes_requested";
  return "in_review";
}

// Mỗi gói lấy PR đang mở nếu có, không thì PR đã gộp, không thì PR đóng mới nhất.
function pickPull(pulls) {
  const rank = (pr) => (pr.state === "open" ? 2 : pr.merged_at ? 1 : 0);
  return [...pulls].sort((a, b) => rank(b) - rank(a) || b.number - a.number)[0];
}

function status(target, pullsFile, repo) {
  const root = repoRoot(target);
  const { packages, report } = readPackages(root);
  const pulls = pullsFile ? JSON.parse(readFileSync(resolve(pullsFile), "utf8")) : fetchPulls(root, repo ?? repoSlug(root));
  const byKey = new Map();
  for (const pr of pulls) {
    const ref = pr.head?.ref ?? "";
    if (!ref.startsWith("wp/")) continue;
    const key = packageKey(ref);
    byKey.set(key, [...(byKey.get(key) ?? []), pr]);
  }
  const rows = new Map();
  for (const [key, { id }] of packages) {
    const pr = byKey.has(key) ? pickPull(byKey.get(key)) : null;
    const state = pr ? prState(pr) : null;
    rows.set(key, {
      id, state, pr: pr?.number ?? null, url: pr?.html_url ?? null, head_sha: pr?.head?.sha ?? null,
      ...(state === "closed" ? { note: "PR #" + pr.number + " đã đóng không gộp" } : {}),
    });
  }
  const active = [...rows].filter(([, row]) => ACTIVE.has(row.state)).map(([key]) => key);
  const ready = [];
  for (const [key, row] of rows) {
    if (row.state && row.state !== "closed") continue;
    const { data, valid } = packages.get(key);
    const waiting = [];
    if (!valid) waiting.push("file gói chưa hợp lệ; chạy `validate`");
    for (const dep of arr(data.depends)) {
      if (rows.get(dep.toLowerCase())?.state !== "merged") waiting.push("chờ `" + dep + "` merged");
    }
    for (const other of active) {
      if (ownsOverlap(data, packages.get(other).data).length) waiting.push("chồng `owns` với `" + packages.get(other).id + "` đang chạy");
    }
    if (data.human_gate && !data.human_approved_by) waiting.push("cần chủ dự án duyệt: " + data.human_gate);
    row.state = waiting.length ? "waiting" : "ready";
    if (waiting.length) row.waiting_for = waiting;
    else ready.push(key);
  }
  // Các gói `ready` có thể chồng `owns` với nhau; chọn tham lam một nhóm giao cùng lúc được.
  const together = [];
  for (const key of ready) {
    if (!together.some((other) => ownsOverlap(packages.get(key).data, packages.get(other).data).length)) together.push(key);
  }
  return {
    version: VERSION, packages: [...rows.values()],
    ready: ready.map((key) => packages.get(key).id), assignable_together: together.map((key) => packages.get(key).id),
    ...report,
  };
}

// ---------------------------------------------------------------------------
// `init`: dựng khung cho repo dự án. Không ghi đè file đã có.

const asset = (name) => readFileSync(new URL("../assets/" + name, import.meta.url), "utf8");

function init(target, apply) {
  const root = repoRoot(target);
  const files = [
    ["docs/agents.md", () => "<!-- Sinh từ agent-workflow " + VERSION + ". Ghi đè và ủy quyền đặt trong CLAUDE.md. -->\n\n"
      + readFileSync(new URL("../references/protocol.md", import.meta.url), "utf8")],
    ["CLAUDE.md", () => asset("claude-md.md")],
    [WORK_DIR + "/_example.yaml", () => asset("package.example.yaml")],
    [".github/agent-workflow.mjs", () => readFileSync(new URL(import.meta.url), "utf8")],
    [".github/workflows/agent-workflow.yml", () => asset("agent-workflow.yml")],
    [".github/pull_request_template.md", () => asset("pull_request_template.md")],
    [".claude/settings.json", () => asset("claude-settings.json")],
  ];
  const result = files.map(([path, contents]) => {
    const full = join(root, path);
    const entry = stat(full);
    if (entry && !entry.isFile()) throw new Error("UNSAFE_TARGET: `" + path + "` không phải file");
    if (entry) return { path, action: "preserve" };
    if (apply) {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, contents(), { flag: "wx", encoding: "utf8" });
    }
    return { path, action: apply ? "created" : "create" };
  });
  const next = [
    "Bật branch protection cho nhánh chính: required checks gồm CI dự án, `scope`, `review-gate`; bật auto-merge; thêm CODEOWNERS cho .github/, .claude/, CLAUDE.md, work/ và bật \"Require review from Code Owners\".",
    "Kiểm cài đặt đã có hiệu lực: gh api repos/<owner>/<repo>/branches/main --jq .protected phải là true; gh api repos/<owner>/<repo> --jq .allow_auto_merge phải là true. Trên Claude Code cloud chỉ chủ dự án đổi được các cài đặt này.",
    "Không bật \"Require branches to be up to date\": merge nhánh chính vào PR làm mất `review-pass`. Cần kiểm trên nhánh chính mới nhất thì dùng merge queue; workflow đã chạy với `merge_group`.",
    "Điền mục Ủy quyền trong CLAUDE.md; nếu CLAUDE.md đã có, chép mục đó từ assets/claude-md.md của skill.",
  ];
  return { version: VERSION, mode: apply ? "applied" : "preview", files: result, next };
}

// ---------------------------------------------------------------------------

const USAGE = [
  "Usage: node workflow.mjs <command> ...",
  "  init <target> [--apply]",
  "  validate <target>",
  "  check-scope <target> <id | wp/<id>> [--base <ref>] [--head <ref>]",
  "  status <target> [--repo owner/repo] [--pulls <file.json>]",
].join("\n");

const COMMANDS = {
  init: { args: 1, flags: ["apply"], run: ([target], f) => init(target, f.apply === true) },
  validate: { args: 1, flags: [], run: ([target]) => validate(target) },
  "check-scope": { args: 2, flags: ["base", "head"], run: ([target, id], f) => checkScope(target, id, f.base, f.head) },
  status: { args: 1, flags: ["repo", "pulls"], run: ([target], f) => status(target, f.pulls, f.repo) },
};

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") flags.apply = true;
    else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      else if (i + 1 < argv.length) flags[arg.slice(2)] = argv[++i];
      else throw new Error(USAGE);
    } else positional.push(arg);
  }
  return { positional, flags };
}

try {
  const [command, ...rest] = process.argv.slice(2);
  const spec = COMMANDS[command];
  if (!spec) throw new Error(USAGE);
  const { positional, flags } = parseArgs(rest);
  if (positional.length !== spec.args || Object.keys(flags).some((key) => !spec.flags.includes(key))) throw new Error(USAGE);
  const result = spec.run(positional, flags);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (result.valid === false || result.errors?.length) process.exitCode = 1;
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
