// Run with Node.js 24's built-in TypeScript support. No test server or credentials needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asYou, byline, hand, relay, searchable, fromTasks, nextWork, personalMemories, projectTerms, matchProject } from "../src/lib/personal.ts";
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

test("项目归档地址能保留全部项目和单个项目的筛选", async () => {
  const { projectPath, projectRoute } = await import("../src/lib/personal.ts");
  for (const id of [undefined, "nsp_123"]) {
    for (const archive of [false, true]) {
      const path = projectPath(id, archive);
      const [section, project, group] = path.split("/");
      assert.equal(section, "projects");
      assert.deepEqual(projectRoute(project, group), {page: "projects", projectId: id, archive});
    }
  }
  assert.equal(projectPath("nsp_123", true), "projects/nsp_123/archive");
});

test("交接文本先列接手动作和任务要求，项目路线与任务阶段分开，保留版本", async () => {
  const { handoffText } = await import("../src/lib/personal.ts");
  const task = {
    id: "task-19", title: "提交短片", stage: "剪辑", progress: 67, due_on: "2027-03-09",
    next_step: "检查声音", handoff: "完成粗剪", requirements: "控制在一分钟", author: "助理", revision: 3,
  };
  const project = {
    id: "p-45", title: "作品集", tasks: [task],
    plan: { current: 1, steps: [{ name: "策划" }, { name: "制作" }, { name: "展示", on: "2027-03-10" }] },
  };
  const text = handoffText(project, task, "03/01");
  for (const required of ["剪辑", "67%", "检查声音", "完成粗剪", "控制在一分钟", "当前", "制作", "展示", "2027-03-10", "task-19", "p-45", "版本 3"]) {
    assert.ok(text.includes(required));
  }
  assert.ok(text.indexOf("检查声音") < text.indexOf("task-19"));
  assert.ok(text.indexOf("控制在一分钟") < text.indexOf("p-45"));
  const minimal = handoffText({ ...project, plan: null }, { ...task, stage: "", due_on: null }, "03/02");
  assert.doesNotMatch(minimal, /undefined|null|截止日期|任务阶段/);
});

test("刚作废的内容不挤掉首页有效记忆", () => {
  const records = ["timeless", "expired"].map((temporal, i) => ({
    temporal, namespace_id: "private", updated_at: String(i), created_at: "1",
  }));
  assert.deepEqual(personalMemories(records, { character_namespace_id: "private" }, "global"), [records[0]]);
});

test("a memory kept in the third person speaks to you on your own pages", () => {
  assert.equal(asYou("用户计划下周出差，用户会想念青藤"), "你计划下周出差，你会想念青藤");
  assert.equal(asYou("用户体验课的作业，要改用户名和用户界面"), "用户体验课的作业，要改用户名和用户界面");
});

test("a relay names each hand once, with the app they worked in", () => {
  const v = (revision, author, via, progress) => ({ revision, author, via, progress });
  const history = [v(4, "潮汐", "Claude Code", 65), v(3, "潮汐", "Codex", 40), v(2, "潮汐", "Codex", 20), v(1, "项目主人", "", 0)];
  assert.deepEqual(relay(history).map(t => [byline(t), t.progress]), [["项目主人", 0], ["潮汐 · Codex", 40], ["潮汐 · Claude Code", 65]]);
  assert.equal(relay(history, 2).length, 2);
  assert.deepEqual(relay(history).map(hand)[0], "你");
});

test("other people's users stay users", () => {
  for (const [kept, shown] of [
    ["用户在做一个给老年用户的应用", "你在做一个给老年用户的应用"],
    ["产品上线后有 300 个用户，用户想先拉一批新用户", "产品上线后有 300 个用户，你想先拉一批新用户"],
    ["用户觉得付费用户太少，只有 20 用户", "你觉得付费用户太少，只有 20 用户"],
    ["目标用户是学生，产品用户还少", "目标用户是学生，产品用户还少"],
    ["2026 年用户去了海边，今年用户想学琴", "2026 年你去了海边，今年你想学琴"],
    ["原本用户打算周六去，应该用户自己定", "原本你打算周六去，应该你自己定"],
    ["TA 和用户约好看展，会提醒该用户带伞", "TA 和你约好看展，会提醒你带伞"],
  ]) assert.equal(asYou(kept), shown);
});

test("a memory is found by the words on the page and by the words in the library", () => {
  const text = searchable("用户的风筝是橘色的。");
  assert.ok(text.includes("你的风筝") && text.includes("用户的风筝"));
  assert.equal(searchable("Anima 的用户手册"), "anima 的用户手册");
});
