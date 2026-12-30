// Native Web / Desktop settings page. React is provided by the DSH client.
window.__ModuleLoader__.load({
  id: "dsh-anima-memory",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const name = "dsh-anima-memory";
    const messages = {
      conflict: "其他人已经更新了任务。请先复制草稿，再刷新进度核对。",
      owner: "请用本人账号打开 DSH，并刷新一次。",
      workspace: "这个工作区已移除，请刷新列表。",
      note: "内容过长或可能包含凭据、代码、路径，请检查后再保存。",
      busy: "另一个操作还在进行，稍后再试。",
      connected: "先断开现有连接，再更换角色或模式。",
      invite: "请复制 Anima 生成的完整连接码。DSH 在手机上时，生成时要选「手机上的 DSH」。",
      revoked: "连接码已失效或授权已撤销。请从 Anima 重新获取连接码。",
      denied: "请在 Anima 检查角色权限。包含隐私标记的消息会跳过。",
      offline: "未能连接。请确认 Anima 正在运行。DSH 在手机上时，还要和电脑在同一个网络。",
      stranger: "这个地址上的不是你配对的那台电脑，没有发送任何内容。",
      address: "请填写电脑在家里的地址，例如 192.168.1.8。",
      storage: "DSH 无法读写本机存储，请检查工作区和凭据服务。",
      invalid: "连接信息有误，请确认 Anima 与插件版本兼容。",
      full: "工作区记忆已满。新内容没有保存，请编辑后再试。",
      revokeOnServer: "本机已断开。服务未响应，请到 Anima 的连接管理撤销旧授权。",
    };
    const css = [
      ".anm-dsh{box-sizing:border-box;width:min(100%,700px);margin:0 auto;padding:clamp(14px,3vw,32px);font:14px/1.65 system-ui,sans-serif;color:inherit;overflow-wrap:anywhere;--line:color-mix(in srgb,currentColor 15%,transparent);--tint:rgba(101,123,225,.09)}",
      ".anm-dsh *{box-sizing:border-box}.anm-dsh h2{font-size:23px;letter-spacing:-.4px;font-weight:650;line-height:1.3;margin:0 0 4px}.anm-dsh h3{font-size:17px;font-weight:650;margin:0}.anm-dsh p{margin:5px 0 12px}",
      ".anm-dsh .dim{font-size:13px;opacity:.76}.anm-dsh .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.anm-dsh .hero{display:flex;align-items:center;gap:14px;margin-bottom:22px}",
      ".anm-dsh .pane{padding:clamp(16px,3vw,24px);border:1px solid var(--line);border-radius:18px;background:linear-gradient(135deg,var(--tint),transparent 64%);margin:14px 0}",
      ".anm-dsh .field{display:block;border:1px solid var(--line);color:inherit;background:transparent;border-radius:10px;width:100%;min-height:42px;padding:9px 12px;font:inherit;margin:6px 0 12px}.anm-dsh option{background:Canvas;color:CanvasText}.anm-dsh textarea{resize:vertical}",
      ".anm-dsh button{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:8px 14px;min-height:38px;line-height:1.5;border:1px solid var(--line);border-radius:10px;font-size:14px;font-weight:550;background:transparent;color:inherit}",
      ".anm-dsh button:hover{background:var(--tint)}.anm-dsh button.primary{background:#435eb4;color:#fff;border-color:transparent}.anm-dsh button.primary:hover{background:#324f9f}.anm-dsh button:disabled{opacity:.5;cursor:default}",
      ".anm-dsh .switch{display:flex;gap:6px;padding:4px;border-radius:13px;background:var(--tint);margin:18px 0}.anm-dsh .switch button{flex:1;border-color:transparent;padding:7px}.anm-dsh .switch button[aria-pressed=true]{color:white;background:#465fae}",
      ".anm-dsh .notice{border-left:3px solid #7592f6;padding:7px 12px;background:var(--tint);border-radius:4px 9px 9px 4px;margin:12px 0}.anm-dsh .danger{border-color:#cf727a}.anm-dsh a{color:inherit;text-decoration:underline;text-underline-offset:3px}",
      ".anm-dsh label.check{display:flex;gap:9px;align-items:flex-start;margin:16px 0}.anm-dsh input[type=checkbox]{margin-top:5px;accent-color:#405bb0}.anm-dsh :focus-visible{outline:2px solid #7899ff;outline-offset:3px}",
    ].join("");
    function mark() {
      return h("svg", { width: 48, height: 52, viewBox: "0 0 50 56", "aria-hidden": true, style: { flexShrink: 0 } },
        h("path", { fill: "currentColor", d: "M38 2C38 14 14 14 9 32C4 51 31 64 45 40C38 41 30 49 24 43C10 29 47 18 38 2Z" }),
        h("path", { fill: "#7899ed", d: "M32 18C32 25 51 34 30 43C40 33 26 27 32 18Z" }),
        h("path", { fill: "#9275f3", d: "M26 25L21 33L26 42L31 33Z" }));
    }
    async function request(body) {
      const proof = window.__ANIMA_DSH_VIEW__;
      if (!proof) throw new Error("owner");
      const result = await fetch("/anima-memory/manage", {
        method: "POST", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json", "X-Dsh-Anima-View": proof },
        body: JSON.stringify(body),
      });
      if (!result.headers.get("content-type")?.includes("application/json")) throw new Error("owner");
      const data = await result.json();
      if (!result.ok) throw new Error(data.error || "offline");
      return data;
    }
    function Project({ id }) {
      const [view, setView] = React.useState(null);
      const [index, select] = React.useState(0);
      const [patch, setPatch] = React.useState({});
      const [busy, setBusy] = React.useState(false);
      const [info, inform] = React.useState("");
      const task = view?.tasks[index];
      async function sync(write = false) {
        setBusy(true);
        try {
          const next = await request(write ? { action: "progress", id, task_id: task.id,
            revision: task.revision, progress: task.progress, ...patch } : { action: "project", id });
          select(Math.max(0, next.tasks.findIndex(t => t.id === task?.id)));
          setView(next);
          setPatch({});
          inform(write ? "进度已同步到 Anima。" : "");
        } catch (e) {
          if (["denied", "revoked"].includes(e.message)) setView(null);
          inform(messages[e.message] || messages.offline);
        } finally { setBusy(false); }
      }
      React.useEffect(() => { void sync(); }, [id]);
      const change = (key, value) => setPatch({ ...patch, [key]: value });
      return h("div", { style: { borderTop: "1px solid var(--line)", paddingBlock: 14, overflowWrap: "anywhere" } },
        h("div", { className: "row" }, h("strong", { style: { flex: 1 } }, view?.title || "工作区项目"),
          h("button", { disabled: busy, onClick: () => sync() }, "刷新进度")),
        view && h("p", { className: "dim" }, [view.stage, view.can_write ? "可更新进度" : "只读", "最近 5 项任务"].filter(Boolean).join(" · ")),
        task && h("select", { className: "field", "aria-label": "选择任务", value: index, disabled: busy,
          onChange: e => { select(Number(e.target.value)); setPatch({}); inform(""); } },
          view.tasks.map((t, i) => h("option", { key: t.id, value: i }, (t.title || "已隐藏标题") + " · " + t.progress + "%"))),
        task && h("p", null, [task.stage, task.due_on, task.requirements].filter(Boolean).join(" · ")),
        task && h("progress", { max: 100, value: patch.progress ?? task.progress, style: { width: "100%" } }),
        task && task.handoff && h("p", null, "上次交接　" + task.handoff),
        task && task.next_step && h("p", null, "下一步　" + task.next_step),
        view?.notes.map((text, i) => h("p", { key: i, className: "dim" }, "项目笔记　" + text)),
        task && view.can_write && h("details", null,
          h("summary", { style: { cursor: "pointer" } }, "更新任务进度"),
          h("label", null, "完成 " + (patch.progress ?? task.progress) + "%",
            h("input", { type: "range", min: 0, max: 100, style: { width: "100%" }, value: patch.progress ?? task.progress,
              disabled: busy, onChange: e => change("progress", Number(e.target.value)) })),
          ...[["handoff", "交接"], ["next_step", "下一步"]].map(([key, label]) =>
            h("label", { key }, "替换" + label, h("input", { className: "field", maxLength: 500, placeholder: "留空保留原内容",
              disabled: busy, value: patch[key] || "", onChange: e => change(key, e.target.value.trim() ? e.target.value : undefined) }))),
          h("button", { className: "primary", disabled: busy || !Object.values(patch).some(v => v !== undefined),
            onClick: () => sync(true) }, patch.progress === 100 ? "保存并归档" : "保存到项目")),
        info && h("p", { role: "status", className: "notice" }, info));
    }
    function Settings() {
      const [items, setItems] = React.useState([]);
      const [id, setId] = React.useState("");
      const [step, setStep] = React.useState("local");
      const [note, setNote] = React.useState("");
      const [write, setWrite] = React.useState(false);
      const [invite, setInvite] = React.useState("");
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState("");
      const [confirm, setConfirm] = React.useState(false);
      const [address, setAddress] = React.useState("");
      const [loaded, setLoaded] = React.useState(false);
      const current = items.find(item => item.id === id);
      const linked = ["soul", "memory"].includes(current?.mode);
      const local = current?.mode === "local";
      const draft = current?.mode === "off" && !!current?.note;
      const btn = (label, fn, cls = "", extra = {}) => h("button", {
        type: "button", onClick: fn, className: cls, disabled: busy, ...extra,
      }, label);
      const paragraph = text => h("p", { className: "dim" }, text);
      function choose(w) {
        setId(w?.id || "");
        setConfirm(false);
        setStep("local");
        setNote(w?.note || "");
        setWrite(!!w?.write);
        setInvite("");
        setAddress("");
        setNotice(messages[w?.notice] || "");
      }
      async function reload() {
        const { workspaces } = await request({ action: "list" });
        setItems(workspaces);
        choose(workspaces.find(w => w.id === id) || workspaces[0]);
        setLoaded(true);
      }
      async function act(action, extra = {}) {
        setBusy(true);
        try {
          const data = action !== "list" ? await request({ action, id, ...extra }) : {};
          await reload();
          if (action !== "list") setNotice(data.revokeOnServer ? messages.revokeOnServer : {
            pair: "连接成功。从下一条消息开始生效。", disconnect: "已断开。之后的新消息不会再经过这个连接。",
            check: "连接正常。", move: "已换到新地址。", local: "已保存。在这个工作区的新对话也会带上这份记忆。",
          }[action]);
        } catch (error) {
          if (error.message === "revoked") { try { await reload(); } catch { setLoaded(false); } }
          setNotice(messages[error.message] || messages.offline);
        } finally { setBusy(false); }
      }
      const firstUse = !window.__ANIMA_DSH_VIEW__;
      React.useEffect(() => { if (!firstUse) void act("list"); }, [firstUse]);
      const forget = h("div", { className: "row" },
        confirm && paragraph((local || draft) ? "清除此工作区的本地记忆？" : "停止使用这份授权？已进入历史的内容仍会留在 DSH。"),
        confirm && btn("取消", () => setConfirm(false)),
        btn(confirm ? "确认断开" : (local ? "清除并停用" : draft ? "删除草稿" : "断开连接"), () => confirm ? act("disconnect") : setConfirm(true), confirm ? "danger" : ""));
      const peer = invite.split("|")[1]?.replaceAll(",", " 或 ");
      return h("section", { className: "anm-dsh", "aria-label": "Anima 记忆" },
        h("style", null, css),
        h("div", { className: "hero" }, mark(), h("div", { style: { flex: 1 } },
          h("h2", null, "Anima 记忆"), h("div", { className: "dim" }, "每个工作区，都可以有不同的默契。")),
          !firstUse && btn(loaded ? "刷新" : "重新加载", () => loaded ? act("list") : window.location.reload())),
        firstUse && h("div", { className: "pane" },
          h("h3", null, "再刷新一次，就能选择工作区"),
          paragraph("刚启用插件时，需要刷新 DSH 才能确认本机身份。请先保存工作，再点下方按钮。"),
          btn("刷新并继续", () => window.location.reload(), "primary"),
          paragraph("刷新后重新打开「插件 → Anima 记忆」。如果仍看到这里，请使用本人账号打开 DSH。")),
        notice && h("div", { role: "status", className: "notice" }, notice),
        loaded && !current && h("div", { className: "pane" }, h("h3", null, "先在 DSH 打开一个工作区"),
          paragraph("在侧栏添加文件夹，然后回到这里点「刷新」。未选择的工作区不使用 Anima。")),
        current && h(React.Fragment, null,
          h("label", null, "工作区", h("select", { className: "field", value: id, disabled: busy,
            onChange: e => choose(items.find(w => w.id === e.target.value)) },
          items.map(w => h("option", { key: w.id, value: w.id }, w.title + " · " +
            (w.mode === "off" ? "尚未开启" : w.mode === "local" ? "本地记忆" : w.role))))),
          !linked && h("div", { className: "switch" },
            btn(local ? "工作区记忆" : "直接用本地记忆", () => setStep("local"), "", { "aria-pressed": step === "local" }),
            btn("连接 Anima", () => setStep("pair"), "", { "aria-pressed": step === "pair" })),
          linked ? h("div", { className: "pane" },
            h("h3", null, current.role + " · " + (current.mode === "memory" ? "只补记忆" : "角色与记忆")),
            paragraph(current.mode === "memory" ? "已有的灵魂插件继续决定口吻和人设。" : "根据你们的经历、角色的性格和当前情境调整表达。"),
            h("p", null, (current.write ? "允许写入" : "只读") + (current.includeGlobal ? " · 可用公用记忆" : " · 仅角色专属记忆")),
            current.write && paragraph(current.mode === "memory" ? "仅在你明确说「请记住……」时保存。" :
              "已完成对话的简短用户消息会进入相处记录。说「请记住……」直接保存，或说「不要记录」跳过。"),
            current.project && h(Project, { key: id, id }),
            paragraph(current.origin.replaceAll(",", " 或 ")),
            current.nearby && h("details", null, h("summary", { style: { cursor: "pointer" } }, "电脑换了地址？"),
              h("label", null, "在 Anima 的「手机上的 DSH」里能看到现在的地址", h("input", { className: "field", value: address,
                inputMode: "decimal", placeholder: "192.168.1.8", onChange: e => setAddress(e.target.value.trim()) })),
              btn("改用这个地址", () => act("move", { address }), "", { disabled: busy || !address })),
            h("div", { className: "row" }, btn("检查连接", () => act("check"), "primary"), forget),
            paragraph("要更换角色或权限，先断开，再从 Anima 生成新连接码。建议换角色后新开对话。"))
          : step === "local" ? h("div", { className: "pane" },
            h("h3", null, draft ? "本地草稿已保留" : "希望它记住什么？"), paragraph(draft ? "草稿暂不参与对话。保存后重新启用。" : "无需安装其他程序。这里的内容只在选中的工作区作为参考，可随时修改。"),
            h("textarea", { className: "field", "aria-label": "工作区记忆", rows: 4, maxLength: 1400,
              placeholder: "例如，我说「收一下」时，帮我把结论压到三句话以内。", value: note, onChange: e => setNote(e.target.value) }),
            h("label", { className: "check" }, h("input", { type: "checkbox", checked: write, onChange: e => setWrite(e.target.checked) }),
              h("span", null, "允许在聊天中说「请记住……」来新增记忆", h("div", { className: "dim" }, "默认只读。只保存你明确指定的短句，最多 1,400 字。"))),
            h("div", { className: "row" }, btn("保存记忆", () => act("local", { note, write }), "primary",
              { disabled: busy || (!note.trim() && !write) }), (local || draft) && forget),
            local && paragraph("连接 Anima 时，当前已保存的内容会作为本地草稿保留。"))
          : h("div", { className: "pane" },
            h("h3", null, "带上熟悉的角色和记忆"),
            local && paragraph("连接后只使用 Anima 提供的记忆。已保存的本地内容将暂停使用，断开后仍能找回。"),
            paragraph("打开 Anima → 连接应用 → DeepSeek Harness，选择角色和权限，复制 5 分钟内有效的连接码。"),
            h("label", null, "一次性连接码", h("input", {
              type: "password", className: "field", value: invite, autoComplete: "off", maxLength: 1400,
              onChange: e => setInvite(e.target.value.trim()), placeholder: "在这里粘贴，别发到聊天中",
            })),
            peer && paragraph("将连接 " + peer.slice(0, 160) + "。请确认这是你的服务地址。"),
            h("div", { className: "row" }, btn("确认连接", () => act("pair", { invite }), "primary",
              { disabled: busy || !invite }), h("a", { href: "https://github.com/TJY723/Anima/releases",
              target: "_blank", rel: "noopener noreferrer" }, "获取 Anima"))),
          paragraph("参考内容会进入 DSH 对话上下文，可能随对话发给当前模型并保留在历史中。请勿填写密钥或敏感资料。")));
    }
    function apply(ctx) {
      for (const slot of ["plugins.tab", "settings.plugins.tab"]) {
        ctx.slots.inject(slot, () => ctx.slots.register({
          name: slot, id: name, order: 30, label: () => "Anima 记忆",
        }, Settings));
      }
    }
    return { name, inject: ["slots"], apply };
  },
});
