import { joined } from "./speech.ts";

export const FRAME_MS = 20;
export const IDLE_MS = 3 * 60_000;
const PAUSE = 800 / FRAME_MS, LEAD = 200 / FRAME_MS, TAIL = 120 / FRAME_MS;
const AFTER_PLAYBACK = 360 / FRAME_MS;

export type CallPhase = "speaking" | "listening" | "transcribing";
type Input = {
  seconds: number;
  hear: (clip: Float32Array) => Promise<string>;
  send: (text: string) => void;
  interrupt: () => void;
  phase: (phase: CallPhase) => void;
  issue: (message: string) => void;
  fail: (message: string) => void;
};

// Energy after removing the DC component. An offset is not speech.
function level(samples: Float32Array) {
  let sum = 0, squares = 0;
  for (const v of samples) { sum += v; squares += v * v; }
  return Math.sqrt(Math.max(0, squares / samples.length - (sum / samples.length) ** 2));
}

/* Keep capturing while the previous clip is being transcribed. There is one upload
   at a time, and a reply waits for any continuation that has already started. */
export class CallInput {
  private readonly input: Input;
  private readonly limit: number;
  private stopped = false;
  private recording = false;
  private hot = 0;
  private quiet = 0;
  private echo = 0;
  private floor = .002;
  private frames: Float32Array[] = [];
  private pending: Float32Array[] = [];
  private reading = false;
  private words = "";

  constructor(input: Input) {
    this.input = input;
    this.limit = Math.floor(Math.min(60, input.seconds) * 1000 / FRAME_MS);
  }

  stop() {
    this.stopped = true;
    this.frames = [];
    this.pending = [];
    this.words = "";
  }

  private fail(reason: string) {
    this.stop();
    this.input.fail(reason);
  }

  // The caller supplies one complete mono frame. Only confirmed voice activity
  // extends the idle deadline. A brief click does not interrupt playback.
  frame(samples: Float32Array, playing: boolean): boolean {
    if (this.stopped) return false;
    const rms = level(samples);
    const guarded = playing || this.echo > 0;
    this.echo = playing ? AFTER_PLAYBACK : Math.max(0, this.echo - 1);
    if (!this.recording) {
      const threshold = guarded ? .06 : Math.max(.012, 3 * this.floor);
      if (rms < threshold) {
        this.hot = 0;
        if (guarded) this.frames = [];
        else this.floor = Math.min(.008, .96 * this.floor + .04 * rms);
      } else ++this.hot;
      if (!guarded || this.hot) this.frames.push(samples);
      if (this.frames.length > LEAD) this.frames.shift();
      if (this.hot < (guarded ? 6 : 4)) {
        if (!this.hot && this.words) this.send();
        return false;
      }
      this.recording = true;
      this.hot = 0;
      this.input.phase("speaking");
      this.input.interrupt();
    } else {
      // Speaker or Bluetooth playback can still reach the microphone after a
      // successful interrupt. Keep the timing, but do not upload that weak tail.
      const residual = guarded && rms < .04;
      this.frames.push(residual ? new Float32Array(samples.length) : samples);
      this.quiet = residual || rms < Math.max(.008, this.floor * 1.6) ? this.quiet + 1 : 0;
    }

    const active = !this.quiet;
    if (this.quiet >= PAUSE || this.frames.length >= this.limit) {
      const end = this.quiet >= PAUSE;
      const voiced = this.frames.length - this.quiet;
      const frames = this.frames;
      this.frames = [];
      if (end) {
        this.recording = false;
        this.quiet = 0;
        this.input.phase("transcribing");
      }
      if (voiced > 0) {
        if (this.pending.length >= 3) {
          this.fail("听写跟不上说话的速度，通话已结束。未发出的几句话请重新说一次。");
          return false;
        }
        const count = Math.min(frames.length, voiced + TAIL);
        const clip = new Float32Array(count * samples.length);
        for (let i = 0; i < count; ++i) clip.set(frames[i], i * samples.length);
        this.pending.push(clip);
        void this.drain();
      } else this.send();
    }
    return active;
  }

  private send() {
    if (this.stopped || this.reading || this.recording || this.hot || this.pending.length) return;
    const text = this.words;
    this.words = "";
    this.input.phase("listening");
    if (text) this.input.send(text);
  }

  private async drain() {
    if (this.reading) return;
    this.reading = true;
    try {
      while (!this.stopped && this.pending.length) {
        const text = (await this.input.hear(this.pending.shift()!)).trim();
        if (this.stopped) return;
        if (text) this.words = joined(this.words, text);
        else if (this.words || this.pending.length || this.recording) {
          return this.fail("有一段没有听清，已关麦。整句话没有发送，请重新说一次。");
        } else this.input.issue("这句没有听清，请再说一次。");
        if (this.words.length > 8000) return this.fail("听写结果过长，已关麦。这段话没有发送，请分几次说。");
      }
    } catch (err) {
      if (!this.stopped) this.fail((err as Error).message || "听写失败，请检查听写服务。");
    } finally {
      this.reading = false;
      this.send();
    }
  }
}
