/* What a companion says aloud, and the recording the owner makes. Nothing here touches the network. */
export type Engine = "off" | "device" | "cloud";
export type SpeechSettings = { engine: Engine; device: string; voice: string; speed: number; auto: boolean; moods: boolean };
export type Cloud = { name: string; model: string; url: string; key: string; feels: boolean; voices: { id: string; label: string }[] };
export type Ear = { name: string; model: string; url: string; key: string; seconds: number };
export type SpeechPage = SpeechSettings & { revision: number; ready: boolean; cloud: Cloud | null; ear: Ear | null };
export type DeviceVoice = { name: string; lang: string; localService: boolean; voiceURI: string };

export const SPEEDS: [number, string][] = [[.85, "慢一点"], [1, "正常"], [1.15, "快一点"], [1.3, "很快"]];

/* Words as they are spoken: no stage directions, links, symbols or small pictures. */
export function spokenWords(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*[^*\n]{1,40}\*|（[^（）\n]{1,40}）|\([^()\n]{1,40}\)/g, "")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu, "")
    .replace(/^[ \t]*(#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/[*_`~#|]/g, "")
    .replace(/[ \t]+/g, " ").replace(/ *\n\s*/g, "\n").trim();
}

/* The first sentence goes alone, so the voice starts early. The rest follows in larger pieces. */
export function spokenParts(text: string, size = 160): string[] {
  const pieces = (spokenWords(text).match(/[^。！？!?…\n]+[。！？!?…]*[”」』"]?|[。！？!?…]+/g) ?? [])
    .map(p => p.trim()).filter(p => /[\p{L}\p{N}]/u.test(p))
    .flatMap(p => p.length <= size * 2 ? [p] : p.match(new RegExp(".{1," + size + "}(?:[，,；;、 ]|$)|.{1," + size + "}", "gu")) ?? []);
  const parts: string[] = [];
  pieces.forEach((p, i) => {
    if (i > 1 && parts[parts.length - 1].length + p.length <= size) parts[parts.length - 1] += p;
    else parts.push(p);
  });
  return parts;
}

/* Voices of this computer that speak Chinese, the ones that stay offline first. */
export function chineseVoices<T extends DeviceVoice>(voices: T[]): { local: T[]; online: T[] } {
  const zh = voices.filter(v => /^(zh|cmn|yue)/i.test(v.lang));
  return { local: zh.filter(v => v.localService), online: zh.filter(v => !v.localService) };
}

/* An online voice only ever speaks when it was picked by name. */
export function pickVoice<T extends DeviceVoice>(voices: T[], chosen: string): T | undefined {
  const { local, online } = chineseVoices(voices);
  return [...local, ...online].find(v => v.voiceURI === chosen) ?? (chosen ? undefined : local.find(v => /CN/i.test(v.lang)) ?? local[0]);
}

export const voiceName = (v: { name: string }) => v.name.replace(/^Microsoft\s+|^Google\s+/i, "").replace(/\s+(Online )?(\(Natural\) )?-\s+.*$/i, "").replace(/\s+Desktop$/i, "");

/* One channel of 16-bit sound. Every service reads this format. */
export function toWav(samples: Float32Array, rate: number): ArrayBuffer {
  const out = new ArrayBuffer(44 + samples.length * 2), view = new DataView(out);
  const word = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); word(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return out;
}

/* A recording with nothing in it should not be sent anywhere. */
export const silent = (samples: Float32Array) => samples.every(s => Math.abs(s) < .008);
export const joined = (draft: string, heard: string) => !draft.trim() ? heard : draft.replace(/\s+$/, "") + (/[，。！？、,.!?…]\s*$/.test(draft) ? "" : "，") + heard;
export const clock = (seconds: number) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
