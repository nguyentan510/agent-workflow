// Mô phỏng một vòng agent-workflow 3.0.0 cục bộ, không cần mạng hay GitHub.
// Thật: Git (remote bare, clone riêng cho Orchestrator và từng Builder), CLI `init`, `validate`, `check-scope`, `status`.
// Giả lập: PR, label, bình luận (ghi ra pulls.json cho `status --pulls`), job `review-gate`, các phiên agent.
//
// Chạy: node examples/simulate.mjs
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_CLI = fileURLToPath(new URL("../scripts/workflow.mjs", import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "sim", GIT_AUTHOR_EMAIL: "sim@localhost", GIT_COMMITTER_NAME: "sim", GIT_COMMITTER_EMAIL: "sim@localhost",
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git " + args.join(" ") + ": " + result.stderr);
  return result.stdout.trim();
}

function put(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function packageYaml(id, owns, depends = []) {
  return [
    "id: " + id, 'goal: "Demo ' + id + '"', "depends: " + JSON.stringify(depends), "owns: " + JSON.stringify(owns),
    'verify: ["true"]', 'done: ["Chạy được"]', "",
  ].join("\n");
}

// GitHub giả lập: đủ trường để `status --pulls` đọc như API thật.
class FakeGitHub {
  constructor(file) { this.file = file; this.pulls = []; this.comments = new Map(); this.save(); }
  save() { writeFileSync(this.file, JSON.stringify(this.pulls)); }
  open(ref, sha) {
    const pr = { number: this.pulls.length + 1, state: "open", draft: true, merged_at: null, head: { ref, sha }, labels: [] };
    this.pulls.push(pr);
    this.comments.set(pr.number, []);
    this.save();
    return pr;
  }
  ready(pr) { pr.draft = false; this.save(); }
  // Đẩy commit mới: workflow gỡ `review-pass` (sự kiện `synchronize`).
  push(pr, sha) {
    pr.head.sha = sha;
    const had = pr.labels.some((label) => label.name === "review-pass");
    pr.labels = pr.labels.filter((label) => label.name !== "review-pass");
    this.save();
    return had;
  }
  label(pr, name) {
    pr.labels = pr.labels.filter((label) => !["review-pass", "changes-requested"].includes(label.name));
    pr.labels.push({ name });
    this.save();
  }
  comment(pr, body) { this.comments.get(pr.number).push(body); }
  merge(pr) { pr.state = "closed"; pr.merged_at = new Date(0).toISOString(); this.save(); }
  // Cùng logic với job `review-gate` trong assets/agent-workflow.yml.
  reviewGate(pr, action) {
    if (action === "synchronize" || !pr.labels.some((label) => label.name === "review-pass")) {
      return { green: false, reason: "chưa có review-pass" };
    }
    const last = this.comments.get(pr.number).map((body) => body.split("\n")[0]).filter((line) => line.startsWith("review:")).at(-1);
    return last === "review: pass @ " + pr.head.sha
      ? { green: true, reason: "khớp head" }
      : { green: false, reason: "bình luận cuối không khớp head" };
  }
}

export function runSimulation({ cli = DEFAULT_CLI, keep = false } = {}) {
  cli = resolve(cli);
  const root = mkdtempSync(join(tmpdir(), "aw-sim-"));
  const steps = [];
  const facts = {};
  const log = (who, text) => steps.push({ who, text });
  const aw = (cwd, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
    if (!result.stdout) throw new Error("CLI " + args[0] + ": " + result.stderr);
    return { code: result.status, out: JSON.parse(result.stdout) };
  };
  try {
    const gh = new FakeGitHub(join(root, "pulls.json"));
    const status = (dir) => {
      const { out } = aw(dir, "status", dir, "--pulls", gh.file);
      const states = Object.fromEntries(out.packages.map((row) => [row.id, row.state]));
      return { states, together: out.assignable_together };
    };
    const show = ({ states, together }) => Object.entries(states).map(([id, state]) => id + "=" + state).join("  ")
      + "  | giao cùng lúc: " + (together.join(", ") || "-");
    const scope = (dir, id) => {
      git(dir, "fetch", "-q", "origin");
      const { code, out } = aw(dir, "check-scope", dir, "wp/" + id.toLowerCase(), "--base", "origin/main", "--head", "HEAD");
      return { green: code === 0, outside: out.outside ?? [] };
    };
    const scopeText = (s) => (s.green ? "xanh" : "đỏ, ngoài owns: " + s.outside.join(", "));
    const gateText = (g) => (g.green ? "xanh" : "đỏ (" + g.reason + ")");

    // 1. Orchestrator dựng repo và viết bốn gói.
    const remote = join(root, "remote.git");
    git(root, "init", "-q", "--bare", remote);
    git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
    const orch = join(root, "orchestrator");
    git(root, "clone", "-q", remote, orch);
    git(orch, "switch", "-qc", "main");
    put(orch, "README.md", "# demo\n");
    aw(orch, "init", orch, "--apply");
    put(orch, "work/WP-001.yaml", packageYaml("WP-001", ["src/a/"]));
    put(orch, "work/WP-002.yaml", packageYaml("WP-002", ["src/b/"]));
    put(orch, "work/WP-003.yaml", packageYaml("WP-003", ["src/a/config.ts"]));
    put(orch, "work/WP-004.yaml", packageYaml("WP-004", ["src/c/"], ["WP-001"]));
    const validation = aw(orch, "validate", orch).out;
    facts.valid = validation.valid;
    facts.warnings = validation.warnings.map((warning) => warning.message);
    log("Orchestrator", "init + 4 gói; validate: " + (validation.valid ? "hợp lệ" : "lỗi") + "; cảnh báo: " + facts.warnings.join("; "));
    git(orch, "add", "-A");
    git(orch, "commit", "-qm", "init + packages");
    git(orch, "push", "-q", "origin", "main");
    facts.initial = status(orch);
    log("Orchestrator", "status → " + show(facts.initial));

    // 2. Hai Builder chạy song song, mỗi gói một clone riêng.
    const builder = (id, files) => {
      const dir = join(root, "builder-" + id.toLowerCase());
      git(root, "clone", "-q", remote, dir);
      git(dir, "switch", "-qc", "wp/" + id.toLowerCase());
      for (const [path, text] of Object.entries(files)) put(dir, path, text);
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", id);
      git(dir, "push", "-q", "origin", "HEAD");
      return dir;
    };
    const b1 = builder("WP-001", { "src/a/index.ts": "export const a = 1;\n" });
    const pr1 = gh.open("wp/wp-001", git(b1, "rev-parse", "HEAD"));
    const b2 = builder("WP-002", { "src/b/index.ts": "export const b = 2;\n", "README.md": "# demo (sửa ngoài owns)\n" });
    const pr2 = gh.open("wp/wp-002", git(b2, "rev-parse", "HEAD"));
    log("Builder x2", "WP-001 và WP-002 mở PR nháp #1, #2 song song");
    facts.building = status(orch);
    log("Orchestrator", "status → " + show(facts.building));

    // 3. CI `scope` chặn file ngoài owns.
    gh.ready(pr1);
    gh.ready(pr2);
    facts.scope1 = scope(b1, "WP-001");
    facts.scope2 = scope(b2, "WP-002");
    log("CI scope", "PR #1: " + scopeText(facts.scope1) + "; PR #2: " + scopeText(facts.scope2));
    git(b2, "checkout", "-q", "origin/main", "--", "README.md");
    git(b2, "commit", "-qam", "Gỡ thay đổi README");
    git(b2, "push", "-q", "origin", "HEAD");
    gh.push(pr2, git(b2, "rev-parse", "HEAD"));
    facts.scope2Fixed = scope(b2, "WP-002");
    log("Builder", "WP-002 gỡ thay đổi README; CI scope PR #2: " + scopeText(facts.scope2Fixed));

    // 4. Reviewer: mỗi PR một phiên mới.
    gh.comment(pr1, "review: pass @ " + pr1.head.sha + "\nverify: true=0");
    gh.label(pr1, "review-pass");
    facts.gate1 = gh.reviewGate(pr1, "labeled");
    log("Reviewer", "PR #1 pass tại head; review-gate: " + gateText(facts.gate1));
    gh.comment(pr2, "review: changes-requested @ " + pr2.head.sha + "\nblocking: thiếu test");
    gh.label(pr2, "changes-requested");
    facts.gate2 = gh.reviewGate(pr2, "labeled");
    log("Reviewer", "PR #2 changes-requested; review-gate: " + gateText(facts.gate2));
    facts.reviewed = status(orch);
    log("Orchestrator", "status → " + show(facts.reviewed));

    // 5. Commit sau khi duyệt làm mất hiệu lực review; bình luận cũ không mở lại cổng.
    put(b1, "src/a/index.ts", "export const a = 42;\n");
    git(b1, "commit", "-qam", "Sửa muộn");
    git(b1, "push", "-q", "origin", "HEAD");
    facts.labelRemoved = gh.push(pr1, git(b1, "rev-parse", "HEAD"));
    facts.gateAfterPush = gh.reviewGate(pr1, "synchronize");
    log("Builder", "WP-001 đẩy commit sau khi duyệt; gỡ review-pass: " + facts.labelRemoved + "; review-gate: " + gateText(facts.gateAfterPush));
    gh.label(pr1, "review-pass");
    facts.gateStaleComment = gh.reviewGate(pr1, "labeled");
    log("Reviewer", "gắn lại review-pass nhưng bình luận vẫn trỏ head cũ; review-gate: " + gateText(facts.gateStaleComment));
    gh.comment(pr1, "review: pass @ " + pr1.head.sha);
    facts.gateReReviewed = gh.reviewGate(pr1, "labeled");
    log("Reviewer", "duyệt lại đúng head mới; review-gate: " + gateText(facts.gateReReviewed));

    // 6. Gộp, rồi status mở khóa gói phụ thuộc và gói chồng owns.
    git(orch, "pull", "-q", "origin", "main");
    git(orch, "fetch", "-q", "origin", "wp/wp-001");
    git(orch, "merge", "-q", "--no-ff", "-m", "Merge WP-001", "FETCH_HEAD");
    git(orch, "push", "-q", "origin", "main");
    gh.merge(pr1);
    log("GitHub", "auto-merge PR #1 (scope xanh, review-gate xanh)");
    facts.merged = status(orch);
    log("Orchestrator", "status → " + show(facts.merged));
    return { steps, facts };
  } finally {
    if (!keep) rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { steps } = runSimulation();
  steps.forEach((step, index) => console.log(String(index + 1).padStart(2) + ". [" + step.who.padEnd(12) + "] " + step.text));
}
