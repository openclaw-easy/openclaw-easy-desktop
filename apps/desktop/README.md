# OpenClaw Easy, the desktop app

An Electron app that installs, configures, starts and repairs OpenClaw. What it does for users is in
the [main README](../../README.md), how it works in the [architecture notes](../../docs/ARCHITECTURE.md).

## Pages

| Group | Pages |
| --- | --- |
| (first) | Home, Chat, Conversations, Automations |
| Chat apps | Add chat app, Who can write, and one page for each connected chat app |
| Assistant | AI provider, Skills, Memory, Connected apps, Browser, Permissions |
| More | Agents, Files, Local models, Plugins, Activity, Doctor |
| (last) | Settings |

The list is in `src/renderer/components/dashboard/sidebarNav.ts`. Rules for how pages look and read
are in [`src/renderer/DESIGN.md`](src/renderer/DESIGN.md).

## Folders

| Folder | Content |
| --- | --- |
| `src/main/` | Electron main process: files, programs, settings |
| `src/preload/` | The bridge between main process and window |
| `src/renderer/` | The window (React, Zustand, Tailwind) |
| `src/shared/` | Types and rules that main process and window share |
| `e2e/` | Playwright tests of the built app, in a temporary home folder |
| `scripts/` | Preparing and checking the installers |

## Development

Node and pnpm versions are in the [main README](../../README.md#build-from-source). In this folder:

```bash
pnpm dev                         # the app with hot reload
pnpm build                       # build into out/
pnpm test                        # unit tests
pnpm test:e2e                    # end-to-end tests, after pnpm build
```

`pnpm dev` starts the `openclaw` that is installed on your computer, or else `openclaw/dist/` of this
repository if somebody has built it.

## When something does not work

1. Open the page **Doctor** and choose **Check now**, then **Repair** if it finds a problem. Repair
   saves a copy of your data first.
2. The page **Activity** shows what the assistant did, with a filter for problems.
3. If a new bot does not answer you, look at **Who can write**: a new bot answers only people you
   approve.
