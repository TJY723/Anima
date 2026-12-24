import { useSyncExternalStore } from "react";
import { api } from "../../api";
import { newKey, plainly } from "../../lib/talk";
import { zone } from "../../lib/time";
import { joinLines, type TableLine, type TablePage } from "../../lib/together";
import { add, begin, end, finish, type Telling } from "../chat/Telling";

type Round = { turn: string; message: string; to: string[] };
type Running = Round & { dropped: boolean; halt: AbortController; telling?: Telling; key?: string };
export type TableState = {
  page?: TablePage; draft: string; to: string[]; note: string; busy: boolean; who?: string; telling?: Telling;
  /* Who had nothing to add this time, and who could not be reached. */
  quiet: string[]; missed?: Round & { who: string; why: string };
  fresh: Set<string>;
};
type Cell = { state: TableState; listeners: Set<() => void>; run?: Running };

// A round goes on when the page is left, and nothing of it is lost on the way back.
const cells = new Map<string, Cell>();
addEventListener("anima-lock", () => cells.clear());

function cellOf(id: string): Cell {
  let cell = cells.get(id);
  if (!cell) cells.set(id, cell = { state: { draft: "", to: [], note: "", busy: false, quiet: [], fresh: new Set() }, listeners: new Set() });
  return cell;
}
const url = (id: string) => "/together/" + id;

export function tableAt(id: string) {
  const cell = cellOf(id);
  const change = (next: Partial<TableState>) => { cell.state = { ...cell.state, ...next }; cell.listeners.forEach(tell => tell()); };
  const keep = (...lines: TableLine[]) => cell.state.page && change({ page: { ...cell.state.page, lines: joinLines(cell.state.page.lines, lines) } });

  async function load() {
    const got = await api.get<TablePage>(url(id));
    // Words that are just being written out here must not already stand on the page.
    const old = cell.state.page, page = cell.run ? { ...got, lines: got.lines.filter(l => l.turn !== cell.run!.turn || old?.lines.some(o => o.id === l.id)) } : got, first = page.lines[0]?.seq;
    // Older lines that were already opened stay. Newer ones follow the server, which may have dropped some.
    const older = old?.lines.filter(l => first !== undefined && l.seq < first) ?? [];
    change({ page: { ...page, lines: joinLines(older, page.lines), more: older.length ? old!.more : page.more, names: { ...old?.names, ...page.names } },
      ...(!cell.run && { busy: !!page.live, who: page.live?.who ?? undefined }) });
    return page;
  }
  async function older() {
    const page = cell.state.page;
    if (!page?.lines.length) return;
    const more = await api.get<TablePage>(url(id), { before: page.lines[0].seq });
    change({ page: { ...page, lines: joinLines(more.lines, page.lines), more: more.more, names: { ...more.names, ...page.names } } });
  }

  async function round(target: string, next: Partial<Round>) {
    if (cell.run || cell.state.busy) return;
    const run: Running = { turn: next.turn ?? newKey(), message: next.message ?? "", to: next.to ?? [], dropped: false, halt: new AbortController() };
    cell.run = run;
    change({ busy: true, who: undefined, telling: undefined, note: "", quiet: [], missed: undefined, ...(!next.turn && { draft: "", to: [] }) });
    const over = () => { if (run.telling) end(run.key!, run.telling); run.telling = undefined; };
    // The next one waits until the words before it stand on the page.
    let queue = Promise.resolve();
    const step = async (e: Record<string, unknown>) => {
      if (run.dropped) return;
      if (e.who) { run.key = id + run.turn + String(e.who); run.telling = undefined; change({ who: String(e.who), telling: undefined }); }
      else if (typeof e.say === "string") {
        if (!run.telling) change({ telling: run.telling = begin(run.key!) });
        add(run.telling!, e.say);
      } else if (e.line) {
        const line = e.line as TableLine;
        cell.state.fresh.add(line.id);
        if (line.soul_id) {
          if (!run.telling) change({ telling: run.telling = begin(run.key!) });
          await finish(run.telling!, line.text);
          if (run.dropped) return;
        }
        over(); keep(line); change({ telling: undefined, who: undefined });
      } else if (e.quiet) change({ quiet: [...cell.state.quiet, String(e.quiet)], who: undefined });
      else if (e.missed) { over(); change({ telling: undefined, who: undefined, missed: { turn: run.turn, message: run.message, to: run.to, who: String(e.missed), why: plainly(String(e.message)) } }); }
    };
    try {
      await api.lines<{ spoken: number }>(url(id) + "/talk", { message: run.message, to: run.to, turn: run.turn, target, tz: zone() },
        e => { queue = queue.then(() => step(e)); }, run.halt.signal);
      await queue;
    } catch (e) {
      await queue;
      if (run.dropped) return;
      cell.run = undefined;
      const page = await load().catch(() => undefined);
      const kept = page ? page.lines.some(l => l.turn === run.turn) : cell.state.page?.lines.some(l => l.turn === run.turn);
      change({ note: (e as Error).message, ...(!kept && { draft: cell.state.draft || run.message, to: run.to }) });
    } finally {
      over();
      if (cell.run === run) cell.run = undefined;
      if (!run.dropped && !cell.run) change({ busy: !!cell.state.page?.live && !!cell.state.note, who: undefined, telling: undefined });
    }
  }

  async function stop() {
    const run = cell.run, turn = run?.turn ?? cell.state.page?.live?.turn;
    if (!turn) return;
    if (run) { run.dropped = true; run.telling?.seen.forEach(tell => tell()); run.halt.abort(); }
    change({ telling: undefined, who: undefined });
    try {
      const { withdrawn } = await api.post<{ withdrawn: boolean }>(url(id) + "/stop", { turn });
      cell.run = undefined;
      const page = await load();
      change({ busy: !!page.live, ...(withdrawn && run && { draft: cell.state.draft || run.message, to: run.to }) });
    } catch (e) { cell.run = undefined; change({ busy: false, note: (e as Error).message }); }
  }

  async function withdraw(ids: string[]) {
    await api.post(url(id) + "/withdraw", { line_ids: ids });
    if (cell.state.page) change({ page: { ...cell.state.page, lines: cell.state.page.lines.filter(l => !ids.includes(l.id)) }, quiet: [], missed: undefined });
  }
  return { cell, change, load, older, round, stop, withdraw };
}
export type TableActions = ReturnType<typeof tableAt>;

export function useTable(at: TableActions) {
  return useSyncExternalStore(tell => { at.cell.listeners.add(tell); return () => { at.cell.listeners.delete(tell); }; }, () => at.cell.state);
}
