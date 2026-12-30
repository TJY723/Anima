/* Stickers a companion may send behind its words. Only pictures the owner put in. */
export type Kind = "" | "joy" | "laugh" | "love" | "shy" | "proud" | "surprise" | "puzzled" | "speechless" | "sad" | "angry" | "tired"
  | "comfort" | "cheer" | "hello" | "bye" | "yes" | "no" | "thanks";
export type Often = "rare" | "some" | "often";
export type Sticker = { id: string; says: string; kind: Kind; told_by: "" | "name" | "model" | "owner"; resting: boolean; moving: boolean; revision: number; sent: number };
export type StickerBox = { enabled: boolean; often: Often; revision: number; items: Sticker[]; most: number;
  eyes: { name: string; model: string; key: string } | null; picker: { name: string; model: string } | null;
  others: { id: string; name: string; count: number }[] };
export type Sent = { id: string; says: string };

export const SAYS = 60;
export const OFTEN: [Often, string][] = [["rare", "很少"], ["some", "偶尔"], ["often", "常常"]];
export const KINDS: [Kind, string][] = [["joy", "开心"], ["laugh", "好笑"], ["love", "喜欢"], ["shy", "害羞"], ["proud", "得意"], ["surprise", "惊讶"],
  ["puzzled", "疑惑"], ["speechless", "无语"], ["sad", "委屈"], ["angry", "生气"], ["tired", "累了"], ["comfort", "安慰"], ["cheer", "加油"],
  ["hello", "打招呼"], ["bye", "说再见"], ["yes", "答应"], ["no", "拒绝"], ["thanks", "谢谢"]];
export const kindName = (kind: Kind) => KINDS.find(([key]) => key === kind)?.[1] ?? "";

/* A name off a file is only a guess, so a model that can look may still say it better. */
export const unread = (items: Sticker[]) => items.filter(s => s.told_by === "" || s.told_by === "name");
export const silent = (items: Sticker[]) => items.filter(s => !s.says);

export const LIMIT = 2_000_000;
const SIDE = 480;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const usable = (files: Iterable<File> | null | undefined) => [...files ?? []].filter(f => TYPES.includes(f.type));

export function sizeFor(width: number, height: number, longest = SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/* The page inside AstrBot draws them the same way, so one picture put in twice is still one. */
async function drawn(file: Blob, side: number) {
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode().catch(() => { throw new Error("这张图打不开"); });
    const { width, height } = sizeFor(image.naturalWidth, image.naturalHeight, side), sheet = document.createElement("canvas");
    sheet.width = width; sheet.height = height;
    const paper = sheet.getContext("2d")!;
    paper.imageSmoothingQuality = "high";
    paper.drawImage(image, 0, 0, width, height);
    return sheet;
  } finally { URL.revokeObjectURL(url); }
}

/* Still pictures are drawn anew, small and without what a photo hides. A moving one would stand still, so it stays as it is. */
export async function forSticker(file: File): Promise<Blob> {
  if (file.type === "image/gif") {
    if (file.size > LIMIT) throw new Error("动图请控制在 2 MB 以内");
    return file;
  }
  const sheet = await drawn(file, SIDE);
  const blob = await new Promise<Blob | null>(done => sheet.toBlob(done, "image/png"));
  if (!blob || blob.size > LIMIT) throw new Error("这张图太大了");
  return blob;
}

/* One frame, for models that only know pictures that stand still. */
export const stillOf = async (file: Blob) => (await drawn(file, SIDE)).toDataURL("image/png");
