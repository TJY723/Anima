import {test} from "node:test";
import assert from "node:assert/strict";
import { linkedTerms, archiveEntries, bookPage, chapterOf, splitNote, attachHistory } from "../src/lib/archive.ts";
import { personalMemories } from "../src/lib/personal.ts";

const make = (id,fields={}) => ({ id, kind:"note", namespace_id:"soul", content:"春天的第一场雨", created_at:"2026-03-01",updated_at:"2026-03-05",...fields });
const long = "第一次录下风声\n\n" + "左声道。".repeat(1400) + "\n录音笔藏在袖口。";
const insight = {id:"same",active:true,retention:"stated",term:"收帆",category:"用语",meaning:"停下来想想",excerpt:"收帆吧",at:"2026-03-02"};
const moment = {id:"same",kind:"plan",label:"约定",excerpt:"周末一起听雨",at:"2026-03-04",mood:"期待",topic_label:"音乐"};
const story = {...moment,id:"other",kind:"joy",label:"好消息"};
const journal = { insights:[insight,{...insight,id:"old",retention:"past"},{...insight,id:"ignored",excluded:true},{...insight,id:"inactive",active:false}],
  feelings:{enabled:true,threads:[],timeline:[moment,story,{...moment,id:"gone",ignored:true}]} };

test("the personal archive isolates the selected private space and keeps owner notes separate",()=>{
  const rows = [make("p"),make("x",{namespace_id:"other"}),make("g",{namespace_id:"owner"}),make("l",{namespace_id:"lore"}),
    make("z",{namespace_id:"project"}),make("s",{temporal:"expired"}),make("t",{deleted_at:"today"})];
  const soul={character_namespace_id:"soul",own_namespace_ids:["soul","lore"],share_global:true};
  const entries=archiveEntries(personalMemories(rows,soul,"owner"),journal);
  assert.deepEqual(entries.map(e=>e.key).sort(),["insight:same","memory:p","moment:other","moment:same"]);
  assert.deepEqual(archiveEntries([], {...journal,feelings:{...journal.feelings,enabled:false}}).map(e=>e.key),["insight:same"]);
});

test("all saved paragraphs and matches near the end survive long-form reading",()=>{
  const [entry]=archiveEntries([make("p",{content:long})]);
  const note=splitNote(long);
  assert.equal(note.title,"第一次录下风声");
  assert.match(note.body,/左声道。\n录音笔/);
  assert.equal(splitNote("单独一行").body,"单独一行");
  assert.equal(splitNote("很长".repeat(400)).body.length,800);
  assert.deepEqual(bookPage([entry],"all","袖口","",false),[entry]);
  assert.equal(entry.text,long);
});

test("index handles both recorded and observed promises, real dates and full-search beyond 40 rows",()=>{
  const entries=archiveEntries([make("p",{kind:"agreement"}),make("a",{kind:"event",occurred_at:"2025-01-01"}), ...Array.from({length:50},(_,i)=>make("n"+i,{content:"片段 "+i}))],journal);
  assert.deepEqual(bookPage(entries,"plans","","",false).map(x=>x.key),["moment:same","memory:p"]);
  assert.deepEqual(bookPage(entries,"stories","","",true).map(x=>x.key),["memory:a","moment:other"]);
  assert.equal(bookPage(entries,"all","片段 49","",false).length,1);
  assert.equal(bookPage(entries,"all","  收帆  ","",false).length,1);
  assert.equal(bookPage(entries,"notes","","note",false).length,50);
  assert.equal(chapterOf(entries.find(x=>x.key==="insight:same")),"insights");
});

test("personal shorthand links only exact mentions to current notes, without inferring associations",()=>{
  const rows=archiveEntries([make("diary",{content:"码头那次说了「收帆」。"}),make("elsewhere")],journal);
  const cue=rows.find(e=>e.type==="insight");
  assert.deepEqual(linkedTerms(rows,cue).map(e=>e.key),["memory:diary"]);
  assert.deepEqual(linkedTerms(rows,rows[0]).map(e=>e.key),["insight:same"]);
  assert.deepEqual(linkedTerms(rows,rows[1]),[]);
  assert.deepEqual(linkedTerms(rows,{...cue,item:{...cue.item,term:""}}),[]);
});

test("paging across a correction cannot resurrect ignored moments or leak previous soul data",()=>{
  const older={timeline:[story],more:false,revision:7,first:"same",path:"A"};
  const head={timeline:[moment],more:true};
  assert.equal(attachHistory(head,older,7,"A").timeline.length,2);
  for (const [revision,path] of [[8,"A"],[7,"B"]])assert.deepEqual(attachHistory(head,older,revision,path),head);
  assert.deepEqual(attachHistory({timeline:[],more:false},older,7,"A").timeline,[]);
});

test("the shared archive finds a note by what it shows, and leaves quotes as they were said",()=>{
  const entries=archiveEntries([make("k",{content:"用户的风筝是橘色的。"})],{...journal,insights:[{...insight,excerpt:"用户太多了"}]});
  assert.deepEqual(bookPage(entries,"all","你的风筝","",false).map(x=>x.key),["memory:k"]);
  assert.deepEqual(bookPage(entries,"all","用户太多","",false).map(x=>x.key),["insight:same"]);
  assert.equal(bookPage(entries,"all","你太多","",false).length,0);
});
