import { useState } from "react";
import { Download, LockKeyhole, PackageOpen, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "../api";
import { ErrorNote, useAction } from "../bits";

type Preview = {
  fingerprint: string;
  profile: {
    name: string;
    description: string;
    persona: Record<string, string> | null;
    core_values: { rule: string }[];
    self_narrative: string;
  };
  memories: { content: string }[];
};

const FIELDS: Record<string, string> = {
  personality: "性格", speaking_style: "说话方式", background: "背景", scenario: "场景",
};

export default function SoulPackage({ id, name, upload }: { id: string; name: string; upload: () => void }) {
  const [view, setView] = useState<Preview>();
  const [checked, setChecked] = useState(false);
  const act = useAction();

  async function preview() {
    const next = await act.run(() => api.get<Preview>("/souls/" + id + "/share-preview"));
    if (next) { setView(next); setChecked(false); }
  }

  async function download(full: boolean) {
    if (!full && (!view || !checked)) return;
    const kind = full ? "private_full" : "share_sanitized";
    const ok = await act.run(async () => {
      const check = full ? "" : "&preview=" + view!.fingerprint;
      await api.download("/souls/" + id + "/export?mode=" + kind + check, "Anima-" + kind + ".anima");
      return true;
    });
    if (!ok) return;
    setView(undefined);
    toast(full ? "私人包已生成，请妥善保管" : "分享包已生成，请在浏览器下载中查看");
  }

  const s = view?.profile;
  const fields = s ? [
    ["名称", s.name], ["简介", s.description],
    ...Object.entries(FIELDS).map(([key, title]) => [title, s.persona?.[key]]),
    ["自述", s.self_narrative], ["价值观与边界", s.core_values.map(v => v.rule).join("\n")],
  ].filter(([, text]) => text) : [];

  return <section className="surface-card min-w-0 rounded-2xl border p-5">
    <h2 className="text-[17px] font-semibold">带走「{name}」</h2>
    <p className="mt-1 text-[13px] leading-6 text-muted-foreground">
      私人包包含专属记忆、角色设定、与你相处的手动偏好及渠道信息。未加密，请只留给自己。
      如需迁移全部对话、人物关系和项目，请在「系统设置 → 模型与备份」下载整库备份。
    </p>
    <div className="mt-4 flex flex-wrap gap-2">
      <Button size="sm" onClick={() => void download(true)} disabled={act.busy}><LockKeyhole />下载私人包</Button>
      <Button size="sm" variant="outline" onClick={() => void preview()} disabled={act.busy}><PackageOpen />预览分享包</Button>
      <Button size="sm" variant="outline" onClick={upload} disabled={act.busy}><Upload />导入 .anima 文件</Button>
    </div>
    {!view && <ErrorNote error={act.error} className="mt-3" />}
    {view && <Dialog open onOpenChange={open => { if (!open && !act.busy) setView(undefined); }}>
      <DialogContent className="flex max-h-[90dvh] min-w-0 flex-col gap-3 overflow-y-auto bg-card sm:max-w-[570px]" showCloseButton={!act.busy}>
        <DialogTitle className="flex items-center gap-2 pr-6"><PackageOpen className="size-5 text-primary" />检查分享内容</DialogTitle>
        <DialogDescription>仅包含下方的角色文字、公开记忆和功能开关等设定。已排除私人目标、关系偏好、对话、渠道和作者备注。请核对文字里是否提到了真实身份。</DialogDescription>
        <div className="min-h-36 overflow-auto rounded-xl border bg-muted/25 px-4 py-3 text-[13px] leading-6 [overflow-wrap:anywhere]" tabIndex={0}>
          <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
            {fields.map(([label, text]) => <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap">{text}</dd>
            </div>)}
          </dl>
          <h3 className="mt-3 border-t pt-3 font-medium">公开记忆 · {view.memories.length}</h3>
          {view.memories.length ? <ul className="mt-1 list-disc space-y-1 pl-4 marker:text-primary">
            {view.memories.map(({ content }, i) => <li className="whitespace-pre-wrap" key={i}>{content}</li>)}
          </ul> : <p className="text-muted-foreground">这个角色还没有公开记忆，分享包将只包含角色设定。</p>}
        </div>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" checked={checked} onCheckedChange={value => setChecked(value === true)} disabled={act.busy} />
          我已核对，以上文字可以分享
        </label>
        <ErrorNote error={act.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" disabled={act.busy} onClick={() => setView(undefined)}>取消</Button>
          {act.error && <Button variant="outline" size="sm" disabled={act.busy} onClick={() => void preview()}>重新预览</Button>}
          <Button size="sm" disabled={act.busy || !checked || !!act.error} onClick={() => void download(false)}><Download />下载分享包</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
