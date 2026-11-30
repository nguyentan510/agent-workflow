// Chạy: node --test tests/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// WORKFLOW_SCRIPT cho phép chạy cùng bộ test với một bản script khác (ví dụ bản cũ để so sánh).
const SCRIPT = process.env.WORKFLOW_SCRIPT ?? fileURLToPath(new URL("../scripts/workflow.mjs", import.meta.url));
const sha = (char) => char.repeat(40);

function cli(args, input) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: "utf8" });
  const text = result.stdout ?? "";
  return { code: result.status, out: text.startsWith("{") ? JSON.parse(text) : null, text, err: result.stderr };
}

// Mỗi gói một làn riêng trừ khi test chỉ định, để chỉ scope và `sequential` quyết định xung đột.
const LANES = Array.from({ length: 20 }, (_, i) => "L" + (i + 1));
let laneCounter = 0;
function pkg(id, options = {}) {
  return {
    id, lane: LANES[laneCounter++ % LANES.length], owns: ["src/" + id + "/"], out_of_scope: [], depends: [],
    max_returns: 1, adr_path: null, ...options,
  };
}

function writeConfig(dir, patch) {
  const path = join(dir, "agent-workflow.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...config, ...patch }, null, 2));
}

function yaml(p) {
  const list = (values) => "[" + values.map((value) => JSON.stringify(value)).join(", ") + "]";
  return [
    "schema_version: 1", "id: " + p.id, 'goal: "g"', "lane: " + p.lane, "depends: " + list(p.depends),
    "owns: " + list(p.owns), "out_of_scope: " + list(p.out_of_scope),
    "adr_path: " + (p.adr_path ? JSON.stringify(p.adr_path) : "null"),
    "verify:", "  - id: t", "    cwd: .", "    shell: bash", '    run: "true"', "    source: test", "    status: confirmed",
    'done: ["ok"]', "max_returns: " + p.max_returns, "",
  ].join("\n");
}

function withRepo(packages, body, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-workflow-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
    const setup = cli(["setup", dir, "--project", "demo", "--apply"]);
    assert.equal(setup.code, 0, setup.err);
    writeConfig(dir, { lanes: LANES, ...config });
    for (const p of packages) writeFileSync(join(dir, ".agent-workflow", "packages", p.id + ".yaml"), yaml(p));
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Theo dõi version/round để mỗi bước chỉ cần nêu trạng thái đích.
function flow(dir, id, revision = "rev1", style = "snake") {
  let version = 0;
  let round = 0;
  let state = "pending";
  const conv = (value) => (style === "kebab" && typeof value === "string" ? value.replace(/_/g, "-") : value);
  return {
    step(to, extra = {}) {
      const nextRound = to === "in_review" ? round + 1 : round;
      const ev = {
        package_id: id, package_revision: revision, operation_id: "op-" + id + "-" + version,
        expected_revision: version, review_round: nextRound, from: conv(state), to: conv(to), ...extra,
      };
      if (extra.resume_to) ev.resume_to = conv(extra.resume_to);
      const result = cli(["record", dir, "-"], JSON.stringify(ev)).out;
      if (result.recorded) {
        version++;
        round = nextRound;
        state = to;
        revision = ev.package_revision;
      }
      return result;
    },
    ok(to, extra) {
      const result = this.step(to, extra);
      assert.equal(result.recorded, true, to + ": " + JSON.stringify(result.errors));
      return result;
    },
    rejected(to, extra, pattern) {
      const result = this.step(to, extra);
      assert.equal(result.recorded, false, to + " lẽ ra phải bị từ chối");
      if (pattern) assert.match(result.errors.join(" | "), pattern);
      return result;
    },
  };
}

function toReview(f, head = sha("b")) {
  f.ok("assigned", { base_sha: sha("a") });
  f.ok("submitted", { head_sha: head });
  f.ok("in_review", { head_sha: head });
}

test("luồng chuẩn đến merged", () => withRepo([pkg("A")], (dir) => {
  const f = flow(dir, "A");
  toReview(f);
  f.ok("passed", { head_sha: sha("b"), evidence: ["review.yaml"] });
  f.ok("merged", { merge_sha: sha("c"), evidence: ["pr"] });
  assert.equal(cli(["validate", dir]).out.valid, true);
}));

test("lỗi 1: không đổi revision qua tạm dừng, chỉ khi giao lại", () => withRepo([pkg("A")], (dir) => {
  const f = flow(dir, "A");
  toReview(f);
  f.rejected("blocked", { package_revision: "rev2", reason: "x", resume_to: "in_review" }, /package_revision/);
  f.ok("needs_decision", { reason: "đổi phạm vi", resume_to: "assigned" });
  f.rejected("assigned", { package_revision: "rev2" }, /base_sha/);
  const result = f.ok("assigned", { package_revision: "rev2", base_sha: sha("a") });
  assert.equal(result.state.package_revision, "rev2");
}));

test("lỗi 2: quay lại sau tạm dừng vẫn phải đúng head đã review", () => withRepo([pkg("A")], (dir) => {
  const f = flow(dir, "A");
  toReview(f);
  f.rejected("blocked", { reason: "x", resume_to: "merged" }, /resume_to/);
  f.ok("blocked", { reason: "mất quyền", resume_to: "passed" });
  f.rejected("passed", { head_sha: sha("9"), evidence: ["e"] }, /head đã review/);
  f.ok("passed", { head_sha: sha("b"), evidence: ["e"] });
}));

test("lỗi 3: không vượt max_returns bằng tạm dừng hay giao lại cùng revision", () => withRepo([pkg("A", { max_returns: 0 })], (dir) => {
  const f = flow(dir, "A");
  toReview(f);
  f.rejected("returned", {}, /hết 0 lượt/);
  f.ok("needs_decision", { reason: "hết lượt", resume_to: "returned" });
  f.rejected("returned", {}, /hết 0 lượt/);
  f.ok("needs_decision", { reason: "giao lại", resume_to: "assigned" });
  f.ok("assigned", { base_sha: sha("a") });
  f.ok("submitted", { head_sha: sha("b") });
  f.ok("in_review", { head_sha: sha("b") });
  f.rejected("returned", {}, /hết 0 lượt/);
}));

test("lỗi 3: lượt trả về từ review không bị đếm vào ci_return_count", () => withRepo([pkg("A", { max_returns: 2 })], (dir) => {
  const f = flow(dir, "A");
  toReview(f);
  f.ok("blocked", { reason: "x", resume_to: "returned" });
  const result = f.ok("returned");
  assert.equal(result.state.return_count, 1);
  assert.equal(result.state.ci_return_count, 0);
}));

test("lỗi 4: chỉ nhận SHA đầy đủ", () => withRepo([pkg("A")], (dir) => {
  const f = flow(dir, "A");
  f.rejected("assigned", { base_sha: "abc1234" }, /SHA đầy đủ/);
  f.rejected("assigned", { base_sha: sha("A") }, /SHA đầy đủ/);
  f.ok("assigned", { base_sha: sha("a") });
}));

test("lỗi 5: hủy gói giải phóng scope và là trạng thái cuối", () => withRepo(
  [pkg("S", { lane: "sequential" }), pkg("B"), pkg("C", { depends: ["S"] })],
  (dir) => {
    const s = flow(dir, "S");
    s.ok("assigned", { base_sha: sha("a") });
    s.ok("blocked", { reason: "x", resume_to: "assigned" });
    assert.deepEqual(cli(["status", dir]).out.ready_to_assign, []);
    s.rejected("cancelled", {}, /reason/);
    s.ok("cancelled", { reason: "bỏ gói" });
    s.rejected("assigned", { base_sha: sha("a") }, /cancelled/);
    const status = cli(["status", dir]).out;
    assert.deepEqual(status.ready_to_assign, ["B"]);
    assert.match(status.packages.find((row) => row.id === "C").waiting_for.join(), /cancelled/);
  },
));

test("lỗi 6: status chỉ ra các gói sẵn sàng nhưng loại trừ nhau", () => withRepo(
  [pkg("A", { owns: ["src/a/"] }), pkg("B", { owns: ["src/a/x.ts"] }), pkg("C"), pkg("S", { lane: "sequential", owns: ["lib/"] })],
  (dir) => {
    const status = cli(["status", dir]).out;
    assert.deepEqual(status.ready_to_assign, ["A", "B", "C", "S"]);
    assert.ok(status.ready_conflicts.some((c) => c.packages.join() === "A,B" && c.reason === "scope"));
    assert.ok(status.ready_conflicts.some((c) => c.packages.includes("S") && c.reason === "sequential"));
    assert.deepEqual(status.assignable_together, ["A", "C"]);
  },
));

test("lỗi 7: out_of_scope loại trừ một phần là hợp lệ, bao trọn owns là lỗi", () => {
  withRepo([pkg("A", { owns: ["src/"], out_of_scope: ["src/secret.ts"] }), pkg("B", { owns: ["src/secret.ts"] })], (dir) => {
    const result = cli(["validate", dir]).out;
    assert.equal(result.valid, true, JSON.stringify(result.errors));
    assert.equal(result.warnings.filter((w) => w.code === "SCOPE_OVERLAP").length, 0);
    flow(dir, "A").ok("assigned", { base_sha: sha("a") });
    flow(dir, "B").ok("assigned", { base_sha: sha("a") });
  });
  withRepo([pkg("A", { owns: ["src/a.ts"], out_of_scope: ["src/"] })], (dir) => {
    const result = cli(["validate", dir]).out;
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === "SCOPE_CONFLICT"));
  });
});

test("lỗi 8: adr_path tính vào scope", () => withRepo(
  [pkg("A", { adr_path: "docs/adr/0001.md" }), pkg("B", { owns: ["docs/adr/"] })],
  (dir) => {
    assert.ok(cli(["validate", dir]).out.warnings.some((w) => w.code === "SCOPE_OVERLAP"));
    flow(dir, "A").ok("assigned", { base_sha: sha("a") });
    flow(dir, "B").rejected("assigned", { base_sha: sha("a") }, /docs\/adr/);
  },
));

test("setup cần --project và sinh docs/agents.md có phiên bản skill", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-workflow-"));
  try {
    spawnSync("git", ["init", "-q", dir]);
    assert.match(cli(["setup", dir, "--apply"]).err, /PROJECT_REQUIRED/);
    assert.equal(cli(["setup", dir, "--project", "demo", "--apply"]).code, 0);
    assert.match(readFileSync(join(dir, "docs", "agents.md"), "utf8"), /agent-workflow 2\.0\.0/);
    const config = JSON.parse(readFileSync(join(dir, "agent-workflow.json"), "utf8"));
    assert.equal(config.project, "demo");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mỗi làn chỉ một gói chạy cùng lúc", () => withRepo(
  [pkg("A", { lane: "L1" }), pkg("B", { lane: "L1" })],
  (dir) => {
    const status = cli(["status", dir]).out;
    assert.ok(status.ready_conflicts.some((c) => c.reason === "lane"));
    flow(dir, "A").ok("assigned", { base_sha: sha("a") });
    flow(dir, "B").rejected("assigned", { base_sha: sha("a") }, /mỗi làn một gói/);
  },
));

test("enum kebab-case theo cấu hình dự án", () => withRepo([pkg("A")], (dir) => {
  const f = flow(dir, "A", "rev1", "kebab");
  f.ok("assigned", { base_sha: sha("a") });
  f.ok("submitted", { head_sha: sha("b") });
  const result = f.ok("in_review", { head_sha: sha("b") });
  assert.equal(result.state.state, "in-review");
  const snake = flow(dir, "A", "rev1", "snake");
  assert.equal(cli(["status", dir]).out.packages[0].state, "in-review");
  const ev = { package_id: "A", package_revision: "rev1", operation_id: "x", expected_revision: 3, review_round: 1, from: "in_review", to: "returned" };
  const res = cli(["record", dir, "-"], JSON.stringify(ev)).out;
  assert.equal(res.recorded, false);
  assert.match(res.errors.join(), /sai kiểu enum/);
  void snake;
}, { enum_style: "kebab" }));

test("chặn model ngoài Claude", () => withRepo([pkg("A")], (dir) => {
  writeConfig(dir, { models: { orchestrator: { model: "claude-opus-5-5" }, builder: { model: "gpt-5" }, reviewer: { model: "sonnet" } } });
  const result = cli(["validate", dir]).out;
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === "CROSS_MODEL"));
}));

test("phiếu giao việc có câu mở đầu, tám mục đúng thứ tự và report_to", () => withRepo([pkg("A", { lane: "L2" })], (dir) => {
  writeConfig(dir, { lanes: ["L1", "L2", "L3"] });
  assert.match(cli(["ticket", dir, "A", "--role", "builder"]).err, /USAGE|Usage|REPORT_TO/);
  const ticket = cli(["ticket", dir, "A", "--role", "builder", "--report-to", "sess-orch"]);
  assert.equal(ticket.code, 0, ticket.err);
  const text = ticket.text;
  assert.ok(text.startsWith("Bỏ qua ngữ cảnh của gói trước; chỉ dựa vào phiếu này và file gói."));
  const sections = [...text.matchAll(/^## (\d)\. (\w+)/gm)].map((m) => m[1] + m[2]);
  assert.deepEqual(sections, ["1identity", "2goal", "3scope", "4context", "5round_context", "6done_when", "7ask_before", "8report"]);
  assert.match(text, /report_to: sess-orch/);
  assert.match(text, /session: demo\/builder-2/);
  assert.match(text, /ticket_id: A-builder-r1-v0/);
  assert.match(cli(["ticket", dir, "A", "--role", "reviewer", "--report-to", "s"]).err, /WRONG_STATE/);
  const f = flow(dir, "A");
  f.ok("assigned", { base_sha: sha("a") });
  f.ok("submitted", { head_sha: sha("b") });
  const review = cli(["ticket", dir, "A", "--role", "reviewer", "--report-to", "s"]).text;
  assert.match(review, /session: demo\/reviewer/);
  assert.match(review, new RegExp("head_sha: " + sha("b")));
}));

test("khóa trên remote: một người giữ, chỉ người giữ được gỡ", () => withRepo([], (dir) => {
  const remote = mkdtempSync(join(tmpdir(), "agent-workflow-remote-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--bare", remote]).status, 0);
    assert.equal(spawnSync("git", ["-C", dir, "remote", "add", "origin", remote]).status, 0);
    assert.equal(cli(["lease", dir, "show", "orchestrator"]).out.held, false);
    assert.equal(cli(["lease", dir, "acquire", "orchestrator", "--holder", "s1"]).out.acquired, true);
    const second = cli(["lease", dir, "acquire", "orchestrator", "--holder", "s2"]);
    assert.equal(second.out.acquired, false);
    assert.equal(second.out.holder, "s1");
    assert.equal(second.code, 1);
    assert.equal(cli(["lease", dir, "release", "orchestrator", "--holder", "s2"]).out.released, false);
    assert.equal(cli(["lease", dir, "release", "orchestrator", "--holder", "s1"]).out.released, true);
    assert.equal(cli(["lease", dir, "acquire", "orchestrator", "--holder", "s2"]).out.acquired, true);
  } finally {
    rmSync(remote, { recursive: true, force: true });
  }
}));
