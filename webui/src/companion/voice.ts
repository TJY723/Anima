import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, ApiError, type SoulProfile } from "../api";
import { pickVoice, spokenParts, type SpeechPage, type SpeechSettings } from "../lib/speech";

/* One mouth for the whole window: whoever starts speaking ends what was being said. */
type Now = { soul?: string; key: string; phase: "loading" | "playing" } | null;
let now: Now = null, run = 0, release: (() => void) | undefined, halt: AbortController | undefined;
const listeners = new Set<() => void>();
const set = (next: Now) => { now = next; listeners.forEach(tell => tell()); };
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const player = new Audio();
const device = "speechSynthesis" in window ? window.speechSynthesis : undefined;

// Hearing the same words again in this window costs nothing. Sound is never written to the disk.
const heard = new Map<string, Blob>();
const pages = new Map<string, SpeechPage>();
let unlocked = 0;
addEventListener("anima-lock", () => { ++unlocked; hush(); heard.clear(); pages.clear(); });

export function hush() {
  ++run;
  halt?.abort(); halt = undefined; device?.cancel(); player.pause();
  player.onended = player.onerror = null;
  player.removeAttribute("src");
  release?.(); release = undefined;
  if (now) set(null);
}

export type Line = { key: string; text: string; event?: string };
type Trial = SpeechSettings & { target: string };

/* Resolves with a sentence for the owner when something went wrong. */
export async function sayAloud(soul: string, page: SpeechPage, line: Line, trial?: Trial): Promise<string | undefined> {
  hush();
  const mine = run, how: SpeechSettings = trial ?? page, parts = spokenParts(line.text);
  if (!parts.length) return "这句话里没有可以读出来的字";
  set({ soul, key: line.key, phase: "loading" });
  try {
    if (how.engine === "device") {
      const voice = device && pickVoice(device.getVoices(), how.device);
      if (!device || !voice) return "这台电脑上没有找到中文声音，可以在「说话」里换一个";
      for (const part of parts) {
        await new Promise<void>((done, fail) => {
          release = done;
          const words = new SpeechSynthesisUtterance(part);
          words.voice = voice; words.lang = voice.lang; words.rate = how.speed;
          words.onstart = () => { if (mine === run) set({ soul, key: line.key, phase: "playing" }); };
          words.onend = () => done();
          words.onerror = e => e.error === "canceled" || e.error === "interrupted" ? done() : fail(new Error(e.error === "not-allowed" ? BLOCKED : "没能读出来，请换一个声音试试"));
          device.speak(words);
        });
        if (mine !== run) return;
      }
      return;
    }
    const stop = halt = new AbortController();
    const fetchPart = async (part: string) => {
      const id = JSON.stringify([soul, how.voice, how.speed, how.moods, page.cloud?.key, part]);
      const sound = heard.get(id) ?? await api.sound("/souls/" + soul + "/speech/say", { text: part, event_id: line.event ?? "", ...(trial && { trial }) }, stop.signal);
      if (mine !== run) return sound;
      heard.delete(id); heard.set(id, sound);
      if (heard.size > 60) heard.delete(heard.keys().next().value!);
      return sound;
    };
    let next: Promise<Blob> | undefined = fetchPart(parts[0]);
    for (let i = 0; next; i++) {
      const sound: Blob = await next;
      if (mine !== run) return;
      next = i + 1 < parts.length ? fetchPart(parts[i + 1]) : undefined;
      next?.catch(() => { /* Reported when its turn comes. */ });
      const url = URL.createObjectURL(sound);
      try {
        await new Promise<void>((done, fail) => {
          release = done;
          player.onended = () => done();
          player.onerror = () => { if (mine === run) fail(new Error("这段声音放不出来，请换一个声音试试")); };
          player.src = url;
          player.play().then(() => { if (mine === run) set({ soul, key: line.key, phase: "playing" }); },
            e => { if (mine === run) fail(new Error((e as Error).name === "NotAllowedError" ? BLOCKED : "这段声音放不出来，请换一个声音试试")); });
        });
      } finally { URL.revokeObjectURL(url); }
      if (mine !== run) return;
    }
  } catch (e) {
    if (mine !== run) return;
    if (e instanceof ApiError && e.status === 409) pages.delete(soul);
    return (e as Error).message;
  } finally {
    if (mine === run) hush();
  }
}
/* One recording that is already finished, through the same mouth. */
export async function playSound(key: string, fetchIt: (signal: AbortSignal) => Promise<Blob>): Promise<string | undefined> {
  hush();
  const mine = run, stop = halt = new AbortController();
  set({ key, phase: "loading" });
  let url = "";
  try {
    const sound = await fetchIt(stop.signal);
    if (mine !== run) return;
    url = URL.createObjectURL(sound);
    await new Promise<void>((done, fail) => {
      release = done;
      player.onended = () => done();
      player.onerror = () => { if (mine === run) fail(new Error("这段声音放不出来，请换一个声音试试")); };
      player.src = url;
      player.play().then(() => { if (mine === run) set({ key, phase: "playing" }); }, e => { if (mine === run) fail(new Error((e as Error).name === "NotAllowedError" ? BLOCKED : "这段声音放不出来，请换一个声音试试")); });
    });
  } catch (e) {
    if (mine === run) return (e as Error).message;
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (mine === run) hush();
  }
}
export const useSpeaking = (soul?: string) => useSyncExternalStore(listen, () => !soul || now?.soul === soul ? now : null);
export const isPlaying = (soul: string) => now?.soul === soul && now.phase === "playing";
const BLOCKED = "浏览器拦住了声音，点一下「听」就能放";

/* The computer's voices arrive a moment after the page does. */
export function useDeviceVoices() {
  const [voices, setVoices] = useState(() => device?.getVoices() ?? []);
  useEffect(() => {
    const read = () => setVoices(device?.getVoices() ?? []);
    read();
    device?.addEventListener?.("voiceschanged", read);
    return () => device?.removeEventListener?.("voiceschanged", read);
  }, []);
  return voices;
}

export function useSpeech(soul: SoulProfile) {
  const [page, setPage] = useState(() => pages.get(soul.id));
  const speaking = useSpeaking(soul.id);
  const voices = useDeviceVoices();
  const session = unlocked;
  const keep = useCallback((next: SpeechPage) => {
    if (unlocked !== session) return;
    pages.set(soul.id, next); setPage(next);
  }, [soul.id, session]);
  const load = useCallback(async () => { keep(await api.get<SpeechPage>("/souls/" + soul.id + "/speech")); }, [soul.id, keep]);
  useEffect(() => { load().catch(() => { /* Reading along still works without a voice. */ }); }, [load]);
  const can = !!page?.ready && (page.engine === "cloud" || page.engine === "device" && !!pickVoice(voices, page.device));
  const say = useCallback((line: Line) => page && session === unlocked ? sayAloud(soul.id, page, line) : Promise.resolve(undefined), [soul.id, page, session]);
  return { page, keep, load, can, say, speaking, voices };
}
