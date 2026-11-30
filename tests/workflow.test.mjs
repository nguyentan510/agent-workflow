// Chạy: node --test
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/workflow.mjs", import.meta.url));

function cli(args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { code: result.status, out: result.stdout.startsWith("{") ? JSON.parse(result.stdout) : null, err: result.stderr };
}

function git(dir, ...args) {
  const result = spawnSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(dir, path, content) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function pkg(id, { owns = ["src/" + id.toLowerCase() + "/"], depends = [], extra = "" } = {}) {
  const list = (values) => "[" + values.map((value) => JSON.stringify(value)).join(", ") + "]";
  return [
    "id: " + id, 'goal: "g"', "depends: " + list(depends), "owns: " + list(owns),
    'verify: ["true"]', 'done: ["ok"]', extra, "",
  ].join("\n");
}

function withRepo(packages, body) {
  const dir = mkdtempSync(join(tmpdir(), "agent-workflow-"));
  try {
    git(dir, "init", "-q", "-b", "main");
    for (const [id, options] of Object.entries(packages)) write(dir, "work/" + id + ".yaml", pkg(id, options));
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("init xem trước, áp dụng, rồi giữ nguyên file đã có", () => withRepo({}, (dir) => {
  write(dir, "CLAUDE.md", "# của dự án\n");
  const preview = cli(["init", dir]);
  assert.equal(preview.code, 0, preview.err);
  assert.equal(preview.out.mode, "preview");
  assert.equal(existsSync(join(dir, "docs/agents.md")), false);
  const applied = cli(["init", dir, "--apply"]).out;
  const action = (path) => applied.files.find((file) => file.path === path).action;
  assert.equal(action("CLAUDE.md"), "preserve");
  assert.equal(action(".github/workflows/agent-workflow.yml"), "created");
  assert.equal(action(".github/pull_request_template.md"), "created");
  assert.match(readFileSync(join(dir, ".github/workflows/agent-workflow.yml"), "utf8"), /merge_group:/);
  assert.match(applied.next.join(" "), /Require branches to be up to date/);
  assert.match(applied.next.join(" "), /branches\/main --jq \.protected/);
  assert.equal(readFileSync(join(dir, "CLAUDE.md"), "utf8"), "# của dự án\n");
  assert.match(readFileSync(join(dir, "docs/agents.md"), "utf8"), /agent-workflow 3\.0\.0/);
  JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
  // Bản sao CLI trong dự án chạy được, và ví dụ "_" không bị kiểm.
  const copy = spawnSync(process.execPath, [join(dir, ".github/agent-workflow.mjs"), "validate", dir], { encoding: "utf8" });
  assert.equal(copy.status, 0, copy.stdout + copy.stderr);
  assert.equal(JSON.parse(copy.stdout).packages, 0);
}));

test("ví dụ file gói trong assets hợp lệ", () => withRepo({ "WP-001": {} }, (dir) => {
  write(dir, "work/WP-002.yaml", readFileSync(new URL("../assets/package.example.yaml", import.meta.url), "utf8"));
  const result = cli(["validate", dir]);
  assert.equal(result.code, 0, JSON.stringify(result.out));
}));

test("validate báo lỗi file gói", () => withRepo({}, (dir) => {
  write(dir, "work/WP-1.yaml", 'id: WP-1\ngoal: ""\nowns: ["/abs", "src/*.ts", "work/x.yaml"]\nverify: []\ndone: ["ok"]\nlane: A\n');
  write(dir, "work/Other.yaml", pkg("WP-9"));
  write(dir, "work/WP-3.yaml", "id: WP-3\n  bad: indent\n");
  const result = cli(["validate", dir]);
  assert.equal(result.code, 1);
  const messages = result.out.errors.map((e) => e.file + ": " + e.message).join("\n");
  for (const pattern of [/goal/, /`\/abs` phải là đường dẫn tương đối/, /không dùng glob/, /không được chứa file gói/,
    /`verify` phải là list khác rỗng/, /Other\.yaml: tên file phải là `WP-9\.yaml`/, /WP-3\.yaml: dòng 2/]) {
    assert.match(messages, pattern);
  }
  assert.match(JSON.stringify(result.out.warnings), /khóa lạ `lane`/);
}));

test("validate kiểm depends và chồng owns giữa gói độc lập", () => withRepo({
  "WP-1": { owns: ["src/"] },
  "WP-2": { owns: ["src/a.ts"], depends: ["WP-1"] },
  "WP-3": { owns: ["src/b.ts"] },
  "WP-4": { depends: ["WP-404"] },
  "WP-5": { depends: ["WP-6"] },
  "WP-6": { depends: ["WP-5"] },
}, (dir) => {
  const result = cli(["validate", dir]).out;
  const errors = result.errors.map((e) => e.message).join("\n");
  assert.match(errors, /không có gói `WP-404`/);
  assert.match(errors, /`WP-5` tạo vòng/);
  const warnings = result.warnings.map((e) => e.message).join("\n");
  assert.match(warnings, /`WP-1` và `WP-3` chồng `owns`/);
  assert.doesNotMatch(warnings, /`WP-1` và `WP-2`/, "gói phụ thuộc nhau chạy tuần tự, không cần cảnh báo");
}));

test("check-scope đọc owns từ nhánh chính, PR không tự nới phạm vi", () => withRepo({ "WP-1": { owns: ["src/a/", "README.md"] } }, (dir) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "switch", "-qc", "wp/wp-1");
  write(dir, "src/a/x.ts", "x");
  write(dir, "README.md", "r");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "in scope");
  let result = cli(["check-scope", dir, "wp/wp-1", "--base", "main"]);
  assert.equal(result.code, 0, JSON.stringify(result.out));
  assert.deepEqual(result.out.changed.sort(), ["README.md", "src/a/x.ts"]);

  write(dir, "src/b/y.ts", "y");
  write(dir, "work/WP-1.yaml", pkg("WP-1", { owns: ["src/"] }));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "out of scope");
  result = cli(["check-scope", dir, "WP-1", "--base=main"]);
  assert.equal(result.code, 1);
  assert.deepEqual(result.out.outside.sort(), ["src/b/y.ts", "work/WP-1.yaml"]);

  result = cli(["check-scope", dir, "wp/nope", "--base", "main"]);
  assert.equal(result.code, 1);
  assert.match(result.out.errors[0], /không có `work\/<id>\.yaml`/);
}));

const pr = (number, ref, { state = "open", draft = false, merged = false, labels = [] } = {}) => ({
  number, state, draft, merged_at: merged ? "2026-01-01T00:00:00Z" : null,
  head: { ref, sha: String(number).repeat(40).slice(0, 40) }, labels: labels.map((name) => ({ name })),
  html_url: "https://example.test/pull/" + number,
});

function status(dir, pulls) {
  write(dir, "pulls.json", JSON.stringify(pulls));
  const result = cli(["status", dir, "--pulls", join(dir, "pulls.json")]);
  assert.equal(result.code, 0, result.err + JSON.stringify(result.out?.errors));
  return { ...result.out, of: (id) => result.out.packages.find((row) => row.id === id) };
}

test("status suy trạng thái từ PR", () => withRepo({
  "WP-1": {}, "WP-2": {}, "WP-3": {}, "WP-4": {}, "WP-5": {}, "WP-6": {},
}, (dir) => {
  const s = status(dir, [
    pr(1, "wp/wp-1", { draft: true }),
    pr(2, "wp/WP-2"),
    pr(3, "wp/wp-3", { labels: ["changes-requested"] }),
    pr(4, "wp/wp-4", { labels: ["review-pass"] }),
    pr(5, "wp/wp-5", { state: "closed", merged: true }),
    pr(6, "wp/wp-6", { state: "closed" }),
    pr(7, "feature/other"),
  ]);
  assert.deepEqual(["WP-1", "WP-2", "WP-3", "WP-4", "WP-5", "WP-6"].map((id) => s.of(id).state),
    ["building", "in_review", "changes_requested", "passed", "merged", "ready"]);
  assert.match(s.of("WP-6").note, /#6 đã đóng/);
}));

test("status: PR mở được ưu tiên hơn PR cũ đã đóng", () => withRepo({ "WP-1": {} }, (dir) => {
  const s = status(dir, [pr(1, "wp/wp-1", { state: "closed" }), pr(9, "wp/wp-1", { draft: true })]);
  assert.equal(s.of("WP-1").state, "building");
  assert.equal(s.of("WP-1").pr, 9);
}));

test("status chỉ ra gói chờ gì và nhóm giao cùng lúc được", () => withRepo({
  "WP-1": { owns: ["src/"] },
  "WP-2": { depends: ["WP-1"], owns: ["lib/a/"] },
  "WP-3": { owns: ["src/x.ts"] },
  "WP-4": { owns: ["docs/"], extra: 'human_gate: "Cần chốt kiến trúc"' },
  "WP-5": { owns: ["docs/a.md"], extra: 'human_gate: "Cần chốt"\nhuman_approved_by: "owner"' },
  "WP-6": { owns: ["lib/"] },
  "WP-7": { owns: ["lib/b.ts"] },
}, (dir) => {
  const s = status(dir, [pr(1, "wp/wp-1", { draft: true })]);
  assert.match(s.of("WP-2").waiting_for.join(), /chờ `WP-1` merged/);
  assert.match(s.of("WP-3").waiting_for.join(), /chồng `owns` với `WP-1`/);
  assert.match(s.of("WP-4").waiting_for.join(), /cần chủ dự án duyệt/);
  assert.deepEqual(s.ready, ["WP-5", "WP-6", "WP-7"]);
  assert.deepEqual(s.assignable_together, ["WP-5", "WP-6"], "WP-7 chồng owns với WP-6");
}));

test("CLI báo cách dùng khi sai tham số", () => {
  const result = cli(["status"]);
  assert.equal(result.code, 1);
  assert.match(result.err, /Usage/);
  assert.match(cli(["validate", ".", "--bogus", "x"]).err, /Usage/);
});
