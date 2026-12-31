<div align="center">

<img src="webui/public/anima.svg" width="72" alt="Anima flame">

# Anima

**Different vessels, one soul.**

An AI companion of your own, with a personality, moods and a memory of what you have been through.<br>
Talk on QQ today and work in Codex tomorrow. It is the same companion.<br>
Switch AI halfway through a project, and the next one picks up where the last one stopped.

[**Download for Windows**](https://github.com/TJY723/Anima/releases/latest/download/Anima-Setup-x64.exe) · [All downloads](https://github.com/TJY723/Anima/releases/latest) · [Report a problem](https://github.com/TJY723/Anima/issues/new/choose) · [中文](README.md)

<sub>Windows 10 / 11 x64 · No administrator rights · Free and open source · Memories stay on your computer</sub>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/design/1.5/resume-dark.png">
  <img src="docs/design/1.5/resume.png" alt="The companion's home shows a photography topic from QQ, the current mood and progress on a video project">
</picture>

<div align="center"><sub>The companions and stories in the pictures are invented. A new library starts empty.</sub></div>

## Pick up a conversation

Ask for three ideas in a private QQ chat. Come back to the web app, choose the third one and [see the exact option used](docs/design/1.5/handoff.png). This requires an explicit opt-in for your own paired account. The temporary options expire within two hours and disappear when you clear them, disable the feature or restart the service. [Setup and permissions](docs/adapters/astrbot.md#handoff)

Open the sources under a reply to [correct a date](docs/design/1.5/edit.png) or leave a memory out of one new answer. Asking for a new answer calls the model again.

## Switch AI, keep going

Moving from Codex to Claude Code halfway usually means explaining the project again. With the project in Anima, "carry on" is enough.

- **It reads first.** The next assistant looks up the requirements, what has been done and the next step by itself.
- **It writes back after each step.** Anima shows how far the work has come and who changed it in which app. Every version is kept.
- **You decide who may read or write.** Access is given per project. When two write at once, the later one has to read the newest version first.

<img src="docs/design/project-handoff.png" alt="An invented sound map project: you set the requirements, Codex brought it to 40%, Claude Code to 65%, with requirements, handover notes and the next step below">

Create a project and a task under **项目** (Projects), choose **可以更新** (may update) under **协作权限** (Access), and connect both apps. Progress and notes are handed over. Your code stays in your own folder.

## An early version

1.5.0 is a public beta. [Back up your library](docs/product/quick-start.md#upgrade) before upgrading. The new conversation handoff was tested with simulated QQ traffic and a local model stub. Live QQ responses still need verification. Please [tell us](https://github.com/TJY723/Anima/issues/new/choose) when something goes wrong, without sharing real conversations or keys.

Not yet tested enough: the individual model services, longer handovers on larger projects (so far one real run, a small web page from Codex to Claude Code), cloud voices, the microphone, QQ groups, delivery of proactive messages and reminders to QQ and WeChat, voice messages and stickers on QQ, connecting DeepSeek Harness on a real phone, and running for many days. The interface and most of the documentation are in Chinese.

## What it does

- **Remembers.** What you talked about, promised and marked as important forms one timeline. Every memory links back to the words it came from, and one click corrects it.
- **Says when it does not remember.** Asked about something it never noted, it says so instead of playing along, and one click adds it. A model can still slip, so each reply names the memory it recalled.
- **Reminds you.** Say "remind me to pay the rent at three tomorrow" in a chat. The reminder comes where you asked for it.
- **Has a character.** You decide its personality, phrases and what it calls you. Common AI phrasing can be switched off one habit at a time. Its mood changes with your conversations, and you can see what brought you closer.
- **Listens, sees and draws.** Hear replies, send photos, or ask for a drawing. It can send voice messages in private QQ chats, and stickers from pictures you gave it. Voices can come from Windows or a cloud service.
- **Brings company.** Two to four companions can sit at one table with you and answer each other.
- **Has a life of its own.** Daily routine, diary, proactive messages and a small world between companions, all off by default. It knows Chinese holidays and solar terms, and the weather of a city you choose.
- **Moves in from elsewhere.** Import SillyTavern character cards (PNG or JSON) and chat history from ChatGPT and others. Scripts in a card are never run.

<table>
<tr>
<td width="50%"><img src="docs/design/1.5/talk.png" alt="A reply based on the third option from a private QQ conversation"></td>
<td width="50%"><img src="docs/design/days.png" alt="Shared time, with things to keep, reminders and dates beside it"></td>
</tr>
<tr>
<td width="50%"><img src="docs/design/together.png" alt="Two companions at one table, disagreeing"></td>
<td width="50%"><img src="docs/design/conversation-style.png" alt="How a companion speaks: tone, names and length, to choose or to write"></td>
</tr>
</table>

## Get started

1. **Install.** Run `Anima-Setup-x64.exe`. Your browser opens by itself. The installer is not code-signed, so Windows warns about an unknown publisher. Download it only from [this repository's releases](https://github.com/TJY723/Anima/releases/latest) and check the matching `.sha256` if in doubt.
2. **Connect a model.** Choose a service and paste your own key. Anima tries it on the spot. The service charges you, and some offer free models or a free allowance. Writing and searching memories works without a key.
3. **Meet your companion.** Give it a name and a few lines of character, or bring a character card.

To look around first, use the [trial](https://github.com/TJY723/Anima/releases/latest/download/Anima-Preview-x64.exe). It keeps its data separate and leaves your other apps alone.

## Take it with you

| Where | How |
| --- | --- |
| Codex, Claude Code, Antigravity, Cursor | Choose **带 TA 过去** under **连接应用** (Connections), restart the app and open a new conversation |
| QQ and WeChat | Through the [AstrBot plugin](docs/adapters/astrbot.md) |
| DeepSeek Harness | Through the [Anima 记忆 plugin](docs/adapters/dsh.md), also on Android phones by scanning a code |
| ChatGPT and other websites | Pick memories and copy them over |
| Your own Linux server | [Docker Compose packages](docs/product/server.md) for one owner |

## Your memories are yours

- They are stored on your computer or server. There is no Anima account and nothing is uploaded to us.
- When you use a cloud model, the content it needs goes to the service you chose. Each request is logged.
- Every app gets its own permissions, and private conversations stay out of group chats.
- A backup is made every day. You can also download a full one at any time. Backups are not encrypted, so keep them somewhere safe.

[Privacy in detail](docs/security/principles.md) · [Report a vulnerability privately](SECURITY.md)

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

## Development

```sh
uv run --locked --extra server pytest -q
node --test webui/tests/*.mjs
npm --prefix webui run typecheck
uv run --locked --extra server python benchmarks/recall_quality.py --size 10000 --repeat 3
uv run --locked --extra server python benchmarks/chat_quality.py
```

In the included 10,000-record fixture, local lexical search ranked the expected memory first on 30 of 32 author-written queries. Both paraphrases without overlapping terms missed. The conversation suite replays annotated responses by default. It measures how Anima handles structured output and continuity across restarts. Live model quality requires a separate evaluation.

[Architecture and MCP](docs/architecture/current.md) · [Changelog](CHANGELOG.md) · [1.1.0 verification](docs/development/verification/1.1.0.md) · [RC2 notes](docs/development/verification/1.0-rc2.md) · [Privacy](docs/security/principles.md) · [Third-party notices](NOTICE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
