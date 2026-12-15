import test from "node:test";
import assert from "node:assert/strict";
import { adviceForTurn, modelDestinations } from "../src/lib/playground.ts";

test("只展示本次实际编入上下文的提示，当前要求优先", () => {
  const sections = [
    { id: "relationship", text: "## 来自学习\n相处印象：喜欢简洁\n回应倾向：先讲结论\n说话方式：沉静\n这一次优先：先听完" },
    { id: "memories", text: "回应倾向：无关内容" },
  ];
  assert.deepEqual(adviceForTurn(sections), ["先听完", "沉静"]);
  assert.deepEqual(adviceForTurn([{ id: "relationship", text: "## 提示\n回应倾向：讲清依据" }]), ["讲清依据"]);
  assert.deepEqual(adviceForTurn([]), []);
});

test("切换模型或接口后必须能识别目标变化", () => {
  const a = { provider_name: "示例", provider_id: "a", model: "model", base_url: "https://demo.invalid/v1" };
  const b = { ...a, base_url: "https://second.invalid/v1" };
  const other = { ...a, provider_id: "b", model: "embed" };
  assert.deepEqual(modelDestinations({}, "auto"), []);
  assert.deepEqual(modelDestinations({ extraction: a, embedding: other }, "eco").map(x => x.role), ["整理"]);
  const targets = modelDestinations({ chat: a, extraction: b, embedding: other, rerank: a }, "deep");
  assert.deepEqual(targets.map(t => t.role), ["对话", "向量", "重排"]);
  assert.notDeepEqual(modelDestinations({ chat: a }, "auto"), modelDestinations({ chat: b }, "auto"));
  assert.deepEqual(modelDestinations({ embedding: a, rerank: b }, "auto"), []);
});
