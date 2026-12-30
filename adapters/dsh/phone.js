/** The plugin's page inside DSH apps for Android that draw their own screens (service `androidPanel`). */

const ID = "phone";
const messages = {
  invite: "连接码不完整。请在电脑的 Anima 里选「手机上的 DSH」，重新生成一个。",
  note: "内容过长，或者像是包含密码、代码、路径，请检查后再保存。",
  busy: "上一步还没做完，稍等一下。",
  connected: "已经连着了。要换角色，请先断开。",
  revoked: "连接码已失效，或授权已在电脑上撤销。请重新生成。",
  denied: "Anima 没有给这个角色相应的权限，请在电脑上检查。",
  offline: "找不到电脑。请确认 Anima 开着、手机和电脑在同一个网络，并且 Windows 允许了 Anima 联网。",
  stranger: "这个地址上的不是你配对的那台电脑，没有发送任何内容。",
  address: "请填写电脑在家里的地址，例如 192.168.1.8。",
  storage: "手机没能保存，请再试一次。",
  full: "记忆已经写满，新内容没有保存。",
  invalid: "没有看懂对方的回答，请把 Anima 和插件更新到同一版本。",
};
const say = code => messages[code] || messages.offline;
const text = (value, style = "body") => ({ type: "Text", text: value, style });
const button = (id, label, variant = "secondary") => ({ type: "Button", id, text: label, variant, onClick: id });
const card = (title, children) => ({ type: "Card", title, children: children.filter(Boolean) });

export function phonePage(bridge) {
  const draft = { way: "", invite: "", address: "", note: undefined, write: undefined, leaving: false, said: "" };
  const reset = said => Object.assign(draft, { invite: "", address: "", note: undefined, write: undefined, leaving: false, said });
  const run = action => bridge.manage({ id: ID, ...action });
  const now = async () => (await bridge.manage({ action: "list" })).workspaces[0];

  function linked(w) {
    return [
      card("已连到 Anima", [
        text(w.role + " · " + (w.mode === "memory" ? "只补记忆" : "角色与记忆")),
        text((w.write ? "会记住你说的事" : "只读") + (w.includeGlobal ? "，也能读「关于我」" : ""), "caption"),
        w.write && text("说「请记住……」会直接保存，说「不要记录」会跳过。", "caption"),
        { type: "Row", children: [button("check", "检查连接", "primary"), draft.leaving
          ? button("leave", "确认断开", "danger") : button("ask-leave", "断开")] },
      ]),
      w.nearby && card("电脑换了地址？", [
        text("路由器有时会给电脑换地址。在 Anima 的「手机上的 DSH」里能看到现在的地址。", "caption"),
        { type: "Input", id: "address", title: "电脑地址", placeholder: "192.168.1.8", value: draft.address, onChange: "address" },
        button("move", "改用这个地址"),
      ]),
    ];
  }
  function fresh(w) {
    const way = draft.way || (w.mode === "local" || w.note ? "local" : "pair");
    return [
      { type: "Choice", id: "way", title: "记忆放在哪里", selected: way, onChange: "way", options: [
        { value: "pair", label: "电脑上的 Anima" }, { value: "local", label: "只在这台手机" }] },
      way === "pair" ? card("连接电脑上的 Anima", [
        text("在电脑打开 Anima → 连接应用 → DeepSeek Harness，选「手机上的 DSH」，用手机相机扫码并复制里面的文字，粘贴到这里。5 分钟内有效，只能用一次。"),
        { type: "Input", id: "invite", title: "连接码", placeholder: "Anima2|…", secret: true, value: draft.invite, onChange: "invite" },
        button("pair", "连接", "primary"),
        w.mode === "local" && text("手机里已写的内容会留作草稿，断开后还能找回。", "caption"),
      ]) : card("只在这台手机", [
        { type: "Input", id: "note", title: "希望它记住什么", multiline: true, value: draft.note ?? w.note ?? "",
          placeholder: "例如，我说「收一下」时，帮我把结论压到三句话以内。", onChange: "note" },
        { type: "Switch", id: "write", title: "聊天时说「请记住……」就记下", checked: draft.write ?? !!w.write, onChange: "write" },
        { type: "Row", children: [button("local", "保存", "primary"),
          (w.mode === "local" || w.note) && (draft.leaving ? button("leave", "确认清除", "danger") : button("ask-leave", "清除"))].filter(Boolean) },
      ]),
    ];
  }

  return {
    id: "memory", title: { zh: "Anima 记忆", en: "Anima memory" }, icon: "memory", entry: "sidebar",
    async render() {
      const w = await now();
      const said = draft.said || (w.notice ? say(w.notice) : "");
      return { type: "Column", children: [
        said && text(said), ...(["soul", "memory"].includes(w.mode) ? linked(w) : fresh(w)),
        text("记忆会随对话发给你正在用的模型，并留在对话记录里。", "caption"),
      ].filter(Boolean) };
    },
    async action({ event, value }) {
      if (["way", "invite", "address", "note"].includes(event)) { draft[event] = String(value ?? ""); draft.said = ""; return; }
      if (event === "write") { draft.write = value === true; return; }
      if (event === "ask-leave") { draft.leaving = true; return; }
      try {
        if (event === "pair") { await run({ action: "pair", invite: draft.invite }); reset("连上了，从下一句话开始生效。"); }
        if (event === "check") { await run({ action: "check" }); reset("连接正常。"); }
        if (event === "move") { await run({ action: "move", address: draft.address }); reset("已换到新地址。"); }
        if (event === "local") {
          const w = await now();
          await run({ action: "local", note: draft.note ?? w.note ?? "", write: draft.write ?? !!w.write });
          reset("已保存，新对话也会带上。");
        }
        if (event === "leave") {
          const done = await run({ action: "disconnect" });
          reset(done.revokeOnServer ? "手机这边已断开。电脑没有回应，请到 Anima 里撤销这个连接。" : "已断开。");
        }
      } catch (error) {
        draft.said = "";
        return { error: say(error?.message) };
      }
    },
  };
}
