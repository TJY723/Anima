import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Camera, ChevronLeft, ChevronRight, Minus, Paintbrush, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError, type SoulProfile } from "../api";
import { ErrorNote, Loading } from "../bits";
import { boundView, original, photoSource, resolveAlbum, swiped, watchAlbum, zoomView,
  type Album, type Photo, type Point } from "../lib/photoWall";
import { local, zone, type SoulDate } from "../lib/time";
import { MonthDates } from "./Days";
import "./photoWall.css";

type ImageProps = { soul: SoulProfile; photo: Photo; expired: (id: string) => void };
const monthName = (s: string) => s.slice(0, 4) + " 年 " + Number(s.slice(5)) + " 月";
const photoDate = (p: Photo) => local(p.occurred_at).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });

/* Never use the chat tray's cache. A full-size view gets a new authorization check. */
function usePhoto({ soul, photo, expired }: ImageProps, visible = true) {
  const [attempt, retry] = useState(0);
  const [url, show] = useState("");
  const [error, fail] = useState("");
  useLayoutEffect(() => {
    if (!visible) return;
    let live = true, object = "";
    fail("");
    show("");
    api.picture("/souls/" + soul.id + "/pictures/" + photo.id + "?album=true").then(blob => {
      if (!live || document.hidden) return;
      if (!/^image\/(png|jpeg|webp)$/.test(blob.type)) throw new Error("图片格式不支持");
      object = URL.createObjectURL(blob);
      show(object);
    }).catch(reason => {
      if (!live || document.hidden) return;
      if (reason instanceof ApiError && reason.status === 404) expired(photo.id);
      else fail("图片暂时打不开");
    });
    return () => { live = false; if (object) URL.revokeObjectURL(object); };
  }, [visible, soul.id, photo.id, expired, attempt]);
  return { url, error, retry: () => retry(n => n + 1), broken: () => fail("图片暂时打不开") };
}

function Tile(props: ImageProps & { open: (button: HTMLButtonElement) => void }) {
  const tile = useRef<HTMLLIElement>(null);
  const [visible, reveal] = useState(false);
  useEffect(() => {
    if (!tile.current || typeof IntersectionObserver === "undefined") { reveal(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { reveal(true); observer.disconnect(); }
    }, { rootMargin: "160px" });
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, []);
  const { url, error, retry, broken } = usePhoto(props, visible);
  const source = photoSource(props.photo, props.soul.name);
  return <li ref={tile}>
    <button type="button" className="photo-tile" aria-label={(error ? "重试图片" : "查看") + "，" + source + "，" + (props.photo.alt || photoDate(props.photo))}
      onClick={e => error ? retry() : props.open(e.currentTarget)}>
      <span className="photo-thumb">{error ? <span><RefreshCw/>重试图片</span>
        : url && <img src={url} alt={props.photo.alt || source} onError={broken} draggable={false}/>}</span>
      <span className="photo-credit">{props.photo.made_by === "owner" ? <Camera/> : <Paintbrush/>}
        <span>{source}</span><time dateTime={props.photo.occurred_at}>{photoDate(props.photo)}</time>
      </span>
    </button>
  </li>;
}

type ViewerProps = ImageProps & { index: number; length: number; step: (amount: number) => void;
  close: () => void; focus: () => void };

function Viewer(props: ViewerProps) {
  const { photo, soul, index, length, step } = props;
  const { url, error, retry, broken } = usePhoto(props);
  const [view, setView] = useState(original);
  const image = useRef<HTMLImageElement>(null);
  const points = useRef(new Map<number, Point>());
  const start = useRef<Point | null>(null);
  const source = photoSource(photo, soul.name);
  const size = () => ({ width: image.current?.offsetWidth ?? 0, height: image.current?.offsetHeight ?? 0,
    frameWidth: image.current?.parentElement?.clientWidth, frameHeight: image.current?.parentElement?.clientHeight });
  useEffect(() => {
    const fit = () => setView(v => boundView(v, size()));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useLayoutEffect(() => {
    setView(original);
    points.current.clear();
    start.current = null;
  }, [photo.id]);
  const zoom = (scale: number, point?: Point) => setView(v => zoomView(v, scale, size(), point));
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (error || e.button !== 0 || points.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = { x: e.clientX, y: e.clientY };
    points.current.set(e.pointerId, point);
    start.current = points.current.size === 1 ? point : null;
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const last = points.current.get(e.pointerId);
    if (!last || !url) return;
    const next = { x: e.clientX, y: e.clientY };
    points.current.set(e.pointerId, next);
    const fixed = [...points.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    if (!fixed) {
      setView(v => boundView({ ...v, x: v.x + next.x - last.x, y: v.y + next.y - last.y }, size()));
      return;
    }
    const span = (p: Point) => Math.hypot(p.x - fixed.x, p.y - fixed.y);
    const ratio = span(next) / Math.max(1, span(last));
    const rect = e.currentTarget.getBoundingClientRect();
    const at = { x: (last.x + fixed.x - rect.width) / 2 - rect.left, y: (last.y + fixed.y - rect.height) / 2 - rect.top };
    setView(v => {
      const z = zoomView(v, v.scale * ratio, size(), at);
      return boundView({ ...z, x: z.x + (next.x - last.x) / 2, y: z.y + (next.y - last.y) / 2 }, size());
    });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!points.current.delete(e.pointerId)) return;
    const origin = start.current;
    start.current = null;
    if (e.type !== "pointerup" || !origin) return;
    const amount = swiped(view.scale, e.clientX - origin.x, e.clientY - origin.y);
    if (amount) step(amount);
  };
  return <Dialog open onOpenChange={value => { if (!value) props.close(); }}>
    <DialogContent className="photo-viewer" showCloseButton={false}
      onCloseAutoFocus={e => { e.preventDefault(); props.focus(); }}
      onKeyDown={e => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        switch (e.key) {
          case "ArrowLeft": step(-1); break;
          case "ArrowRight": step(1); break;
          case "+": case "=": zoom(view.scale + .5); break;
          case "-": zoom(view.scale - .5); break;
          case "0": setView(original); break;
          default: return;
        }
        e.preventDefault();
      }}>
      <header>
        <DialogTitle>{source}</DialogTitle>
        <span aria-live="polite">{photoDate(photo)} · {index + 1} / {length}</span>
        <button type="button" aria-label="关闭大图" onClick={props.close}><X/></button>
      </header>
      <div className="photo-canvas" data-zoomed={view.scale > 1 || undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
        onDoubleClick={() => zoom(view.scale === 1 ? 2 : 1)}>
        {error ? <Button variant="outline" onClick={retry}>重试图片</Button>
          : !url ? <Loading/> : <img ref={image} src={url} draggable={false} alt={photo.alt || source} onError={broken}
            style={{ transform: "translate(" + view.x + "px, " + view.y + "px) scale(" + view.scale + ")" }}/>}
      </div>
      <DialogDescription>{photo.alt || source}</DialogDescription>
      <nav aria-label="浏览大图">
        <button type="button" disabled={index === 0} aria-label="上一张" onClick={() => step(-1)}><ChevronLeft/></button>
        <button type="button" disabled={view.scale === 1 || !url} aria-label="缩小" onClick={() => zoom(view.scale - .5)}><Minus/></button>
        <button type="button" className="photo-scale" aria-label="还原大小" onClick={() => setView(original)}>{Math.round(view.scale * 100)}%</button>
        <button type="button" disabled={view.scale === 4 || !url} aria-label="放大" onClick={() => zoom(view.scale + .5)}><Plus/></button>
        <button type="button" disabled={index === length - 1} aria-label="下一张" onClick={() => step(1)}><ChevronRight/></button>
      </nav>
    </DialogContent>
  </Dialog>;
}

type WallProps = { soul: SoulProfile; initialMonth?: string; onMonth?: (month: string) => void; dates?: SoulDate[] };

export function PhotoWall(props: WallProps) {
  return <AlbumPage key={props.soul.id} {...props}/>;
}

function AlbumPage({ soul, initialMonth = "", onMonth, dates }: WallProps) {
  const [target, change] = useState({ month: initialMonth, cursors: [0] });
  const [result, setResult] = useState<{ target: typeof target; page?: Album; error?: string }>();
  const [attempt, retry] = useState(0);
  const [current, view] = useState<string>();
  const [notice, tell] = useState("");
  const origin = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const page = result?.target === target ? result.page : undefined;
  const error = result?.target === target ? result.error : "";
  const month = page?.month || target.month;
  const before = target.cursors.at(-1)!;
  const index = page?.items.findIndex(item => item.id === current) ?? -1;
  const expired = useCallback((id: string) => {
    view(open => open === id ? undefined : open);
    tell("这张图已经不在相册里了。");
    setResult(r => r?.page ? { ...r, page: { ...r.page, items: r.page.items.filter(p => p.id !== id) } } : r);
  }, []);

  useLayoutEffect(() => {
    let active = true, turn = 0, timer = 0;
    const clear = () => { window.clearTimeout(timer); ++turn; view(undefined); setResult(undefined); };
    const load = async () => {
      if (!active || document.hidden) return;
      window.clearTimeout(timer);
      const mine = ++turn;
      try {
        const data = await api.get<Album>("/souls/" + soul.id + "/pictures/album",
          { month: target.month, before, tz: zone(), limit: 24 });
        if (!active || document.hidden || mine !== turn) return;
        const next = resolveAlbum(data, target.month, before);
        if (next.month) onMonth?.(next.month);
        view(old => next.items.some(p => p.id === old) ? old : undefined);
        setResult({ target, page: next });
        timer = window.setTimeout(load, 15_000);
      } catch (reason) {
        if (!active || mine !== turn) return;
        view(undefined);
        setResult({ target, error: reason instanceof Error ? reason.message : "暂时读不到照片" });
      }
    };
    const invalidate = () => { clear(); void load(); };
    const lock = () => { active = false; clear(); };
    const visible = () => document.hidden ? clear() : void load();
    const stop = watchAlbum(invalidate);
    window.addEventListener("anima-lock", lock);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
      stop();
      window.removeEventListener("anima-lock", lock);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [soul.id, target, before, attempt, onMonth]);

  const select = (month: string, cursors = [0]) => {
    tell("");
    view(undefined);
    change({ month, cursors });
    start.current?.focus({ preventScroll: true });
    start.current?.scrollIntoView({ block: "nearest" });
  };
  const choices = page?.months ?? [];
  const older = choices.find(m => m < month);
  const newer = choices.filter(m => m > month).at(-1);
  const previous = () => select(month, target.cursors.slice(0, -1));
  return <section className="photo-wall" aria-label="照片墙">
    <div className="photo-month" ref={start} tabIndex={-1}>
      {month && <><button type="button" aria-label="较早的月份" disabled={!older} onClick={() => older && select(older)}><ChevronLeft/></button>
        <select aria-label="照片月份" value={month} onChange={e => select(e.target.value)} disabled={!page}>
          {!choices.includes(month) && <option value={month}>{monthName(month)}</option>}
          {choices.map(m => <option value={m} key={m}>{monthName(m)}</option>)}
        </select>
        <button type="button" aria-label="较近的月份" disabled={!newer} onClick={() => newer && select(newer)}><ChevronRight/></button></>}
      <button type="button" aria-label="刷新照片墙" disabled={!page && !error} onClick={() => select(month, target.cursors)}><RefreshCw/></button>
    </div>
    <p className="photo-scope">只展示你和{soul.name}在网页私聊里保存的照片与画作。</p>
    <MonthDates month={month} dates={dates}/>
    {notice && <p role="status" className="photo-scope">{notice}</p>}
    {error ? <div className="photo-failed"><ErrorNote error={error}/>
      <Button type="button" variant="outline" onClick={() => retry(n => n + 1)}>重新读取照片</Button>
      {before > 0 && <Button type="button" variant="ghost" onClick={previous}>返回上一页</Button>}</div> : !page ? <Loading/> : <>
      {page.items.length ? <ul className="photo-grid">{page.items.map(photo =>
        <Tile key={photo.id} photo={photo} soul={soul} expired={expired} open={el => { origin.current = el; view(photo.id); }}/>
      )}</ul> : <p className="empty-line">{before ? "这一页的照片已经移除了。" : choices.length
        ? "这个月没有保存的照片，可以换个月份看看。" : "这里还没有照片。保存私聊里的图片后，可以在这里按月回看。"}</p>}
      {(page.next || before > 0) && <nav className="photo-pages" aria-label="照片翻页">
        <Button type="button" variant="outline" disabled={!before} onClick={previous}>上一页</Button>
        <span>第 {target.cursors.length} 页</span>
        <Button type="button" variant="outline" disabled={!page.next}
          onClick={() => select(month, [...target.cursors, page.next!])}>下一页</Button>
      </nav>}
      {index >= 0 && <Viewer photo={page.items[index]} soul={soul} expired={expired} index={index} length={page.items.length}
        close={() => view(undefined)} focus={() => (origin.current?.isConnected ? origin.current : start.current)?.focus({ preventScroll: true })}
        step={n => { if (page.items[index + n]) view(page.items[index + n].id); }}/>}
    </>}
  </section>;
}
