<div align="center">

<img src="webui/public/anima.svg" width="68" alt="Anima flame">

# Anima

**Different vessels, one soul.**

Keep memories on your computer or private server and pick up work in another AI client.

[中文](README.md) · [Latest public release](https://github.com/TJY723/Anima/releases/latest) · [Source setup](#source) · [Apache-2.0](LICENSE)

</div>

This branch contains **1.0.0-rc.2**, a [pre-release](https://github.com/TJY723/Anima/releases/tag/v1.0.0-rc.2). Use the matching SHA-256 files. The latest public installer may be an earlier version. The interface and most of the documentation are currently in Chinese.

The optional `Anima-Preview-x64.exe` runs a separate trial profile. Try a private chat and a group recall during setup. Client discovery and automatic configuration are disabled. Trial records persist across launches of this version, while API keys stay in memory only.

## Choose where to run it

- **Windows** includes a self-contained installer and a separate preview. Use the regular installer to connect clients.
- **[Single-owner server](docs/product/server.md)** uses Docker Compose. Choose the offline Linux x86-64 archive or build from source. Run `sh deploy/start-server.sh` in the extracted folder. The service publishes on loopback by default. Use an SSH tunnel or a trusted HTTPS proxy and a one-time pairing code. Desktop and server libraries do not sync automatically.
- **[AstrBot plugin](docs/adapters/astrbot.md)** works with either a regular desktop instance or the server. Install the dedicated plugin ZIP and pair a verified sender with a specific character and bot. Start with read-only access. Obtain consent before recording. Direct text messages only, with simulated QQ and WeChat events tested on an isolated AstrBot 4.29.4 host. The plugin has not been submitted to the marketplace.

## Try one memory

The Windows x64 installer bundles its own runtime. It runs as the current user on Windows 10 or 11 with .NET Framework 4.8. The installer is unsigned. Check the release source and corresponding SHA-256 before running it.

1. Open Anima. Keep the default name, then save a sentence under **关于我** (About me), such as “Please show me an example before explaining the theory.”
2. Choose a trusted local client such as Codex or Claude Code. Select **连接并共享** to connect it and grant read access to About me. **仅连接** leaves that permission off. Both choices write client configuration and keep an adjacent backup of an existing file.
3. Restart the client and open a new conversation. Ask it to **call Anima's `recall_memory` and report the learning preferences it actually found**. The last setup screen distinguishes configuration, connection and retrieval.

For browser chat, review a selection under **在 ChatGPT 等网页使用** and paste the text yourself. This creates a one-time copy. Manual entry and local search require no model key.

![A fictional sound map project, the current stage and the next handoff](docs/design/project-handoff.png)

## What persists

- **Personal memory.** Each persona can have its own impression of a person, grounded in saved private exchanges. Inspect the evidence, correct individual conclusions or pause observation. [Conversation settings](docs/design/conversation-style.png) adapt to the current request. The host model chooses the final words.
- **Work in progress.** A project has a sequence of stages, task progress, dates, requirements and a versioned handoff. An authorized client can read the latest state and propose an update against its current revision. A stale update is rejected. Code and files remain in their working directories.
- **Boundaries.** About me, private spaces, projects and knowledge collections have separate grants. Revoke a client to stop future reads. Imported transcripts, data in backups and content already sent to a client require separate care. Optional cloud processing sends relevant text to the chosen provider and may incur charges.

Before upgrading, download a full backup under **更多 → 模型与备份设置**. Backups contain private data and are unencrypted. The desktop app keeps a local recovery point before upgrading an existing database. Reauthorize legacy connections. After a restore, reconnect clients, review model settings and re-enter provider keys.

<a id="source"></a>

## Run from source

With Python 3.11+, [uv](https://docs.astral.sh/uv/) and [Node.js](https://nodejs.org/) 24, run the following in the repository root.

```sh
uv sync --locked --extra server
npm --prefix webui ci
npm --prefix webui run build
uv run --locked --extra server anima serve --open --preview --port 18731 --data-dir ./data/preview
```

Use both `--preview` and a separate data directory. Running with `--data-dir` alone still allows client configuration. Press Enter in the running server terminal to open a fresh management session.

## Check the claims

```sh
uv run --locked --extra server pytest -q
node --test webui/tests/*.mjs
npm --prefix webui run typecheck
uv run --locked --extra server python benchmarks/recall_quality.py --size 10000 --repeat 3
uv run --locked --extra server python benchmarks/chat_quality.py
```

In the included 10,000-record fixture, local lexical search ranked the expected memory first on 30 of 32 author-written queries. Both paraphrases without overlapping terms missed. The conversation suite replays annotated responses by default. It measures how Anima handles structured output and continuity across restarts. Live model quality requires a separate evaluation.

[Architecture and MCP](docs/architecture/current.md) · [Verification notes](docs/development/verification/1.0-rc2.md) · [Privacy](docs/security/principles.md) · [Third-party notices](NOTICE.md)
