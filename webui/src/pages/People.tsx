import { useCallback, useEffect, useState } from "react";
import { Check, ContactRound, Globe2, Link2, LockKeyhole, Pencil, Plus, Search, Unlink2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type SimulateResult } from "../api";
import { Empty, ErrorNote, Loading, Page, Tag, useAction } from "../bits";
import { useApp } from "../store";
import { PairMemory } from "./RelationshipPanel";

type Account = { id: string; platform: string; external_id: string };
type Names = { dm: string; group: string; public: string };
type Person = {
  id: string; name: string; is_owner: boolean;
  accounts: Account[]; addresses: (Names & { soul_id: string })[];
};
const platformName = (s: string) => s === "wechat" ? "微信" : s === "qq" ? "QQ" : s;
const scenes = [
  { key: "dm", label: "私聊", Icon: LockKeyhole },
  { key: "group", label: "群聊", Icon: Users },
  { key: "public", label: "公开场合", Icon: Globe2 },
] as const;
const selectStyle = "h-9 max-w-full rounded-lg border border-input bg-card px-3 text-sm";

export default function People({ initialSoul, initialPerson }: { initialSoul?: string; initialPerson?: string }) {
  const { souls, go, overview } = useApp();
  const [people, setPeople] = useState<Person[]>();
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<"create" | "rename" | "link" | Account>();
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState("qq");
  const [confirmed, setConfirmed] = useState(false);
  const { run, error, setError, busy } = useAction();
  const load = useCallback(async () => {
    const rows = await run(() => api.get<Person[]>("/people"));
    if (rows) setPeople(rows);
  }, [run]);
  useEffect(() => { void load(); }, [load]);

  const person = people?.find(p => p.id === initialPerson) ?? people?.[0];
  const soul = souls.find(s => s.id === initialSoul) ?? souls[0];
  const matches = people?.filter(p => [p.name, ...p.accounts.map(a => a.external_id),
    ...p.addresses.flatMap(a => [a.dm, a.group, a.public])].some(s => s.toLowerCase().includes(query.trim().toLowerCase())));
  const select = (pid: string, sid = soul?.id) => go("people/" + (sid ?? "all") + "/" + pid);

  function open(mode: NonNullable<typeof edit>) {
    setName(mode === "rename" ? person?.name ?? "" : "");
    setPlatform("qq"); setConfirmed(false); setError(null); setEdit(mode);
  }

  async function save() {
    if (!person || !edit) return;
    const target = "/people/" + person.id;
    const id = await run(async () => {
      if (edit === "create") return (await api.post<{ id: string }>("/people", { name })).id;
      if (edit === "rename") await api.patch(target, { name });
      else if (edit === "link") await api.post(target + "/accounts", { platform, external_id: name, confirmed });
      else await api.del(target + "/accounts/" + edit.id);
      return person.id;
    });
    if (!id) return;
    setEdit(undefined); setQuery(""); await load(); select(id);
    toast(edit === "link" ? "已确认账号归属" : typeof edit === "object" ? "账号已解绑" : "人物档案已保存");
  }

  return <Page wide title="人物与关系" desc="先选一个人，再切换伙伴，看看彼此是怎么相处的。"
    actions={<Button disabled={!person} onClick={() => open("create")}><Plus />新增人物</Button>}>
    {!edit && <ErrorNote error={error} />}
    {!people && !error && <Loading />}
    {person && <div className="grid gap-5 md:grid-cols-[minmax(204px,26%)_minmax(0,1fr)]">
      <aside className="min-w-0">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 size-4 text-faint" />
          <Input value={query} onChange={e => setQuery(e.target.value)} className="bg-card pl-9"
            aria-label="搜索人物" placeholder="姓名、称呼或账号" />
        </div>
        <div className="mt-3 flex gap-1 overflow-auto md:max-h-[64vh] md:flex-col">
          {matches?.map(p => <button key={p.id} onClick={() => select(p.id)} aria-pressed={p.id === person.id}
            className={cn("flex min-w-36 items-center gap-3 rounded-xl border p-3 text-left md:min-w-0",
              p.id === person.id ? "border-primary/30 bg-card shadow-xs" : "border-transparent hover:bg-card/60")}>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-base font-medium text-primary">
              {Array.from(p.name)[0]}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{p.name}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{p.accounts.length} 个账号{p.is_owner && " · 本人"}</span>
            </span>
          </button>)}
          {!matches?.length && <p className="px-2 py-3 text-sm text-muted-foreground">未找到对应人物</p>}
        </div>
      </aside>
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <ContactRound className="size-5 shrink-0 text-primary" />
            <h2 className="truncate text-xl font-semibold">{person.name}</h2>
            {person.is_owner && <Tag color="green">本人</Tag>}
            <Button size="sm" variant="ghost" onClick={() => open("rename")}><Pencil />改备注</Button>
          </div>
          {soul && <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <span className="shrink-0">伙伴视角</span>
            <Select value={soul.id} onValueChange={v => select(person.id, v)}>
              <SelectTrigger aria-label="选择伙伴" className="h-9 min-w-[150px] max-w-56 bg-card font-medium text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {souls.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>}
        </div>
        {soul && <PairMemory key={person.id + soul.id} person={person.name} soul={soul.name}
          chat={person.is_owner ? () => go("home/" + soul.id + "/playground") : undefined}
          path={"/people/" + person.id + "/relationships/" + soul.id} />}
        <section className="rounded-2xl border bg-card shadow-xs">
          <div className="px-5 pb-2 pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">平台账号</h3>
              <div className="flex flex-wrap items-center gap-2">
                {!overview.preview_mode && soul && person.accounts.length > 0 &&
                  <Button variant="link" size="sm" className="px-1" onClick={() => go("vessels/astrbot")}>连接 AstrBot</Button>}
                <Button variant="outline" size="sm" onClick={() => open("link")}><Link2 />绑定账号</Button>
              </div>
            </div>
            {person.accounts.length === 0 && <p className="py-1 text-sm text-muted-foreground">还没有绑定账号。不会根据昵称自动认人。</p>}
            {person.accounts.map(a => <div key={a.id} className="flex items-center gap-3 border-t py-2.5">
              <Tag color={a.platform === "qq" ? "blue" : "green"}>{platformName(a.platform)}</Tag>
              <code className="min-w-0 break-all text-sm">{a.external_id}</code>
              <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => open(a)}><Unlink2 />解绑</Button>
            </div>)}
          </div>
        </section>
        <section className="rounded-2xl border bg-card p-5 shadow-xs">
          <h3 className="break-all font-semibold">{soul?.name ?? "伙伴"}如何称呼{person.name}</h3>
          {soul ? <Addresses key={person.id + soul.id} person={person} soulId={soul.id} reload={load} />
            : <Empty className="mt-4" title="先添加一个角色或助手">
              <Button variant="link" onClick={() => go("characters")}>打开角色档案</Button>
              <Button variant="link" onClick={() => go("vessels")}>连接应用</Button>
            </Empty>}
        </section>
      </div>
    </div>}
    <Dialog open={!!edit} onOpenChange={o => { if (!o && !busy) { setEdit(undefined); setError(null); } }}>
      <DialogContent>
        <DialogTitle>{edit === "create" ? "新增人物" : edit === "rename" ? "修改本地备注" : edit === "link" ? "绑定平台账号" : "解绑账号"}</DialogTitle>
        <DialogDescription className="break-all">{edit === "link" ? "填写接入端提供的稳定用户 ID，昵称可能重名。此操作不会登录平台。"
          : typeof edit === "object" ? "解除 " + platformName(edit.platform) + " 账号 " + edit.external_id + " 与「" + person?.name + "」的关联。历史记录保留。"
          : "本地备注用来区分人物，实际称呼由下方的场合设置决定。"}</DialogDescription>
        <form className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void save(); }}>
          {edit === "link" && <select className={selectStyle} aria-label="平台" value={platform} onChange={e => { setPlatform(e.target.value); setConfirmed(false); }}>
            <option value="qq">QQ</option><option value="wechat">微信</option>
          </select>}
          {typeof edit === "string" && <Input required maxLength={edit === "link" ? 160 : 80} aria-label={edit === "link" ? "账号 ID" : "人物备注"}
            placeholder={edit === "link" ? "账号 ID" : "本地备注名"} value={name} onChange={e => { setName(e.target.value); setConfirmed(false); }} />}
          {edit === "link" && <label className="flex items-start gap-2 break-all text-sm">
            <input className="mt-1 accent-primary" required type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            我确认这个账号属于「{person?.name}」
          </label>}
          <ErrorNote error={error} />
          <Button className="justify-self-end" disabled={busy || (typeof edit === "string" && !name.trim()) || (edit === "link" && !confirmed)}>
            {edit === "link" ? "确认绑定" : typeof edit === "object" ? "确认解绑" : "保存人物"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  </Page>;
}

function Addresses({ person, soulId, reload }: { person: Person; soulId: string; reload: () => Promise<void> }) {
  const saved = person.addresses.find(a => a.soul_id === soulId);
  const [names, setNames] = useState<Names>({ dm: saved?.dm ?? "", group: saved?.group ?? "", public: saved?.public ?? "" });
  const [preview, setPreview] = useState("");
  const [source, setSource] = useState("");
  const [scene, setScene] = useState<keyof Names>("dm");
  const act = useAction();
  const account = person.accounts.find(a => a.id === source) ?? person.accounts[0];
  const dirty = scenes.some(({ key }) => names[key] !== (saved?.[key] ?? ""));
  async function save() {
    const res = await act.run(() => api.put<Names>("/people/" + person.id + "/addresses/" + soulId, names));
    if (res) { setNames(res); await reload(); toast("已保存这个伙伴的称呼"); }
  }
  async function check() {
    const result = await act.run(() => api.post<SimulateResult>("/souls/" + soulId + "/simulate", {
      message: "你好", audience: scene, sender_platform: account.platform, sender_external_id: account.external_id,
      mode: "eco", use_llm: false, commit_turn: false,
    }));
    setPreview(result?.compiled_context.sections.find(s => s.id === "address")?.text.split("\n").slice(1).join("") ?? "");
  }
  useEffect(() => { setPreview(""); }, [account?.id, scene]);
  return <>
    <p className="mt-2 text-sm text-muted-foreground">留空时使用中性表达。群聊和公开场合不会沿用私聊称呼。</p>
    <div className="my-5 grid gap-4 sm:grid-cols-3">
      {scenes.map(({ key, label, Icon }) => <label key={key} className="grid min-w-0 gap-2 text-sm">
        <span className="flex items-center gap-2"><Icon className="size-4 text-primary" />{label}</span>
        <Input maxLength={40} value={names[key]} placeholder="不指定" onChange={e => { setNames({ ...names, [key]: e.target.value }); setPreview(""); }} />
      </label>)}
    </div>
    <div className="flex justify-end"><Button onClick={() => void save()} disabled={!dirty || act.busy}><Check />保存称呼</Button></div>
    {account && <div className="mt-5 border-t pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <select disabled={act.busy} className={cn(selectStyle, "min-w-0 flex-1")} value={account.id} onChange={e => setSource(e.target.value)} aria-label="测试账号">
          {person.accounts.map(a => <option key={a.id} value={a.id}>{platformName(a.platform)} · {a.external_id}</option>)}
        </select>
        <select disabled={act.busy} className={selectStyle} aria-label="测试场合" value={scene} onChange={e => setScene(e.target.value as keyof Names)}>
          {scenes.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <Button variant="outline" disabled={dirty || act.busy} onClick={() => void check()}>测试称呼</Button>
      </div>
      {preview && <p role="status" className="mt-3 rounded-xl bg-primary/10 p-3 text-sm text-primary">{preview}</p>}
    </div>}
    <ErrorNote error={act.error} />
  </>;
}
