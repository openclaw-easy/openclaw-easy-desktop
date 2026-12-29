<p align="center">
  <img src="docs/images/icon.png" alt="OpenClaw Easy" width="120" />
</p>

<h1 align="center">OpenClaw Easy</h1>

<p align="center">
  <strong>The OpenClaw desktop app. Put an AI assistant on WhatsApp, Telegram, Discord and more —<br />without a terminal, a server, or a config file. Runs a local model for free, or uses an account or API key you already have.</strong>
</p>

<p align="center">
  <a href="https://openclaw-easy.com"><img src="https://img.shields.io/badge/%E2%AC%87%EF%B8%8F_Download_for_macOS_%7C_Windows-00C853?style=for-the-badge&logoColor=white" alt="Download" /></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License" /></a>
  <a href="https://github.com/openclaw-easy/openclaw-easy-desktop/stargazers"><img src="https://img.shields.io/github/stars/openclaw-easy/openclaw-easy-desktop?style=flat&color=yellow" alt="Stars" /></a>
  <a href="https://github.com/openclaw-easy/openclaw-easy-desktop/actions/workflows/ci.yml"><img src="https://github.com/openclaw-easy/openclaw-easy-desktop/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="Platform" />
  <img src="https://img.shields.io/badge/telemetry-none-success" alt="No telemetry" />
</p>

<p align="center">
  <a href="https://openclaw-easy.com">Download</a> &bull;
  <a href="#60-second-start">Quick start</a> &bull;
  <a href="#build-from-source">Build from source</a> &bull;
  <a href="docs/ARCHITECTURE.md">Architecture</a> &bull;
  <a href="https://docs.openclaw.ai">OpenClaw docs</a>
</p>

---

<p align="center">
  <img src="docs/images/screenshot-dashboard.png" alt="The home page of OpenClaw Easy" width="820" />
</p>

---

## What this is

[OpenClaw](https://github.com/openclaw/openclaw) is an open-source AI agent platform that connects
a model to your messaging apps. It is excellent, and it expects you to be comfortable with a
terminal, a config file and a long-running gateway process.

**OpenClaw Easy** is that same engine wrapped in a desktop app. You install it like any other
program, choose an AI — a model that runs on your machine, or an account or key you already have —
scan a QR code, and your messaging apps have an AI assistant. The OpenClaw core ships inside the
app; you do not install it yourself.

This repository is the source of that app, and it is the build you can read: no account with us, no
telemetry. See [What's in this repo](#whats-in-this-repo) for how it relates to
the installers on the website.

## 60-second start

1. **[Download](https://openclaw-easy.com)** the macOS `.dmg` or the Windows `.exe`. On a Mac you
   need macOS 13.5 or newer.
2. **Open it.** The *Home* page leads you through the next steps.
3. **Choose your AI** on the page *AI provider*: **an account you already have** (ChatGPT,
   OpenRouter, Grok or GitHub Copilot), **your own API key**, or **a model on this computer** with
   Ollama, with no key and no bill.
4. **Start the assistant** and try it in the built-in chat.
5. **Connect a chat app.** WhatsApp and WeChat pair by scanning a QR code with your phone; Telegram,
   Discord, Slack, Feishu and LINE take values you copy from their developer pages.

If you link your own WhatsApp number, write to yourself and the assistant answers. A new bot answers
only people you approve: send it a message, then approve yourself on the page *Who can write*.

## Chat apps

Set up from inside the app:

<p>
  <img src="https://img.shields.io/badge/WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="WhatsApp" />
  <img src="https://img.shields.io/badge/Telegram-2CA5E0?style=for-the-badge&logo=telegram&logoColor=white" alt="Telegram" />
  <img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord" />
  <img src="https://img.shields.io/badge/Slack-4A154B?style=for-the-badge&logo=slack&logoColor=white" alt="Slack" />
  <img src="https://img.shields.io/badge/WeChat-07C160?style=for-the-badge&logo=wechat&logoColor=white" alt="WeChat" />
  <img src="https://img.shields.io/badge/Feishu-3370FF?style=for-the-badge&logo=bytedance&logoColor=white" alt="Feishu" />
  <img src="https://img.shields.io/badge/LINE-00C300?style=for-the-badge&logo=line&logoColor=white" alt="LINE" />
</p>

LINE is the only one that also needs a public web address for your computer.

The bundled OpenClaw core supports many more chat apps than the app has a setup page for. Those
are reachable by editing `~/.openclaw/openclaw.json` directly — see the
[OpenClaw docs](https://docs.openclaw.ai).

## AI models

Three ways, chosen on the page *AI provider*. The app selects none of them for you.

### On this computer — free, no key

The app uses [Ollama](https://ollama.com). If it is missing, the page *Local models* opens Ollama's
download page and notices when the installation is done. It then suggests Qwen and Gemma models that
fit the memory of your computer and downloads the one you choose. You can also type the name of any
other model from ollama.com; take one marked "tools", or the assistant can only talk.

### An account you already have

Sign in with ChatGPT, OpenRouter, Grok (xAI) or GitHub Copilot in your browser. You need no key.

### Your own API key

You pay the provider directly.

| Provider | Models you can pick |
| --- | --- |
| **Google** | Gemini 3.8 Flash, Gemini Carbon, Gemini Neon, Gemini Helium, Gemini 3.5 Flash-Lite |
| **OpenAI** | GPT-6.2 Sol, GPT-6.3 Astra, GPT-6.1 Terra, GPT-6 Luna |
| **OpenRouter** | Claude Opus 5.6 / Sonnet 5.6 / Haiku 5.5 / Fable 5.2, GPT-6, Gemini, Grok 4.7, DeepSeek V4.1 Flash, Qwen4 Max, Kimi K3.1 Pro, GLM 5.4, Mistral Large 4 |
| **xAI** | Grok 4.7, Grok 4.3 |
| **Venice AI** | GLM 5.2, Grok 4.5, Qwen 3.7 Plus and Max, Claude Opus 5, GPT-5.6 Sol, Kimi K2.6, Gemma 4 31B, and more |

The lists are in [`providerModels.ts`](apps/desktop/src/shared/providerModels.ts). You can also type
the name of another model. A direct Anthropic key is not offered; Claude is available through
OpenRouter.

## What you get

| | | |
|---|---|---|
| :zap: | **No setup** | No terminal, no config file, no separate OpenClaw install. The engine is bundled. |
| :house: | **Local models** | Run Qwen, Gemma and others on your own machine with Ollama — free, no API key. |
| :iphone: | **WhatsApp by QR** | Scan once from your phone. No bot token, no webhook, no public URL. |
| :bust_in_silhouette: | **Who can write** | New bots answer only people you approve. |
| :robot: | **Multiple agents** | Create agents with their own models and choose which chats they answer. |
| :jigsaw: | **Skills & plugins** | Browse and install skills from ClawHub inside the app. |
| :alarm_clock: | **Automations** | Let the assistant do things on a schedule. |
| :brain: | **Memory** | Read, search, change and delete what the assistant remembers. |
| :electric_plug: | **Connected apps** | Notion, Todoist, Airtable, Jira and Confluence, Linear, monday.com. |
| :shield: | **Permissions** | Decide what the assistant may do on your computer. |
| :speech_balloon: | **Built-in chat** | Talk to your assistant in the app, without any chat app. |
| :microphone: | **Voice input** | Speech to text on your computer with Whisper, or with OpenAI or Google. |
| :globe_with_meridians: | **6 languages** | English, Deutsch, Español, 日本語, Português, 中文. |
| :stethoscope: | **Doctor** | Checks your setup and repairs what is broken. |

## Privacy

This is the part worth being precise about, so here is exactly what the app does and does not do
when you build it from this repository.

The installers on [openclaw-easy.com](https://openclaw-easy.com) contain two more things: an optional
hosted AI, which needs an account with us, and usage data, which they send only if you say yes. The
[privacy policy](https://openclaw-easy.com/privacy.html) describes both.

- **No account with us.** There is no sign-up. Nothing identifies you to us.
- **No telemetry.** [`telemetry-manager.ts`](apps/desktop/src/main/managers/telemetry-manager.ts)
  is a no-op in this build — the collection code is not disabled by a flag, it is absent.
- **Your keys stay local.** Configuration lives in `~/.openclaw/` and `~/.openclaw-easy/` on your
  own machine.
- **With a model on this computer, your conversations are not sent to an AI provider**, unless you
  gave the app a key or an account that it also uses for something else, such as a backup model,
  speech or searching the memory. What you write in a chat app still goes through that chat app.
- **With any other model, they go to the provider you chose.** There is no server of ours in the
  path.
- **Updates are your decision.** The app asks this repository's GitHub Releases for a newer version.
  It downloads and installs one only when you say so, and you can switch the automatic check off in
  *Settings*.
- **Other connections come from what you use.** Examples are the first start, which downloads the
  packages OpenClaw needs, and the pages for skills, plugins, connected apps and chat apps.

## What's in this repo

```
openclaw-easy-desktop/
├── apps/desktop/        # the Electron app — main, preload, React renderer
├── openclaw/            # the OpenClaw core, vendored (MIT, OpenClaw Foundation)
└── docs/                # architecture notes and images
```

Two things to know before you dig in:

**`openclaw/` is upstream code.** It is a vendored copy of
[openclaw/openclaw](https://github.com/openclaw/openclaw), refreshed wholesale when we sync. Fixes
belong upstream, not here — a patch to `openclaw/` is overwritten by the next sync.

**Installers come from elsewhere.** This repo builds and tests the app, but the release
pipeline that publishes to [openclaw-easy.com](https://openclaw-easy.com) lives in a private
repository, along with an optional hosted-AI offer. The parts of the app that belong to that offer are left out
here.

Architecture in more depth: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Build from source

Requires **Node 24.16 or newer in the 24 series, or 26.1 and newer** (Node 25 is not supported) and
**pnpm 12**.

```bash
git clone https://github.com/openclaw-easy/openclaw-easy-desktop.git
cd openclaw-easy-desktop

pnpm install     # installs the app and the vendored core
pnpm dev         # launch the app in development mode
```

Other commands, all from the repo root:

```bash
pnpm build       # build the desktop app
pnpm test        # run the unit suite (1,322 tests) once and exit
pnpm test:e2e    # Playwright end-to-end suite
pnpm package     # build a macOS installer into apps/desktop/dist-installers/
```

`pnpm package` targets macOS. For Windows, run
`pnpm --filter ./apps/desktop exec electron-builder --win` on a Windows machine.

An installer you build here is **not code-signed** — `apps/desktop/electron-builder.yml` ships
`identity: null` and `notarize: false`, and there is no Windows certificate configured. Expect
macOS Gatekeeper to ask for confirmation and Windows SmartScreen to show a "more info" prompt on
first launch. Set your own signing identity there if you need signed builds.

> **One known rough edge:** `pnpm build` *inside* `openclaw/` does not work in this layout. The
> vendored core resolves its UI dependencies against its own directory, while pnpm hoists them to
> the repository root, so the core's bundle step cannot find them. The desktop build and the unit
> tests do not need it: `pnpm build` builds only the core's web page, the *Advanced dashboard*, and
> CI does no more than that. But `pnpm dev` can start an assistant only if `openclaw` is installed
> on your computer, or if you have a built `openclaw/dist/` from elsewhere.

## Tech stack

<p>
  <img src="https://img.shields.io/badge/Electron_45-9feaf9?style=flat-square&logo=electron&logoColor=black" alt="Electron" />
  <img src="https://img.shields.io/badge/React_18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript_5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_3-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Zustand_5-443E38?style=flat-square" alt="Zustand" />
  <img src="https://img.shields.io/badge/Vite_5-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white" alt="Vitest" />
  <img src="https://img.shields.io/badge/Playwright-2EAD33?style=flat-square&logo=playwright&logoColor=white" alt="Playwright" />
  <img src="https://img.shields.io/badge/pnpm_12-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm" />
</p>

## Contributing

Issues and pull requests are welcome — bug reports with reproduction steps are especially
valuable, since most of what breaks here is platform-specific and hard to see from one machine.
**[CONTRIBUTING.md](CONTRIBUTING.md)** covers the setup, where each kind of code lives, and what a
reviewable PR looks like.

Found a security issue? Please read **[SECURITY.md](SECURITY.md)** first — don't open a public
issue for it.

## License

Apache-2.0 — see [LICENSE](LICENSE). The vendored OpenClaw core under `openclaw/` is MIT,
copyright the OpenClaw Foundation; its notice is at [`openclaw/LICENSE`](openclaw/LICENSE).

---

<p align="center">
  <a href="https://star-history.com/#openclaw-easy/openclaw-easy-desktop&Date"><img src="https://api.star-history.com/svg?repos=openclaw-easy/openclaw-easy-desktop&type=Date" alt="Star history" width="600" /></a>
</p>

<p align="center">
  <sub>Built on <a href="https://github.com/openclaw/openclaw">OpenClaw</a> by the <a href="https://github.com/openclaw-easy">OpenClaw Easy</a> team.</sub>
</p>

<p align="center">
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives" height="12" /></a>
</p>
