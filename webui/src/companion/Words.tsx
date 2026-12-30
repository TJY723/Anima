import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addWords } from "../lib/manner";
import "./speaking.css";

/* Words as small slips. Enter or a comma adds what was written. */
export function Words({ label, words, other, max, placeholder, set, note: aside }: {
  label: string; words: string[]; other: string[]; max: number; placeholder: string; set: (next: string[]) => void; note?: (word: string) => ReactNode;
}) {
  const [text, write] = useState(""), [note, tell] = useState("");
  const add = () => {
    if (!text.trim()) return;
    const { next, note } = addWords(words, text, max, other);
    tell(note); if (next.length > words.length) { set(next); write(""); }
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); add(); }
    if (e.key === "Backspace" && !text && words.length) set(words.slice(0, -1));
  };
  return <div className="words">
    {words.length > 0 && <ul aria-label={label}>{words.map(w => <li key={w}><span>{w}</span>{aside?.(w)}
      <button type="button" aria-label={"去掉「" + w + "」"} onClick={() => set(words.filter(x => x !== w))}><X/></button></li>)}</ul>}
    <div className="inline-form">
      <Input aria-label={"添加" + label} value={text} placeholder={placeholder} onChange={e => { write(e.target.value); tell(""); }} onKeyDown={key}/>
      <Button type="button" variant="outline" disabled={!text.trim()} onClick={add}><Plus/>添加</Button>
    </div>
    {note && <p className="words-note" role="status">{note}</p>}
  </div>;
}
