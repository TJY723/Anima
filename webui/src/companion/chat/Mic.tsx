import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, Mic, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "../../api";
import { clock, silent, toWav, type Ear } from "../../lib/speech";
import { among } from "../../lib/talk";
import { hush } from "../voice";

const RATE = 16000;
/* Browsers only lend the microphone to this computer itself or to an encrypted page. */
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && "MediaRecorder" in window &&
  "AudioContext" in window && "OfflineAudioContext" in window;

export const openMic = () => navigator.mediaDevices.getUserMedia({
  audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
});
export function micProblem(error: unknown) {
  switch ((error as Error).name) {
    case "NotAllowedError": case "SecurityError": return "浏览器没有允许使用麦克风，可以在地址栏旁边的权限里打开";
    case "NotFoundError": return "没有找到麦克风";
    case "NotReadableError": return "麦克风可能正在被其他应用占用，请检查后再试";
    default: return "麦克风没有打开，请检查录音设备和浏览器权限";
  }
}

export function onMicExit(stop: () => void, signal: AbortSignal) {
  for (const event of ["pagehide", "hashchange", "anima-lock"]) window.addEventListener(event, stop, { signal });
  document.addEventListener("freeze", stop, { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); }, { signal });
}

export async function transcribe(ear: Ear, samples: Float32Array, signal: AbortSignal, rate = RATE) {
  if (rate !== RATE) {
    const sound = new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate: rate });
    sound.getChannelData(0).set(samples);
    samples = await resample(sound);
  }
  if (signal.aborted || silent(samples)) return "";
  const { text } = await api.sendBytes<{ text: string }>("/speech/hear?target=" + encodeURIComponent(ear.key),
    new Blob([toWav(samples, RATE)], { type: "audio/wav" }), signal);
  return text.trim();
}

async function resample(sound: AudioBuffer) {
  const flat = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * RATE)), RATE);
  const source = flat.createBufferSource();
  source.buffer = sound; source.connect(flat.destination); source.start();
  return (await flat.startRendering()).getChannelData(0);
}

async function flatten(recording: Blob): Promise<Float32Array> {
  const room = new AudioContext();
  try {
    return await resample(await room.decodeAudioData(await recording.arrayBuffer()));
  } finally { void room.close(); }
}

/* Say it instead of typing it. The words land in the field first, so nothing is sent unread. */
/* Nothing listens yet. The button still shows that talking is possible, and where to switch it on. */
export function MicHint() {
  return <Button type="button" size="icon" variant="ghost" className="mic-off" aria-label="用说的，要先选听写模型" title="用说的，要先选听写模型"
    onClick={() => toast("想用说的，先选一个听写模型", { description: "在「AI 模型」的「让 TA 出声、听你说话」里。",
      action: { label: "去设置", onClick: () => { location.hash = "/settings"; } } })}><Mic/></Button>;
}

export function MicButton({ start, disabled }: { start: () => void; disabled: boolean }) {
  return <Button type="button" size="icon" variant="ghost" aria-label="用说的" title="用说的" disabled={disabled} onClick={start}><Mic/></Button>;
}

export function Recording({ ear, heard, close }: { ear: Ear; heard: (words: string) => void; close: (problem?: string) => void }) {
  const [phase, setPhase] = useState<"asking" | "open" | "reading">("asking");
  const [seconds, setSeconds] = useState(0);
  const bars = useRef<HTMLSpanElement>(null);
  const finish = useRef<(keep: boolean) => void>(() => undefined);
  const say = useRef({ heard, close });
  say.current = { heard, close };
  useEffect(() => {
    let gone = false, tick = 0, stream: MediaStream | undefined, room: AudioContext | undefined, frame = 0;
    const session = new AbortController(), { signal } = session;
    const quiet = () => { clearInterval(tick); cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); void room?.close(); room = undefined; };
    const dispose = () => { gone = true; session.abort(); quiet(); };
    const end = (problem?: string) => { if (!gone) { dispose(); say.current.close(problem); } };
    hush();
    finish.current = () => end();
    onMicExit(() => end(), signal);
    if (document.hidden) { end(); return; }
    void (async () => {
      stream = await openMic();
      if (gone) return quiet();
      stream.getAudioTracks().forEach(track => track.addEventListener("ended", () => end("麦克风已断开"), { signal }));
      const recorder = new MediaRecorder(stream), chunks: Blob[] = [], began = Date.now();
      recorder.onerror = () => end("录音中断，请检查麦克风后再试");
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        quiet();
        if (gone) return;
        setPhase("reading");
        try {
          const samples = await flatten(new Blob(chunks, { type: recorder.mimeType }));
          if (gone) return;
          if (silent(samples)) return end("没有听到声音，请靠近一点再说一次");
          const text = await transcribe(ear, samples, signal);
          if (gone) return;
          if (text) say.current.heard(text);
          end(text ? undefined : "没有听清，请再说一次");
        } catch (e) { end((e as Error).message || "这段录音没能处理，请再说一次"); }
      };
      finish.current = keep => { if (!keep) end(); else if (recorder.state !== "inactive") recorder.stop(); };
      room = new AudioContext();
      const meter = room.createAnalyser(); meter.fftSize = 256;
      room.createMediaStreamSource(stream).connect(meter);
      const wave = new Uint8Array(meter.fftSize);
      const draw = () => {
        meter.getByteTimeDomainData(wave);
        const loud = Math.min(1, Math.max(...wave.map(v => Math.abs(v - 128))) / 60);
        bars.current?.style.setProperty("--loud", loud.toFixed(2));
        frame = requestAnimationFrame(draw);
      };
      draw();
      recorder.start();
      setPhase("open");
      tick = window.setInterval(() => {
        const passed = (Date.now() - began) / 1000;
        setSeconds(passed);
        if (passed >= ear.seconds - 1) finish.current(true);
      }, 250);
    })().catch(e => end(micProblem(e)));
    return dispose;
  }, [ear.key, ear.seconds]);
  // The button for "done" gets the focus, so Enter keeps the recording and Escape throws it away.
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (phase === "open") done.current?.focus(); }, [phase]);
  return <div className="recording" role="group" aria-label="录音" onKeyDown={e => { if (e.key === "Escape") finish.current(false); }}>
    <span className="recording-bars" ref={bars} data-on={phase === "open" || undefined} aria-hidden="true">{[.5, .8, 1, .7, .45].map((n, i) => <i key={i} style={{ ["--part" as string]: n }}/>)}</span>
    <p role="status">{phase === "asking" ? "正在打开麦克风…" : phase === "reading" ? "正在听写…" : <>在听 <b>{clock(seconds)}</b></>}
      <small>录音发给{among(ear.name)}听写，不保存。最长 {ear.seconds} 秒。</small></p>
    <Button type="button" size="icon" variant="ghost" aria-label="取消录音" title="取消录音" onClick={() => finish.current(false)}><X/></Button>
    <Button ref={done} type="button" size="icon" aria-label="说完了" title="说完了" disabled={phase !== "open"} onClick={() => finish.current(true)}>{phase === "reading" ? <LoaderCircle className="animate-spin"/> : <Check/>}</Button>
  </div>;
}
