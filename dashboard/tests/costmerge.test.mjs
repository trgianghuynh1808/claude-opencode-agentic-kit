// T2: mergeCosts adds up several projects and survives a failing one. Run: node --test dashboard/tests/costmerge.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mergeCosts, selectProjects } from "../costmerge.mjs";

const ag = (key, label, calls, est) => ({ key, label, calls, est, input: 0, output: 0, cache_read: 0, cache_write: 0 });

test("mergeCosts sums projects and keeps a failed one as an error entry", () => {
  const a = { name: "a", data: {
    totals: { calls: 5, input: 100, output: 0, cache_read: 300, cache_write: 0, est: 3.0, unpriced: 0 },
    agents: [ag("planner", "Planner", 2, 1.0), ag("dev", "Dev", 3, 2.0)],
    channels: [{ key: "anthropic", calls: 5, est: 3.0 }], models: [],
    days: ["2026-12-04"], per_day_agent: { "2026-12-04": { planner: 1.0, dev: 2.0 } }, notes: [] } };
  const b = { name: "b", data: {
    totals: { calls: 1, input: 100, output: 0, cache_read: 100, cache_write: 0, est: 0.5, unpriced: 0 },
    agents: [ag("planner", "Planner", 1, 0.5)],
    channels: [{ key: "anthropic", calls: 1, est: 0.5 }], models: [],
    days: ["2026-12-05"], per_day_agent: { "2026-12-05": { planner: 0.5 } }, notes: [] } };
  const c = { name: "c", data: { error: "x" } };
  const m = mergeCosts([a, b, c]);
  assert.equal(m.totals.est, 3.5);
  assert.equal(m.totals.calls, 6);
  const planner = m.agents.find((x) => x.key === "planner"), dev = m.agents.find((x) => x.key === "dev");
  assert.equal(planner.est, 1.5); assert.equal(planner.calls, 3); assert.equal(dev.est, 2.0);
  assert.deepEqual(m.projects.map((p) => p.name), ["a", "b", "c"]);
  assert.equal(m.projects.length, 3);
  assert.ok(m.projects[2].error);
  assert.deepEqual(m.days, ["2026-12-04", "2026-12-05"]);
  assert.equal(m.per_day_agent["2026-12-04"].planner, 1.0);
  assert.equal(m.totals.cache_hit, 66.7);
});

// T1: selectProjects filters the project list for GET /api/cost?project=
test("selectProjects keeps the order of the list and ignores unknown names", () => {
  const list = [{ name: "a" }, { name: "b" }, { name: "c" }];
  const names = (x) => x.map((p) => p.name);
  assert.deepEqual(names(selectProjects(list, [])), ["a", "b", "c"]);
  assert.deepEqual(names(selectProjects(list, undefined)), ["a", "b", "c"]);
  assert.deepEqual(names(selectProjects(list, ["c", "a"])), ["a", "c"]);
  assert.deepEqual(names(selectProjects(list, ["zzz", "b"])), ["b"]);
});
