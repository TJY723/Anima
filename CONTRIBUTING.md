# 参与 Anima

欢迎报告问题、提想法、改文档或写代码。大一点的改动，先[开一个 issue](https://github.com/TJY723/Anima/issues/new/choose) 说说想怎么做。安全问题请按[安全说明](SECURITY.md)私下报告。

## 不要提交的内容

真实的聊天、记忆库、角色卡、备份、账号、令牌和密钥都不要出现在代码、测试、截图或 issue 里。示例一律虚构。

## 在本机运行

需要 Python 3.11 以上、[uv](https://docs.astral.sh/uv/) 和 [Node.js](https://nodejs.org/) 24。用单独的数据目录，不会碰到日常的记忆库。

```sh
uv sync --locked --extra server
npm --prefix webui ci
npm --prefix webui run build
uv run --locked --extra server anima serve --open --preview --port 18731 --data-dir ./data/preview
```

## 提交之前

```sh
uv run --locked --extra server ruff check src tests scripts
uv run --locked --extra server pytest -q
npm --prefix webui run typecheck
npm --prefix webui test
npm --prefix webui run build
```

- 从 `main` 开新分支，再提合并请求。检查全部通过后才能合并。
- 不要破坏已有的 REST 和 MCP 接口。数据库改动写成新的迁移，不改旧迁移。
- 新行为要有测试。改了界面，请在浅色和深色、电脑和手机宽度下都看一遍。
- 贡献按 [Apache-2.0](LICENSE) 授权。

---

Issues and pull requests in English are welcome. Please branch from `main`, use invented data only, and run the commands above before opening a pull request.
