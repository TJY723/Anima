import { api, type SoulProfile } from "../api";
import { cropPortrait, cropSquare } from "./look";
import { fitInside } from "./pictures";

// The server keeps at most 120 000 characters. A square of this size stays far below that.
const LIMIT = 110_000;

export async function hangPortrait(id: string, portrait: Blob) {
  const { upload_id } = await api.upload(new File([portrait], "portrait.webp", { type: portrait.type }));
  return api.put<SoulProfile>("/souls/" + id + "/portrait", { upload_id });
}

function canvasOf(image: CanvasImageSource, x: number, y: number, w: number, h: number, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paper = canvas.getContext("2d")!;
  paper.imageSmoothingQuality = "high";
  paper.drawImage(image, x, y, w, h, 0, 0, width, height);
  return canvas;
}

/* One picture gives both sizes: a tall portrait for the companion's own page and a small square for
   every list. Both are drawn anew here, so the original and its hidden data never leave this window. */
export async function picturesFrom(file: File): Promise<{ avatar: string; portrait: Blob }> {
  if (!file.type.startsWith("image/")) throw new Error("请选择一张图片。");
  const url = URL.createObjectURL(file);
  const unreadable = "打不开这张图片，请换 PNG、JPG 或 WebP 试试。";
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error(unreadable); });
    const tall = cropPortrait(image.naturalWidth, image.naturalHeight);
    if (!tall.width) throw new Error(unreadable);
    const height = Math.min(1200, Math.round(tall.height)), width = Math.max(1, Math.round(height * tall.width / tall.height));
    const sheet = canvasOf(image, tall.x, tall.y, tall.width, tall.height, width, height);
    const portrait = await new Promise<Blob | null>(done => sheet.toBlob(done, "image/webp", .88));
    if (!portrait) throw new Error(unreadable);
    // A face sits high in a tall picture, so the square comes from the top of it.
    const wide = image.naturalWidth >= image.naturalHeight;
    const { x, y, side } = wide ? cropSquare(image.naturalWidth, image.naturalHeight) : { x: tall.x, y: tall.y, side: tall.width };
    for (const [size, quality] of [[256, .86], [256, .7], [160, .7]] as const) {
      const avatar = canvasOf(image, x, y, side, side, size, size).toDataURL("image/webp", quality);
      if (avatar.length <= LIMIT) return { avatar, portrait };
    }
    throw new Error("这张图片细节太多，压缩后仍然偏大，请换一张。");
  } finally { URL.revokeObjectURL(url); }
}

/* A picture for the chat, drawn anew: small enough to look at, and without the place and time a photo hides. */
export async function pictureForChat(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("打不开这张图片，请换 PNG、JPG 或 WebP 试试。"); });
    for (const longest of [1600, 1100]) {
      const { width, height } = fitInside(image.naturalWidth, image.naturalHeight, longest);
      const sheet = canvasOf(image, 0, 0, image.naturalWidth, image.naturalHeight, width, height);
      const blob = await new Promise<Blob | null>(done => sheet.toBlob(done, "image/webp", .86));
      if (blob && blob.size < 3_800_000) return blob;
    }
    throw new Error("这张图片压缩后仍然太大，请换一张。");
  } finally { URL.revokeObjectURL(url); }
}
