import { useLayoutEffect, useRef, useState } from "react";
import { AudioLines, LoaderCircle, Phone, PhoneOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { SoulProfile } from "../../api";
import { CallInput, FRAME_MS, IDLE_MS, type CallPhase } from "../../lib/call";
import { joined, pickVoice, type Ear } from "../../lib/speech";
import { isPlaying, type useSpeech } from "../voice";
import { micProblem, onMicExit, openMic, transcribe } from "./Mic";
import processor from "./microphone.ts?worker&url";
import "./call.css";

type Props = {
  soul: SoulProfile;
  speech: ReturnType<typeof useSpeech>;
  enabled: boolean;
  saving: boolean;
  model: string;
  busy: boolean;
  recording: boolean;
  active: boolean;
  setActive: (active: boolean) => void;
  interrupt: () => void;
  send: (text: string) => void;
  report: (message: string) => void;
};

type Phase = CallPhase | "asking";
type Session = { target: string; end: (message?: string) => void };
const INPUT_GAP_MS = 4000;

function available() {
  return !!navigator.mediaDevices?.getUserMedia && "AudioContext" in window && "AudioWorkletNode" in window &&
    "OfflineAudioContext" in window && "AudioBuffer" in window;
}

function playback(speech: Props["speech"]) {
  const page = speech.page;
  if (!speech.can || !page) return "还没有可用的朗读声音，回复会显示为文字。";
  if (page.engine === "cloud") return "回复会发给" + (page.cloud?.name || "已配置的朗读服务") + "自动朗读。";
  return pickVoice(speech.voices, page.device)?.localService
    ? "回复会用这台设备上的声音自动朗读。" : "回复会通过设备选定的在线声音自动朗读。";
}

/* The audio clock continues while a previous phrase is being transcribed.
   A single abort releases hardware, event listeners and any upload in progress. */
function capture(ear: Ear, soul: string, input: {
  phase: (value: Phase) => void;
  interrupt: () => void;
  send: (text: string) => void;
  issue: (message: string) => void;
  fail: (message?: string) => void;
}, signal: AbortSignal) {
  const audio = new AudioContext({ latencyHint: "interactive" });
  let stream: MediaStream | undefined, node: AudioWorkletNode | undefined;
  let last = Date.now(), timer = 0, watchdog = 0;
  const words = new CallInput({ ...input, seconds: ear.seconds,
    hear: samples => transcribe(ear, samples, signal, audio.sampleRate) });
  const release = () => stream?.getTracks().forEach(track => track.stop());
  const expired = () => {
    if (Date.now() - last < IDLE_MS) return false;
    input.fail("已有 3 分钟没有说话，麦克风已关闭。");
    return true;
  };
  const idle = () => {
    if (!signal.aborted && !expired()) timer = window.setTimeout(idle, IDLE_MS - (Date.now() - last));
  };
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    clearTimeout(watchdog);
    words.stop();
    release();
    node?.port.close();
    node?.disconnect();
    void audio.close();
  }, { once: true });
  onMicExit(() => input.fail(), signal);
  window.addEventListener("offline", () => input.fail("网络已断开，麦克风已关闭。可以继续打字。"), { signal });
  idle();

  // Request playback permission from the click, before awaiting microphone access.
  void audio.resume().catch(() => { if (!signal.aborted) input.fail("无法启动音频，请检查浏览器的声音权限。"); });
  void (async () => {
    try { stream = await openMic(); }
    catch (err) { if (!signal.aborted) input.fail(micProblem(err)); return; }
    if (signal.aborted) return release();
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== "live") return input.fail("麦克风已断开，可以继续打字。");
    track.addEventListener("ended", () => input.fail("麦克风已断开，可以继续打字。"), { signal });
    // A live track alone does not mean the input graph can hear a first word.
    // Silence still supplies full PCM frames. A stalled device does not.
    let first = true, received = performance.now();
    const watchInput = () => {
      if (signal.aborted) return;
      const left = INPUT_GAP_MS - (performance.now() - received);
      if (left <= 0) return input.fail("没有收到麦克风数据，已关麦。请检查录音设备，也可以继续打字。");
      watchdog = window.setTimeout(watchInput, left);
    };
    watchInput();
    await audio.audioWorklet.addModule(processor);
    if (signal.aborted) return;
    if (audio.state !== "running") return input.fail("浏览器暂停了音频，已关麦。请检查声音权限。");
    audio.addEventListener("statechange", () => {
      if (audio.state !== "running") input.fail("音频已暂停，麦克风已关闭。");
    }, { signal });
    node = new AudioWorkletNode(audio, "anima-microphone", {
      channelCount: 1, channelCountMode: "explicit", processorOptions: { frameMs: FRAME_MS },
    });
    node.onprocessorerror = () => { if (!signal.aborted) input.fail("分段录音中断，已关麦。可以改用按次录音或打字。"); };
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (signal.aborted || expired() || track.muted || !track.enabled || !data.length) return;
      received = performance.now();
      if (first) { first = false; input.phase("listening"); }
      if (words.frame(data, isPlaying(soul))) last = Date.now();
    };
    audio.createMediaStreamSource(stream).connect(node);
    node.connect(audio.destination);
  })().catch(() => {
    if (!signal.aborted) input.fail("这个浏览器没有启动分段录音，已关麦。可以改用按次录音或打字。");
  });
}

export function Call(props: Props) {
  const { soul, speech, enabled, saving, model, busy, recording, active } = props;
  const ear = speech.page?.ear;
  const [confirm, show] = useState(false);
  const [check, setCheck] = useState<"loading" | "failed" | "ready">("ready");
  const request = useRef(0);
  const [phase, setPhase] = useState<Phase>("asking");
  const [pending, queue] = useState("");
  const session = useRef<Session | null>(null);
  const current = useRef(props);
  const target = JSON.stringify([soul.id, enabled, saving, model, ear?.key, speech.page?.revision, speech.can]);
  useLayoutEffect(() => {
    current.current = props;
    const call = session.current;
    if (!call) return;
    if (!active || recording || call.target !== target) return call.end("对话或声音设置有变，已关麦。请核对后重新开始通话。");
    if (pending.length > 8000) return call.end("听写结果过长，已关麦。这段话没有发送，请分几次说。");
    // A manually typed message may still be awaiting a reply. Keep its turn
    // intact and deliver the spoken continuation once the chat is ready.
    if (pending && !busy && phase === "listening" && !document.hidden) {
      queue("");
      props.send(pending);
    }
  });
  useLayoutEffect(() => () => { ++request.current; session.current?.end(); }, []);

  // Another tab may have changed the service since the chat was opened.
  // Confirm the latest destination before every permission request.
  const preview = (open: boolean) => {
    const mine = ++request.current;
    show(open);
    if (!open || !enabled || !available()) return;
    setCheck("loading");
    void speech.load().then(
      () => { if (mine === request.current) setCheck("ready"); },
      () => { if (mine === request.current) setCheck("failed"); },
    );
  };

  const start = () => {
    if (check !== "ready" || !ear || !enabled || busy || recording || session.current || document.hidden || !available()) return;
    show(false);
    const controller = new AbortController(), { signal } = controller;
    const end = (message?: string) => {
      if (signal.aborted) return;
      session.current = null;
      controller.abort();
      queue("");
      props.interrupt();
      props.setActive(false);
      if (message) props.report(message);
    };
    session.current = { target, end };
    props.report("");
    props.setActive(true);
    setPhase("asking");
    try {
      capture(ear, soul.id, {
        phase: setPhase,
        interrupt: () => current.current.interrupt(),
        issue: message => current.current.report(message),
        fail: end,
        send: text => {
          if (signal.aborted || document.hidden) return;
          queue(previous => joined(previous, text));
        },
      }, signal);
    } catch (err) { end(micProblem(err)); }
  };

  if (active) {
    const status = phase === "asking" ? "正在打开麦克风" : phase === "speaking" ? "在听你说" : phase === "transcribing" ? "听写中，仍在听" :
      pending ? "语音等待发送" : speech.speaking?.phase === "playing" ? "朗读中，开口可打断" : busy ? "回复中，仍在听" : "麦克风已开";
    return <div className="call-tools" data-live data-phase={phase}>
      <span role="status">{phase === "asking" ? <LoaderCircle className="animate-spin"/> : <AudioLines/>}{status}</span>
      <button type="button" className="call-end" onClick={() => session.current?.end()}><PhoneOff/>挂断</button>
    </div>;
  }

  const reason = !enabled ? "请回到普通私聊，选择对话模型并开启模型回复。" :
    !available() ? "当前浏览器不支持分段录音。请在本机或 HTTPS 页面使用新版浏览器，也可以继续打字。" :
    check === "loading" ? "正在核对听写和朗读服务…" :
    check === "failed" ? "无法核对声音设置，麦克风尚未打开。可以稍后重试或继续打字。" :
    !ear ? "先在「AI 模型」的「让 TA 出声、听你说话」里选一个听写模型。" : "";
  return <div className="call-tools">
    <Dialog open={confirm} onOpenChange={preview}>
      <DialogTrigger asChild><button type="button" className="call-start" disabled={recording || busy} title="语音通话" aria-label="语音通话">
        <Phone/><span>通话</span>
      </button></DialogTrigger>
      <DialogContent className="call-confirm">
        <DialogHeader>
          <DialogTitle>和{soul.name}语音通话</DialogTitle>
          <DialogDescription>{reason || "点「开始通话」才会打开麦克风。建议戴耳机，减少外放回声。"}</DialogDescription>
        </DialogHeader>
        {!reason && ear && <div className="call-terms">
          <p>录音会分段发给<b>{ear.name}（{ear.model}）</b>听写。停顿约 0.8 秒后，文字会<b>自动发送</b>给{model}。未发送的草稿和图片会留在原处。</p>
          <p>{saving ? "这段对话会保存。" : "这段对话不保存。"}Anima 不保存录音。{playback(speech)}所用服务可能收费。</p>
          <p>开口可以打断回复。挂断、离开聊天、锁屏、切到后台或 3 分钟没有说话，都会关闭麦克风。</p>
        </div>}
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">取消</Button></DialogClose>
          {!reason ? <Button type="button" disabled={recording || busy} onClick={start}><Phone/>开始通话</Button> :
            check === "failed" ? <Button type="button" onClick={() => preview(true)}>重试</Button> :
            check === "ready" && (!ear || !model) && <Button type="button" onClick={() => { show(false); location.hash = "/settings"; }}>去设置模型</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
