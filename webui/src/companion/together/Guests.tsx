import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "../../api";
import { ErrorNote, useAction } from "../../bits";
import { SoulAvatar } from "../../components/SoulAvatar";
import type { Table, Tables } from "../../lib/together";

/* Who sits at the table, and what it is called. */
export function Guests({ all, table, done, submit }: { all: Tables; table?: Table; done: (t: Table) => void; submit: string }) {
  const [chosen, choose] = useState<string[]>(() => table?.members.map(m => m.id) ?? (all.people.length <= 3 ? all.people.map(p => p.id) : []));
  const [name, setName] = useState(table?.name ?? "");
  const act = useAction(), id = table?.id;
  const full = chosen.length >= all.seats;
  const save = async () => {
    const body = { name: name.trim(), members: chosen };
    const saved = await act.run(() => id ? api.put<Table>("/together/" + id, body)
      : api.post<Table>("/together", body));
    if (saved) done(saved);
  };
  return <form className="guests" onSubmit={e => { e.preventDefault(); void save(); }}>
    <div className="guest-list" role="group" aria-label="叫谁来">{all.people.map(p => {
      const on = chosen.includes(p.id);
      return <button key={p.id} type="button" aria-pressed={on} disabled={!on && full}
        onClick={() => choose(on ? chosen.filter(c => c !== p.id) : [...chosen, p.id])}>
        <SoulAvatar id={p.id} name={p.name} size={52}/><strong>{p.name}</strong>{on && <Check/>}</button>;
    })}</div>
    {all.people.length > all.seats && <p className="part-hint">一桌最多坐 {all.seats} 位伙伴。</p>}
    <Input aria-label="这一桌的名字" value={name} maxLength={24} placeholder="给这一桌取个名字，可以不填" onChange={e => setName(e.target.value)}/>
    <ErrorNote error={act.error}/>
    <Button disabled={act.busy || chosen.length < 2}>{chosen.length < 2 ? "至少叫两位" : submit}</Button>
  </form>;
}
