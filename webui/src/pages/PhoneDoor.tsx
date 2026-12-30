import { useCallback, useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import type { useAction } from "../bits";
import type { Door } from "../lib/dsh";

const help = "text-[13px] leading-relaxed text-muted-foreground";

export function useDoor(active: boolean) {
  const [door, setDoor] = useState<Door>();
  const load = useCallback(() => { api.get<Door>("/nearby").then(setDoor).catch(() => setDoor(undefined)); }, []);
  useEffect(() => { if (active) load(); }, [active, load]);
  return { door, setDoor };
}

/** Whether a phone may reach this computer. Closed unless the owner opens it here. */
export function PhoneDoor({ door, setDoor, act }: { door: Door; setDoor: (d: Door) => void; act: ReturnType<typeof useAction> }) {
  const change = (open: boolean) => void act.run(async () => { setDoor(await api.put<Door>("/nearby", { open })); return true; });
  return <div className="space-y-2">
    <label className="flex items-start gap-3">
      <Switch className="mt-1 shrink-0" checked={door.open} disabled={act.busy} onCheckedChange={change}/>
      <span className="text-sm">允许手机连到这台电脑
        <span className={help + " block"}>只有同一个网络里的手机能连，传输全程加密，只给 DSH 插件用。没有连接码的手机什么也看不到。</span></span>
    </label>
    {door.open && (door.addresses.length
      ? <p className={help}>这台电脑现在的地址：<span className="font-mono text-foreground">{door.addresses.join("、")}</span>。Windows 如果询问，请允许 Anima 使用「专用网络」。</p>
      : <p className={help} role="status">这台电脑还没连上网络。连上 Wi-Fi 或网线后，再打开这一页。</p>)}
  </div>;
}

/** The code as a picture, so nothing has to be sent through a chat app to reach the phone. */
export function CodePicture({ value }: { value: string }) {
  const { path, size } = useMemo(() => {
    const code = qrcode(0, "L");  // Long, and a screen is never dirty or torn. Larger squares help more than repair.
    code.addData(value, "Byte");
    code.make();
    const n = code.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { path: d, size: n + 8 };
  }, [value]);
  // Black on white in both themes, or some cameras cannot read it.
  return <svg role="img" aria-label="手机扫的连接码" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-80 max-w-full shrink-0 rounded-lg border">
    <rect width={size} height={size} fill="#fff"/><path d={path} fill="#000"/></svg>;
}
