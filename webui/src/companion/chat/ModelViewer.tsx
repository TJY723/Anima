import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { LocalModel } from "../../lib/modelFolder";
import { viewerMessage } from "../../lib/stage";

const scope = "anima-stage";
const notes = {
  missing: "未安装本机 Cubism Core，已切回原形象。",
  unsupported: "此设备暂不支持模型显示，已切回原形象。",
  invalid: "模型无法读取，请在场景里重新选择。",
  lost: "模型显示中断，可在场景里重新选择。",
};
type Status = "loading" | "loaded" | keyof typeof notes;
interface Props {
  model: LocalModel;
  playing: boolean;
  paused: boolean;
  tint?: string;
  onExit?: () => void;
  colors?: CSSProperties;
  children: ReactNode;
}

export const canExitStage = () => !document.querySelector('[role="dialog"],[role="menu"],.scene-edit,[role="alertdialog"]');

// A different selection must get its own browsing context, even for an identically named export.
let sequence = 0;
const keys = new WeakMap<LocalModel, number>();
export function modelKey(model: LocalModel) {
  if (!keys.has(model)) keys.set(model, ++sequence);
  return keys.get(model);
}

export function ModelViewer({ model, playing, paused, tint, onExit, colors, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [visible, show] = useState(false);
  const [status, set] = useState<Status>("loading");
  const mounted = visible && (status === "loaded" || status === "loading");
  const exit = useRef(onExit);
  const current = useRef({ playing, paused, tint });
  useLayoutEffect(() => { exit.current = onExit; }, [onExit]);
  useLayoutEffect(() => {
    let onscreen = !("IntersectionObserver" in window);
    const update = () => {
      const next = onscreen && !document.hidden;
      show(next);
      if (!next) set("loading");
    };
    const observer = onscreen ? null : new IntersectionObserver(([entry]) => {
      onscreen = entry.isIntersecting && entry.intersectionRatio > 0;
      update();
    }, { threshold: [0, .001] });
    observer?.observe(host.current!);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  useLayoutEffect(() => {
    current.current = { playing, paused, tint };
    frame.current?.contentWindow?.postMessage({ scope, type: "state", ...current.current }, location.origin);
  }, [playing, paused, tint]);
  useLayoutEffect(() => {
    if (!mounted) return;
    const child = frame.current?.contentWindow;
    if (!child) { set("unsupported"); return; }
    const timeout = setTimeout(() => set("unsupported"), 12000);
    const receive = (event: MessageEvent) => {
      const type = viewerMessage(event, child, location.origin);
      if (!type || type === "hit") return;
      if (type === "ready") {
        child.postMessage({ scope, type: "load", model, ...current.current }, location.origin);
      } else if (type === "exit") {
        if (canExitStage()) exit.current?.();
      } else {
        clearTimeout(timeout);
        set(type);
      }
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      clearTimeout(timeout);
      child.postMessage({ scope, type: "close" }, location.origin);
    };
  }, [mounted, model]);

  return <div ref={host} className="stage-actor" data-viewer={status} data-speaking={playing || undefined} style={colors}>
    {status !== "loaded" && children}
    {mounted && <iframe aria-label="Live2D 形象" ref={frame} src="./anima-stage/index.html" tabIndex={status === "loaded" ? 0 : -1}
      referrerPolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'"/>}
    {status !== "loaded" && status !== "loading" && <span role="status" className="model-note">{notes[status]}</span>}
  </div>;
}
