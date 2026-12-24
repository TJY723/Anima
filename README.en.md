<div align="center">

<img src="webui/public/anima.svg" width="68" alt="Anima flame">

# Anima

**Different vessels, one soul.**

Keep memories on your computer or private server and pick up work in another AI client.

[中文](README.md) · [Latest public release](https://github.com/TJY723/Anima/releases/latest) · [Source setup](#source) · [Apache-2.0](LICENSE)

</div>

> **1.3.0 public beta.** Ready for daily use, and problems are still possible. The installer is unsigned, so Windows will warn about an unknown publisher. Check the matching `.sha256` file before running it, and [back up an existing library](docs/product/quick-start.md#upgrade) before upgrading. The [release list](https://github.com/TJY723/Anima/releases) shows what has been published. Please [report problems](https://github.com/TJY723/Anima/issues) without real conversations or keys.

The UI and most documentation are in Chinese.

The optional `Anima-Preview-x64.exe` runs a separate trial profile. Try a private chat and a group recall during setup. Client discovery and automatic configuration are disabled. Trial records persist across launches of this version, while API keys stay in memory only.

## Choose where to run it

- **[Run at sign-in](docs/product/quick-start.md#startup)** is optional and off by default. In the installed Windows app, open **系统设置 → 常规与外观** (Settings, bottom left) or use the tray. Enabling it starts Anima quietly for the current user. Turn off quiet launch to open the page at sign-in. Manual launches still open the page.
- **[DeepSeek Harness](docs/adapters/dsh.md)** can use a workspace note on its own. In the web UI, add the absolute path of `dsh-anima-memory-1.3.0.tgz` under Plugins. Enable it, refresh if prompted and open Anima 记忆. Both Windows and server distributions include the same plugin. For a shared library, use a five-minute invitation from Anima. Start read-only. Choose memory-only mode to keep another persona plugin or bring the character and its relationship history. Grant access to About me or opt in to writing separately.
- **Windows** includes a self-contained installer and a separate preview. Use the regular installer to connect clients.
- **[Single-owner server](docs/product/server.md)** uses Docker Compose. Choose the offline Linux x86-64 archive or build from source. Run `sh deploy/start-server.sh` in the extracted folder. The service publishes on loopback by default. Use an SSH tunnel or a trusted HTTPS proxy and a one-time pairing code. Desktop and server libraries do not sync automatically.
- **[AstrBot plugin](docs/adapters/astrbot.md)** works with either a regular desktop instance or the server. Install the dedicated plugin ZIP and pair a verified sender with a specific character and bot. Start with read-only access. Obtain consent before recording. Direct text messages only, with simulated QQ and WeChat events tested on an isolated AstrBot 4.29.4 host. The plugin has not been submitted to the marketplace.

## Try one memory

The Windows x64 installer bundles its own runtime. It runs as the current user on Windows 10 or 11 with .NET Framework 4.8. The installer is unsigned. Check the release source and corresponding SHA-256 before running it.

1. Open Anima and keep the default name. Pick a model service and paste its key. Anima tries the key on the spot and keeps it only if it works. You can also choose **以后再接** (later). Then save a sentence under **关于我** (About me), such as “Please show me an example before explaining the theory.”
2. Choose a trusted local client such as Codex or Claude Code. Select **带 TA 过去** to bring your companion there with its personality and memories. Tick **也能读「关于我」** to let it read About me as well. This writes client configuration and keeps an adjacent backup of an existing file.
3. Restart the client and open a new conversation. Ask it to **call Anima's `recall_memory` and report the learning preferences it actually found**. The last setup screen distinguishes configuration, connection and retrieval.

For browser chat, review a selection under **在 ChatGPT 等网页使用** and paste the text yourself. This creates a one-time copy. Manual entry and local search require no model key.

![A companion's home page with the current mood, shared time, lasting memories and coming dates. Fictional data](docs/design/personal-home.png)

![A fictional sound map project, the current stage and the next handoff](docs/design/project-handoff.png)

## What persists

- **One companion everywhere.** A companion has a mood, a character and a voice, and lives through things with you. The home page shows shared time by date, memories that never fade and the days to come. Several companions can talk at one table. QQ, Codex and the other apps are places the same companion goes to.
- **Bring somebody along.** SillyTavern character cards (PNG or JSON) become companions with their greeting, sample dialogue, world book and picture. Scripts in a card are never run.
- **Personal memory.** Each persona can have its own impression of a person, grounded in saved private exchanges. Inspect the evidence, correct individual conclusions or pause observation. [Conversation settings](docs/design/conversation-style.png) adapt to the current request. The host model chooses the final words.
- **Relationship history.** A concern can fade, a missed commitment can remain unresolved and an apology can precede reconciliation. Review the evidence and [correct or ignore an interpretation](docs/design/1.1/journal.png). Only a completed, authorized exchange can update this history through DSH. A read-only link can still send your query to Anima and put returned notes in the host model context.
- **Work in progress.** A project has a sequence of stages, task progress, dates, requirements and a versioned handoff. An authorized client can read the latest state and propose an update against its current revision. A stale update is rejected. Code and files remain in their working directories.
- **Boundaries.** About me, private spaces, projects and knowledge collections have separate grants. Revoke a client to stop future reads. Imported transcripts, data in backups and content already sent to a client require separate care. Optional cloud processing sends relevant text to the chosen provider and may incur charges.

Before upgrading, download a full backup under **系统设置 → 备份与用量**. Backups contain private data and are unencrypted. The desktop app keeps a local recovery point before upgrading an existing database. Reauthorize legacy connections. After a restore, reconnect clients, review model settings and re-enter provider keys.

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

[Architecture and MCP](docs/architecture/current.md) · [Changelog](CHANGELOG.md) · [1.1.0 verification](docs/development/verification/1.1.0.md) · [RC2 notes](docs/development/verification/1.0-rc2.md) · [Privacy](docs/security/principles.md) · [Third-party notices](NOTICE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
