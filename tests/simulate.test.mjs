// Chạy mô phỏng trọn vòng và kiểm từng luật của giao thức.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runSimulation } from "../examples/simulate.mjs";

test("mô phỏng trọn vòng: giao song song, chặn scope, review gắn với head, mở khóa sau khi gộp", () => {
  const { steps, facts } = runSimulation();
  assert.equal(steps.length, 14);

  assert.equal(facts.valid, true);
  assert.match(facts.warnings.join(), /`WP-001` và `WP-003` chồng `owns`/);
  assert.deepEqual(facts.initial.states, { "WP-001": "ready", "WP-002": "ready", "WP-003": "ready", "WP-004": "waiting" });
  assert.deepEqual(facts.initial.together, ["WP-001", "WP-002"], "WP-003 chồng owns với WP-001");

  assert.deepEqual(facts.building.states, { "WP-001": "building", "WP-002": "building", "WP-003": "waiting", "WP-004": "waiting" });

  assert.equal(facts.scope1.green, true);
  assert.deepEqual(facts.scope2, { green: false, outside: ["README.md"] });
  assert.equal(facts.scope2Fixed.green, true);

  assert.equal(facts.gate1.green, true);
  assert.equal(facts.gate2.green, false);
  assert.equal(facts.reviewed.states["WP-001"], "passed");
  assert.equal(facts.reviewed.states["WP-002"], "changes_requested");

  assert.equal(facts.labelRemoved, true);
  assert.equal(facts.gateAfterPush.green, false);
  assert.deepEqual(facts.gateStaleComment, { green: false, reason: "bình luận cuối không khớp head" });
  assert.equal(facts.gateReReviewed.green, true);

  assert.deepEqual(facts.merged.states, { "WP-001": "merged", "WP-002": "changes_requested", "WP-003": "ready", "WP-004": "ready" });
  assert.deepEqual(facts.merged.together, ["WP-003", "WP-004"]);
});
