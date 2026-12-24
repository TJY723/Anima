import { test } from "node:test";
import assert from "node:assert/strict";
import { arcPoints, arcSource, cardText, pendingText, displaySource, previewKey } from "../src/lib/feelings.ts";

const event=(mood, id=mood)=>({id,mood,at:"2026-06-01",excerpt:"私人原话",origin:"local"});
const basic={ current:"care", mood:"挂念", enabled:true, last_at:"2026-06-01", pending:{kind:"care",topic_label:"睡眠"},
  reason:"默认解释", disposition:"calm", timeline:[event("挂念"),event("愉悦"),event("期待")] };

test("summary and changes show why the state matters without quoting a private message",()=>{
  const t=cardText(basic);
  assert.match(t.title,/睡眠|休息/);
  assert.match(t.body,/问候|关心|先听/);
  assert.doesNotMatch(JSON.stringify(t),/私人原话|%|0\.\d/);
  assert.deepEqual(arcPoints(basic).map(p=>p.mood), ["期待","愉悦","挂念"]);
  const lower={...basic,current:"",mood:"平静",timeline:[event("温暖"), {...event("愉悦"),ignored:true},
    {...event("动容"),calibrated:true},event("温暖","old")]};
  assert.deepEqual(arcPoints(lower).map(p=>p.mood),["温暖","平静"]);
});

test("a locked, paused, disabled or inferred feeling is labelled honestly",()=>{
  assert.match(cardText({...basic,locked:true}).title,/锁定/);
  assert.match(cardText({...basic,paused:true}).status,/暂停/);
  assert.match(cardText({...basic,inferred:true}).title,/可能|也许/);
  assert.match(cardText({...basic,enabled:false}).title,/关闭/);
  assert.deepEqual(arcPoints({...basic,locked:true}).map(p=>p.mood),["挂念"]);
  assert.doesNotMatch(JSON.stringify(cardText({...basic,current:"",last_at:null,pending:null,timeline:[],mood:"平静"})),/完全信任|亲密|睡眠/);
});

test("a past date is an open question, and a correction always outranks automatic provenance",()=>{
  const plan=pendingText({kind:"plan",topic_label:"项目",status:"overdue"});
  assert.match(plan,/项目/);
  assert.match(plan,/待确认|没确认|未确认/);
  assert.doesNotMatch(plan,/失约|爽约|责备/);
  assert.match(displaySource({...event("在意"),origin:"model"}),/推测/);
  assert.match(displaySource({...event("在意"),origin:"model",correction:"care"}),/修正/);
  assert.match(displaySource({...event("在意"),correction:"joy",excluded:true,ignored:true}),/忽略/);
});

test("a stale preview cannot survive an update in a different workspace or a new private turn",()=>{
  const rel={revision:1,messages:2,feelings:basic};
  const first=previewKey("/one",rel);
  for (const other of [previewKey("/two",rel),previewKey("/one",{...rel,messages:3}),
    previewKey("/one",{...rel,revision:2}),previewKey("/one",{...rel,feelings:{...basic,current:"relief"}})])
    assert.notEqual(first,other);
});

test("an aside that never changed the mood does not appear as a transition",()=>{
  const point={mood:"挂念",at:basic.last_at};
  const corrected={...basic,trajectory:[point],timeline:[event("温暖"),event("挂念")]};
  assert.deepEqual(arcPoints(corrected), [point]);
});

test("a calmer moment preserves repair progress and refreshes the decision preview",()=>{
  const pending={kind:"repair",cause:"friction",status:"open"};
  const calm={...basic,current:"",mood:"平静",pending};
  const next={...calm,pending:{...pending,cause:"apology"}};
  assert.match(pendingText(next.pending),/道歉/);
  assert.match(pendingText({...pending,cause:"tentative"}),/和好/);
  const key=feelings=>previewKey("/one",{revision:1,messages:3,feelings});
  assert.notEqual(key(calm),key(next));
});

test("mood links require one exact, visible source", () => {
  const point = { mood:"动容", at:"2026-01-04" };
  const record = {...point, id:"a"};
  const state = {...basic, timeline:[record]};
  assert.equal(arcSource(state, point), record);
  for (const flag of ["excluded", "calibrated", "ignored"]) {
    const hidden = {...record, [flag]:true};
    assert.equal(arcSource({...state, timeline:[hidden]}, point), undefined);
    assert.equal(arcPoints({...state, timeline:[hidden]}).length, 1);
  }
  assert.equal(arcSource({...state, timeline:[record, {...record, id:"b"}]}, point), undefined);
  assert.equal(arcSource(state, {...point, mood:"平静"}), undefined);
  assert.equal(arcSource(state, {...point, at:"2026-01-05"}), undefined);
  assert.equal(arcSource({...state, locked:true}, point), undefined);
});
