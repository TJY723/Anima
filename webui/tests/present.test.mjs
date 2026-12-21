import { test } from "node:test";
import assert from "node:assert/strict";
import { presentState, visibleInsights } from "../src/lib/present.ts";

const repair = {kind:"repair", cause:"apology"};
const sleep = {kind:"care", topic:"sleep", topic_label:"睡眠"};
const now = { enabled:true, current:"apology", mood:"动容", strength:.36, threads:[repair,sleep],
  trajectory:[{mood:"沮丧"}], timeline:[{excerpt:"私聊原文"}], reason:"过去的原因" };

test("a present-tense snapshot includes live concerns, never the old timeline or private excerpt",()=>{
  const view=presentState(now);
  assert.match(view.summary,/愿意/);
  assert.equal(view.concerns.length,2);
  assert.match(view.concerns[0],/分歧|和好/);
  assert.match(view.concerns[1],/睡|休息/);
  assert.doesNotMatch(JSON.stringify(view),/私聊原文|沮丧|过去的原因|上次|之前|变化/);
  assert.notEqual(view.intensity,presentState({...now,strength:.91}).intensity);
});

test("a quiet mood may have open matters without implying conflict, blame or missed commitments",()=>{
  const plan={kind:"plan",topic_label:"小说",status:"overdue"};
  const f={...now,current:"",mood:"平静",threads:[plan],last_at:"2026-05-01"};
  const view=presentState(f);
  assert.match(view.concerns[0],/小说.*确认/);
  assert.doesNotMatch(JSON.stringify(view),/失约|已经|过去|缓和|和好|道歉/);
  assert.deepEqual(presentState({...f,threads:[]}).concerns,[]);
});

test("locked, disabled and uncertain readings cannot claim current feelings",()=>{
  for (const f of [{...now,enabled:false},{...now,locked:true,reason:"自定义心境"}]){
    const v=presentState(f);
    assert.equal(v.intensity,"");
    assert.deepEqual(v.concerns,[]);
    assert.doesNotMatch(v.summary,/愿意|和好|道歉/);
  }
  assert.equal(presentState({...now,locked:true,reason:"自定义心境"}).summary,"自定义心境");
  const guess=presentState({...now,inferred:true,threads:[{...sleep,inferred:true}]});
  assert.match(guess.summary,/可能|推测/);
  assert.match(guess.concerns[0],/可能|待确认/);
  assert.equal(guess.intensity,"");
});

test("only active, distinct kinds of understanding are shown",()=>{
  const a={category:"在意",active:true,retention:"stated"};
  const b={category:"用语",active:true,retention:"confirmed"};
  assert.deepEqual(visibleInsights([{...a,excluded:true},{...a,retention:"past"},
    {...b,active:false},a,{...a,meaning:"另一条"},b]),[a,b]);
});

test("situational attitude takes precedence over standing habits, while locks and uncertainty are respected",()=>{
  const usual="下次聊新概念时，用一个例子。";
  assert.match(presentState(now).stance,/确认/);
  assert.doesNotMatch(presentState(now).stance,/下次|例子/);
  assert.equal(presentState({...now,locked:true}).stance,"");
  assert.equal(presentState({...now,inferred:true,threads:[]}).stance,"");
  assert.match(presentState({...now,current:"",threads:[sleep]}).stance,/问候|关心/);
  assert.match(presentState({...now,current:"care",threads:[{kind:"space"},sleep]}).stance,/空间/);
  assert.equal(presentState({...now,current:"",threads:[]}).stance,"");
  assert.doesNotMatch(JSON.stringify(presentState({...now,reason:usual})),/下次/);
});
