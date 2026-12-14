// Run with Node.js 24's built-in TypeScript support. No test server or credentials needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromTasks, nextWork, personalMemories, projectTerms, matchProject } from "../src/lib/personal.ts";
import { deadline, localDate } from "../src/lib/deadlines.ts";

test("个人视图只列所选灵魂与本人的记忆，不能混入角色设定或其他助手", () => {
  const records = ["shared", "lore", "partner", "assistant", "partner", "project"].map((namespace_id, i) => ({
    namespace_id,
    id: i,
    updated_at: "2026-12-0" + i,
    created_at: "2026-11-01",
  }));
  const partner = {
    character_namespace_id: "partner",
    own_namespace_ids: ["lore", "partner"],
    share_global: true,
  };
  const agent = { namespace_id: "assistant", own_namespace_ids: ["assistant"] };
  const ids = (soul) => personalMemories(records, soul, "shared").map((x) => x.id);
  assert.deepEqual(ids(partner), [4, 2]);
  assert.deepEqual(ids(agent), [3]);
  assert.deepEqual(ids(undefined), [0]);
  assert.equal(records[0].id, 0);
});

test("优先临近截止的未完成任务，同日优先最近一次交接", () => {
  const task = { title: "复习", due_on: "2026-12-18", updated_at: "2026-12-10", next_step: "整理错题" };
  const recent = { ...task, title: "练习", updated_at: "2026-12-11", handoff: "已完成三章" };
  const done = { ...task, due_on: "2026-12-12", completed_at: "2026-12-10" };
  const unscheduled = { ...task, due_on: null };
  const rows = [{ tasks: [done, unscheduled, task] }, { tasks: [recent] }];
  assert.equal(nextWork(rows).task, recent);
  assert.equal(nextWork([{ tasks: [done] }]), undefined);
  assert.equal(nextWork([]), undefined);
  assert.match(projectTerms(rows[1]), /已完成三章/);
  assert.equal(fromTasks([]).current, 0);
  assert.equal(fromTasks([{ ...recent, progress: 20 }]).current, 1);
  assert.equal(fromTasks([done]).current, 2);
});

test("按阶段、交接或已归档任务搜索项目时定位到对应分组", () => {
  const mixed = {
    title: "学期复习",
    plan: { steps: [{ name: "限时模拟" }] },
    tasks: [
      { title: "期末考试", handoff: "已读完教材" },
      { title: "期中测验", completed_at: "2026-11-01" },
    ],
  };
  assert.equal(matchProject(mixed, "限时模拟"), "active");
  assert.equal(matchProject(mixed, "教材"), "active");
  assert.equal(matchProject(mixed, "期中"), "archive");
  assert.equal(matchProject(mixed, "未匹配"), null);
  assert.equal(matchProject({ ...mixed, tasks: mixed.tasks.slice(1) }, "学期"), "archive");
});

test("到期、逾期和时间进度按本地日历计算，与实际工作量分开", () => {
  assert.equal(localDate(new Date(2026, 11, 15, 0, 1)), "2026-12-15");
  assert.deepEqual(deadline("2026-12-01", "2026-12-20", "2026-12-15"), {
    elapsed: 74,
    left: 5,
    label: "还剩 5 天",
  });
  assert.equal(deadline(null, "2026-12-15", "2026-12-15").label, "今天到期");
  assert.equal(deadline(null, "2026-12-15", "2026-12-16").label, "已逾期 1 天");
  assert.equal(deadline(null, "2026-12-15", "2026-12-16").elapsed, null);
  assert.equal(deadline("2028-02-28", "2028-03-01", "2028-02-29").elapsed, 50);
});
