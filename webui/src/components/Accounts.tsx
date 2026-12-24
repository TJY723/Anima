import { useState } from "react";
import { Link2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "../api";
import { Block, ErrorNote, useAction } from "../bits";

export type Account = { id: string; platform: string; external_id: string };
const platformName = (s: string) => s === "wechat" ? "微信" : s === "qq" ? "QQ" : s;

/* Which chat accounts belong to one person. Nobody is recognised by a nickname. */
export function Accounts({ person, name, mine, accounts, changed }: { person: string; name: string; mine?: boolean; accounts: Account[]; changed: () => Promise<void> }) {
  const [edit, setEdit] = useState<"link" | Account>();
  const [id, setId] = useState("");
  const [platform, setPlatform] = useState("qq");
  const [confirmed, setConfirmed] = useState(false);
  const act = useAction();
  const open = (what: "link" | Account) => { setId(""); setConfirmed(false); act.setError(null); setEdit(what); };
  async function save() {
    const path = "/people/" + person + "/accounts";
    const done = await act.run(async () => {
      if (edit === "link") await api.post(path, { platform, external_id: id, confirmed });
      else if (edit) await api.del(path + "/" + edit.id);
      return true;
    });
    if (!done) return;
    toast(edit === "link" ? "账号已绑定" : "账号已解绑");
    setEdit(undefined); await changed();
  }
  return <Block title={mine ? "你的聊天账号" : "聊天账号"} action={<button type="button" className="text-link" onClick={() => open("link")}><Link2/>绑定</button>}>
    {accounts.length ? <ul className="lines">{accounts.map(a => <li key={a.id}>
      <span>{platformName(a.platform)}<small className="tabular-nums">{a.external_id}</small></span>
      <button type="button" className="text-link" aria-label={"解绑 " + a.external_id} onClick={() => open(a)}>解绑</button></li>)}</ul>
      : <p className="empty-line">{mine ? "绑定后，伙伴在 QQ 或微信里才认得出是你。" : "绑定后，伙伴才认得出是这个人。不会只凭昵称认人。"}</p>}
    <Dialog open={!!edit} onOpenChange={o => { if (!o && !act.busy) setEdit(undefined); }}>
      <DialogContent>
        <DialogTitle>{edit === "link" ? "绑定聊天账号" : "解绑账号"}</DialogTitle>
        <DialogDescription className="break-all">{edit === "link" ? "填平台给的固定号码，昵称可能重名。这里不会登录任何账号。"
          : edit && "解开 " + platformName(edit.platform) + " " + edit.external_id + " 和「" + name + "」的关联。聊天记录会保留。"}</DialogDescription>
        <form className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void save(); }}>
          {edit === "link" && <>
            <div className="chips" role="group" aria-label="平台">{["qq", "wechat"].map(p =>
              <button type="button" key={p} aria-pressed={platform === p} onClick={() => { setPlatform(p); setConfirmed(false); }}>{platformName(p)}</button>)}</div>
            <Input required maxLength={160} aria-label="账号 ID" placeholder={platform === "qq" ? "QQ 号" : "微信接入端给的用户 ID"} value={id}
              onChange={e => { setId(e.target.value); setConfirmed(false); }}/>
            <label className="flex items-start gap-2 break-all text-sm">
              <input className="mt-1 accent-primary" required type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>
              我确认这个账号属于「{name}」
            </label></>}
          <ErrorNote error={act.error}/>
          <Button className="justify-self-end" disabled={act.busy || edit === "link" && (!id.trim() || !confirmed)}>{edit === "link" ? "确认绑定" : "确认解绑"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  </Block>;
}
