import { useEffect, useMemo, useState } from "react";
import { BookHeart, ChevronRight, LockKeyhole, Pin } from "lucide-react";
import { api, type SoulProfile } from "../api";
import { dayLabel, entryLabel, entryTitle } from "../entryText";
import { fmtTime } from "../labels";
import { moodHue } from "../lib/aura";
import { archiveEntries } from "../lib/archive";
import { personalMemories } from "../lib/personal";
import { latestBook, profileParts } from "../lib/soulHome";
import type { Chapter } from "../pages/Memoirs";
import type { Relationship } from "../pages/RelationshipPanel";
import { useApp } from "../store";
import { Block } from "../bits";

function BookLink({ id, revision }: { id: string; revision: string }) {
  const { overview } = useApp();
  const [book, setBook] = useState<Chapter>();
  const path = "/people/" + overview.owner_id + "/relationships/" + id + "/stories";
  useEffect(() => {
    let active = true;
    api.get<{ chapters: Chapter[] }>(path, { topic: "", offset: 0 })
      .then(({ chapters }) => { if (active) setBook(latestBook(chapters)); })
      .catch(() => { if (active) setBook(undefined); });
    return () => { active = false; };
  }, [path, revision]);
  if (!book) return null;
  return <a className="book-link" href={"#/shared/" + id + "/book/" + book.id}>
    <BookHeart/><span><small>最近写成的长篇回忆</small>{book.title}</span><ChevronRight/>
  </a>;
}

/* What happened lately: saved notes and lived moments on one line of time. */
export function Recent({ soul, data, open }: { soul: SoulProfile; data?: Relationship; open?: (moment: string) => void }) {
  const { mems, overview, setPeek, setCreating } = useApp();
  const notes = useMemo(() => personalMemories(mems, soul, overview.global_namespace_id), [mems, soul, overview.global_namespace_id]);
  // Interpretations have their own list, so only events and notes appear here.
  const rows = useMemo(() => archiveEntries(notes, data).filter(e => e.type !== "insight").sort((a, b) => b.time - a.time), [notes, data]);
  let last = "";
  return <Block title="最近" action={rows.length > 0 && <a className="text-link" href={"#/shared/" + soul.id}>全部回忆<ChevronRight/></a>}>
    {rows.length > 0 ? <ol className="recent">
      {rows.slice(0, 7).map(row => {
        const day = dayLabel(row.at), first = day !== last;
        last = day;
        return <li key={row.key} data-first={first || undefined}
          style={row.type === "moment" ? { "--dot": `hsl(${moodHue(row.item.mood)} 58% 56%)` } as React.CSSProperties : undefined}>
          <time dateTime={row.at} title={fmtTime(row.at)}>{first ? day : ""}</time>
          <button onClick={() => row.type === "memory" ? setPeek(row.item.id) : row.type === "moment" && open?.(row.item.id)}>
            <span>{entryTitle(row)}</span>
            <small>{row.type === "memory" && !!row.item.pinned && <Pin aria-label="铭刻"/>}
              {row.type === "memory" && row.item.visibility === "private" && <LockKeyhole aria-label="私密"/>}
              {row.type === "moment" ? row.item.mood : row.type === "memory" && row.item.kind === "fact" ? "" : entryLabel(row)}</small>
          </button>
        </li>;
      })}
    </ol> : <p className="empty-line">还没有共同的记忆。
      <button className="text-link" onClick={() => setCreating(true, "note")}>写下第一件事<ChevronRight/></button></p>}
    {!profileParts(soul.modules).simple && <BookLink key={soul.id} id={soul.id} revision={[data?.revision, data?.messages, notes.length, notes[0]?.updated_at].join("/")}/>}
  </Block>;
}
