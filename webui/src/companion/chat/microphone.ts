// AudioWorklet scope. Emit mono PCM on the audio clock, independently of rendering
// and network timing. No audio is written to the node's silent output.
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class Microphone extends AudioWorkletProcessor {
  private readonly size: number;
  private frame: Float32Array;
  private at = 0;

  constructor(options?: { processorOptions?: { frameMs: number } }) {
    super();
    this.size = Math.round(sampleRate * (options?.processorOptions?.frameMs ?? 20) / 1000);
    this.frame = new Float32Array(this.size);
  }

  process(inputs: Float32Array[][]) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (let i = 0; i < samples.length; ++i) {
      this.frame[this.at++] = samples[i];
      if (this.at === this.size) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.at = 0;
        this.frame = new Float32Array(this.size);
      }
    }
    return true;
  }
}

registerProcessor("anima-microphone", Microphone);
export {};
