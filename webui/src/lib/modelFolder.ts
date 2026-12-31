/* Preflight an explicitly selected local export. Model data never becomes a URL or a script. */
const MiB = 1024 * 1024;
const pathError = "模型路径有误。请使用文件夹内的相对路径，不要使用网址或上级目录。";
const folderError = "请选择同一个文件夹下的完整 Live2D 导出文件。";
type Motion = "idle" | "head" | "body";
export type LocalModel = {
  moc: File; textures: File[]; motions: Partial<Record<Motion, File>>;
  lips: string[]; eyes: string[]; hits: { id: string; name: string }[];
};

function relative(name: unknown, encoded = false): string {
  if (typeof name !== "string" || name.length > 1024 || !name) throw new Error(pathError);
  const path = (encoded ? name.replace(/^(?:\.\/)+/, "") : name).split("/");
  if (path.length > 24) throw new Error(pathError);
  return path.map(part => {
    let value = part;
    try { if (encoded) value = decodeURIComponent(part); }
    catch { throw new Error(pathError); }
    value = value.normalize("NFC");
    if (!value.trim() || value === "." || value === ".." || /[\\/:?#%\x00-\x1f\x7f]/.test(value)) throw new Error(pathError);
    return value;
  }).join("/");
}

function entries(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 256 || !value.every(v => v && typeof v === "object")) {
    throw new Error("模型清单中的分组或动作格式不正确。");
  }
  return value;
}

async function pngPixels(file: File) {
  const bytes = new DataView(await file.slice(0, 24).arrayBuffer());
  if (bytes.byteLength !== 24 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a
      || bytes.getUint32(12) !== 0x49484452) throw new Error("模型贴图必须是 PNG 图片。");
  const width = bytes.getUint32(16), height = bytes.getUint32(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 32 * MiB) {
    throw new Error("模型贴图尺寸过大或无效，请导出较小的贴图。");
  }
  return width * height;
}

const motionKey = (name: string): Motion | undefined => {
  if (/^idle$/i.test(name)) return "idle";
  if (/^(tap|touch|flick)[_ -]?head$/i.test(name)) return "head";
  if (/^(tap|touch|flick)([_ -]?body)?$/i.test(name)) return "body";
};

export async function modelFolder(files: File[]): Promise<LocalModel> {
  if (!files.length) throw new Error(folderError);
  if (files.length > 256) throw new Error("文件数量过多。请选择不超过 256 个文件的单个模型文件夹。");
  const index = new Map<string, File>(), manifests: string[] = [];
  let root = "", size = 0;
  for (const file of files) {
    size += file.size;
    if (file.size > 64 * MiB || size > 192 * MiB) throw new Error("模型体积过大。单个文件最多 64 MB，文件夹最多 192 MB。");
    const path = relative(file.webkitRelativePath);
    const [dir, ...parts] = path.split("/");
    if (!parts.length || root && dir !== root) throw new Error(folderError);
    root = dir;
    if (index.has(path)) throw new Error("模型中存在重名的资源，请核对文件夹。");
    index.set(path, file);
    if (/\.model3\.json$/i.test(path)) manifests.push(path);
  }
  if (manifests.length !== 1) throw new Error("文件夹中应当只有一个 .model3.json 模型清单。");
  const path = manifests[0], manifest = index.get(path)!;
  if (manifest.size > MiB) throw new Error("模型清单体积不能超过 1 MB。");
  const bad = "无法读取 .model3.json 文件，请检查导出的模型。";
  const data = await manifest.text().then(s => JSON.parse(s)).catch(() => null);
  if (data?.Version !== 3 || !data.FileReferences || typeof data.FileReferences !== "object") throw new Error(bad);
  const refs = data.FileReferences, dir = path.slice(0, path.lastIndexOf("/") + 1);
  const local = (value: unknown) => index.get(dir + relative(value, true));
  // Ancillary metadata and sound are deliberately not passed on to the renderer.
  for (const name of ["Physics", "Pose", "DisplayInfo", "UserData"]) if (refs[name] !== undefined) local(refs[name]);
  for (const item of entries(refs.Expressions)) local(item.File);
  const motions: LocalModel["motions"] = {};
  if (refs.Motions !== undefined && (!refs.Motions || typeof refs.Motions !== "object" || Array.isArray(refs.Motions))) throw new Error(bad);
  for (const [group, list] of Object.entries(refs.Motions ?? {})) {
    const key = motionKey(group);
    for (const item of entries(list)) {
      if (item.Sound) local(item.Sound);
      const motion = local(item.File);
      if (key && !motions[key] && motion && /\.motion3\.json$/i.test(motion.name) && motion.size <= 2 * MiB) motions[key] = motion;
    }
  }
  const moc = local(refs.Moc);
  if (!moc || !/\.moc3$/i.test(moc.name) || moc.size < 64 || await moc.slice(0, 4).text() !== "MOC3") {
    throw new Error("缺少匹配的 .moc3 文件，或文件损坏。");
  }
  if (!Array.isArray(refs.Textures) || !refs.Textures.length || refs.Textures.length > 12) {
    throw new Error("需要 1 到 12 张本地 PNG 贴图。");
  }
  const textures: File[] = [];
  let pixels = 0;
  for (const name of refs.Textures) {
    const file = local(name);
    if (!/\.png$/i.test(name)) throw new Error("模型贴图必须是 PNG 图片。");
    if (!file) throw new Error("缺少模型贴图，请检查文件夹和清单中的相对路径。");
    pixels += await pngPixels(file);
    if (pixels > 64 * MiB) throw new Error("贴图总尺寸过大，请导出较小的贴图。");
    textures.push(file);
  }
  const ids = (name: string): string[] => {
    const group = entries(data.Groups).find(g => g.Name === name && g.Target === "Parameter");
    return Array.isArray(group?.Ids) ? group.Ids.slice(0, 64).filter((v: unknown) => typeof v === "string" && v.length <= 128) : [];
  };
  const hits = entries(data.HitAreas).filter(h => typeof h.Id === "string" && typeof h.Name === "string")
    .map(h => ({ id: h.Id.slice(0, 128), name: h.Name.slice(0, 128) }));
  return { moc, textures, motions, hits, eyes: ids("EyeBlink"), lips: ids("LipSync") };
}
