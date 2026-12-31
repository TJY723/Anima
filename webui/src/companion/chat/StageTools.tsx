import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Check, Ellipsis, Expand, FolderOpen, ImagePlus, Images, Minimize2, Pause, Play, ReceiptText, RefreshCw, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { SoulProfile } from "../../api";
import { Portrait } from "../../components/Portrait";
import { SoulAvatar } from "../../components/SoulAvatar";
import { flameOf } from "../../lib/aura";
import { pictureForChat } from "../../lib/avatar";
import type { Feelings } from "../../lib/feelings";
import { modelFolder } from "../../lib/modelFolder";
import { isSpeaking, safeBackdrop, SCENERY, stageChoices, type Scenery, type StageChoice } from "../../lib/stage";
import { SoulFlame } from "../../pages/SoulFlame";
import { hush, useSpeaking } from "../voice";
import { moodNow } from "./Presence";
import { canExitStage, modelKey, ModelViewer } from "./ModelViewer";
import "./stage.css";

const choices = stageChoices(() => localStorage);
addEventListener("anima-lock", choices.clear);
export const useStage = (id: string) => useSyncExternalStore(choices.listen, () => choices.get(id));

/* A display layer only. There are no references to it in the conversation request. */
export function SceneryLayer({ view }: { view: StageChoice }) {
  return <div aria-hidden="true" className="scenery" data-scene={view.photo ? "local" : view.scene} data-paused={view.paused || undefined}>
    {view.photo ? <img src={view.photo} alt="" draggable={false}/> : view.scene !== "plain" && <>
      <div className="scene-sun"/>
      <svg viewBox="0 0 660 260" preserveAspectRatio="none" focusable="false">
        <path opacity=".25" d="M0 98 Q65 77 108 112 T235 107 Q292 72 371 94 L430 103 Q499 114 563 60 T660 50 V260 H0Z"/>
        <path opacity=".32" d="M0 40 Q57 54 102 113 T226 145 Q287 105 343 131 C405 158 436 136 498 114 S594 49 660 87 V260 H0Z"/>
        <path opacity=".5" d="M0 111 C80 122 110 159 218 172 S365 132 448 155 Q516 169 600 125 L660 95 V260 H0Z"/>
        <path opacity=".68" d="M0 180 Q105 140 207 191 C290 221 340 186 438 200 Q564 218 660 135 V260 H0Z"/>
      </svg>
      {view.scene === "rain" && <div className="scene-rain"/>}
    </>}
  </div>;
}

export function SceneControl({ id }: { id: string }) {
  const view = useStage(id);
  const [open, show] = useState(false);
  const [error, tell] = useState("");
  const [loading, wait] = useState<"photo" | "model" | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const active = useRef(0);
  useEffect(() => () => { ++active.current; }, [id]);
  function close() { ++active.current; wait(null); tell(""); show(false); }
  async function select(file: File) {
    if (!safeBackdrop(file)) return tell("请选择不超过 12 MB 的 PNG、JPG 或 WebP 图片。");
    const mine = ++active.current, valid = choices.pending(id);
    tell(""); wait("photo");
    try {
      const clean = await pictureForChat(file);
      if (mine === active.current && valid()) choices.update(id, { photo: URL.createObjectURL(clean) });
    } catch (e) {
      if (mine === active.current && valid()) tell((e as Error).message);
    } finally { if (mine === active.current) wait(null); }
  }
  async function selectModel(files: File[]) {
    const mine = ++active.current, valid = choices.pending(id);
    tell(""); wait("model");
    try {
      const model = await modelFolder(files);
      if (mine === active.current && valid()) choices.update(id, { model });
    } catch (e) {
      if (mine === active.current && valid()) tell((e as Error).message);
    } finally { if (mine === active.current) wait(null); }
  }
  return <Dialog open={open} onOpenChange={v => v ? show(true) : close()}>
    <button type="button" className="scene-open" title="形象与场景" aria-label="形象与场景" aria-haspopup="dialog" onClick={() => show(true)}>
      <Images/><span>场景</span>
    </button>
    <DialogContent className="scene-picker max-h-[90dvh] overflow-y-auto bg-card">
      <DialogTitle>形象与场景</DialogTitle>
      <DialogDescription>这里的变化只影响画面。每个伙伴的场景单独保存在此设备上。</DialogDescription>
      <div className="scene-picks" role="group" aria-label="选择场景">
        {(Object.keys(SCENERY) as Scenery[]).map(scene =>
          <button key={scene} type="button" disabled={!!loading} aria-pressed={scene === view.scene && !view.photo}
            onClick={() => { tell(""); choices.update(id, { scene }); }}>
            <SceneryLayer view={{ scene, paused: true }}/>
            <span>{SCENERY[scene]}{scene === view.scene && !view.photo && <Check/>}</span>
          </button>)}
      </div>
      <div className="scene-local">
        <input type="file" hidden ref={upload} accept="image/jpeg,image/png,image/webp" aria-label="本地背景文件"
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void select(file); }}/>
        <Button type="button" variant="outline" disabled={!!loading} onClick={() => upload.current?.click()}>
          <ImagePlus/>{loading === "photo" ? "正在读取…" : view.photo ? "更换本地背景" : "选择本地背景"}
        </Button>
        {view.photo && <Button type="button" variant="ghost" disabled={!!loading} onClick={() => choices.update(id, { photo: undefined })}><X/>移除背景</Button>}
      </div>
      <div className="scene-local">
        <input type="file" hidden multiple ref={folder} aria-label="Live2D 模型文件夹" {...{ webkitdirectory: "" }}
          onChange={e => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void selectModel(files);
          }}/>
        <Button type="button" variant="outline" disabled={!!loading} onClick={() => folder.current?.click()}>
          <FolderOpen/>{loading === "model" ? "正在检查…" : view.model ? "更换 Live2D 模型" : "选择 Live2D 模型"}
        </Button>
        {view.model && <Button type="button" variant="ghost" disabled={!!loading} onClick={() => {
          tell(""); choices.update(id, { model: undefined });
        }}><X/>移除模型</Button>}
      </div>
      <p>Live2D 需要本机运行库和一个含 .model3.json 的模型文件夹。自选背景和模型只在此窗口使用，不上传。刷新、关闭或锁定后清除。</p>
      {error && <p role="alert">{error}</p>}
      <Button type="button" disabled={!!loading} onClick={close}>完成</Button>
    </DialogContent>
  </Dialog>;
}

export function MotionControl({ id }: { id: string }) {
  const paused = useStage(id).paused;
  const label = paused ? "播放心境动效" : "暂停心境动效";
  return <button type="button" className="soul-still" onClick={() => choices.update(id, { paused: !paused })} aria-label={label} title={label}>
    {paused ? <Play/> : <Pause/>}
  </button>;
}

type FigureProps = { soul: SoulProfile; feelings?: Feelings; onExit?: () => void };
export function StageActor({ soul, feelings, onExit }: FigureProps) {
  const view = useStage(soul.id), speaking = useSpeaking(soul.id);
  const flame = feelings && flameOf(feelings);
  const talking = isSpeaking(speaking, soul.id);
  const colors = flame?.colors as CSSProperties;
  const fallback = soul.appearance?.portrait ? <Portrait id={soul.id} name={soul.name} version={soul.appearance.portrait}/>
    : flame ? <SoulFlame aura={flame.aura} gesture={flame.gesture} still={view.paused} kick={talking ? "speaking" : feelings?.mood}/>
    : <SoulAvatar id={soul.id} name={soul.name} size={96}/>;
  if (!view.model) return <div className="stage-actor" style={colors} data-speaking={talking || undefined}>{fallback}</div>;
  const tint = flame?.aura.moving ? feelings?.felt?.tint ?? (flame.aura.form === "open" ? "warm" : flame.aura.form) : undefined;
  return <ModelViewer key={modelKey(view.model)} model={view.model} playing={talking} paused={!!view.paused}
    tint={tint} onExit={onExit} colors={colors}>{fallback}</ModelViewer>;
}

export function StageFigure({ soul, feelings, onExit }: FigureProps) {
  const view = useStage(soul.id);
  return <aside className="stage-figure" aria-label={soul.name + "的形象"}>
    <SceneryLayer view={view}/>
    <StageActor soul={soul} feelings={feelings} onExit={onExit}/>
    <div className="stage-byline"><strong>{soul.name}</strong>{feelings && <span>{moodNow(feelings)}</span>}</div>
    <MotionControl id={soul.id}/>
  </aside>;
}

type ToolProps = {
  id: string; privateChat: boolean; immersive: boolean; disabled: boolean;
  toggle: () => void; evidence: () => void; refresh: () => void;
};
export function StageTools({ id, privateChat, immersive, disabled, toggle, evidence, refresh }: ToolProps) {
  const current = useSpeaking(id);
  const action = useRef<HTMLButtonElement>(null);
  const changed = useRef(false);
  useLayoutEffect(() => {
    if (changed.current) action.current?.focus({ preventScroll: true });
    changed.current = true;
  }, [immersive]);
  useEffect(() => {
    if (!immersive) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (!canExitStage()) return;
      event.preventDefault(); toggle();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [immersive, toggle]);
  const label = immersive ? "退出沉浸聊天" : "进入沉浸聊天";
  return <div className="stage-tools" data-active={immersive || undefined}>
    {privateChat && <button type="button" ref={action} className="stage-toggle" aria-label={label} title={label}
      aria-pressed={immersive} onClick={toggle}>
      {immersive ? <Minimize2/> : <Expand/>}<span>{immersive ? "退出沉浸" : "沉浸"}</span>
    </button>}
    {immersive && <SceneControl id={id}/>}
    {immersive && current && <button type="button" className="stage-hush" onClick={hush}><Square/>停止朗读</button>}
    {!immersive && <button type="button" className="receipt-open" aria-haspopup="dialog" aria-label="依据" onClick={evidence}><ReceiptText/><span>依据</span></button>}
    {privateChat && <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" title="更多" aria-label="更多"><Ellipsis/></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="stage-more">
        <DropdownMenuItem onSelect={() => setTimeout(evidence)}><ReceiptText/>依据和纠错</DropdownMenuItem>
        <DropdownMenuItem onSelect={refresh} disabled={disabled}><RefreshCw/>更新对话</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>;
}
