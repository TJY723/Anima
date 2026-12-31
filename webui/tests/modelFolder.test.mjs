import test from "node:test";
import assert from "node:assert/strict";
import { modelFolder } from "../src/lib/modelFolder.ts";

function file(path, data) {
  const f = new File([data], path.split("/").at(-1));
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
const moc = Buffer.concat([Buffer.from("MOC3"),Buffer.alloc(128)]);
const base = "立绘 乙/中文 子目录/";
const fixture = (change = {}) => [
  file(base + "人物.model3.json", JSON.stringify({
    Version: 3, FileReferences: { Moc: "人物.moc3", Textures: ["贴图 一/眼 睛.png"], ...change },
    HitAreas: [{ Id: "Face", Name: "Head" }], Groups: [{ Name: "LipSync", Target: "Parameter", Ids: ["Lip"] }],
  })),
  file(base + "人物.moc3", moc),
  file(base + "贴图 一/眼 睛.png", png),
  file("立绘 乙/不需要的笔记.txt", "never pass unrelated files to the viewer"),
];

test("Chinese nested paths with spaces and URL-encoded names select only referenced files", async () => {
  for (const path of ["贴图 一/眼 睛.png", "./贴图 一/眼 睛.png", "贴图 一/眼 睛.png".split("/").map(encodeURIComponent).join("/")]) {
    const model = await modelFolder(fixture({ Textures: [path] }));
    assert.equal(model.moc.name, "人物.moc3");
    assert.deepEqual(model.textures.map(x => x.name), ["眼 睛.png"]);
    assert.deepEqual(model.lips, ["Lip"]);
    assert.deepEqual(model.hits, [{ id: "Face", name: "Head" }]);
    assert.ok(!JSON.stringify(model).includes("不需要"));
  }
});

test("each category of manifest reference stays below the selected folder", async () => {
  for (const name of ["https://schema.invalid/eye.png", "data:image/png;base64,aa", "//remote/x.png", "C:/x.png", "../x.png", "%2e%2e/x.png",
    "..\\x.png", "%252e%252e/x.png", "x%2fy.png", "a.png#fake", "a.png?url", "b\u0000.png"]) {
    await assert.rejects(modelFolder(fixture({ Textures: [name] })), /路径/);
  }
  for (const refs of [
    { Moc: "https://example.invalid/test.moc3" }, { Physics: "../x.json" }, { Expressions: [{ File: "//test/e.exp3.json" }] },
    { Motions: { Idle: [{ File: "x.motion3.json", Sound: "https://host/file.wav" }] } },
  ]) await assert.rejects(modelFolder(fixture(refs)), /路径/);
});

test("missing resources, duplicate files, wrong formats and directory mixing are rejected", async () => {
  const files = fixture();
  await assert.rejects(modelFolder([]), /文件夹/);
  await assert.rejects(modelFolder(files.slice(0, 2)), /贴图/);
  await assert.rejects(modelFolder([files[0], files[2]]), /moc3/i);
  await assert.rejects(modelFolder([...files, file(base + "第二个.model3.json", "{}")]), /一个/);
  await assert.rejects(modelFolder([...files, file(base + "人物.moc3", moc)]), /重名/);
  await assert.rejects(modelFolder([...files, file("其他/名字.png", png)]), /文件夹/);
  await assert.rejects(modelFolder([files[0], file(base + "人物.moc3", "html"), files[2]]), /moc3/i);
  await assert.rejects(modelFolder([files[0], files[1], file(base + "贴图 一/眼 睛.png", "<svg/>")]), /PNG/);
  await assert.rejects(modelFolder(fixture({ Textures: ["贴图 一/眼 睛.svg"] })), /PNG/);
});

test("preflight caps count, declared size and decoded texture pixels before rendering", async () => {
  await assert.rejects(modelFolder(Array(300).fill(fixture()[0])), /数量/);
  const files = fixture();
  Object.defineProperty(files[1], "size", { value: 400 * 1024 * 1024 });
  await assert.rejects(modelFolder(files), /大小|体积/);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(16000, 16);
  const normal = fixture();
  await assert.rejects(modelFolder([normal[0], normal[1], file(base + "贴图 一/眼 睛.png", huge)]), /尺寸/);
});

test("a missing optional motion never stops the idle fallback", async () => {
  const model = await modelFolder(fixture({ Motions: { TapHead: [{ File: "缺失.motion3.json" }] } }));
  assert.deepEqual(model.motions, {});
});
