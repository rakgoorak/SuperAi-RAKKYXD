# Changelog

All notable changes to SuperAi & RAKKYXD are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

Full release notes, including Thai descriptions, live in [docs/RELEASE.md](docs/RELEASE.md).

## [Unreleased]

### Fixed
- A UI update between releases goes out only while the server, the desktop code and the dependencies are the ones of that release. Installed apps keep those, so a new screen could end up on an older server (`.github/workflows/client-ota.yml`, `scripts/client-ota-check.mjs`).

## [1.3.7] - 2026-12-25

### Added
- Custom providers, OpenRouter, DeepSeek and Groq can be chosen for a new chat in the AI menu under the message box and on the start page, with their model next to it. They could only be opened from "Open several chats" (`packages/studio/client/src/components/QuickChatControls.tsx`, `WorkspaceWelcome.tsx`).
- Quitting asks first while an AI is still working (`packages/desktop/exit-guard.mjs`).
- Pictures and PDFs can be attached in API chats, and for API models in Multi-AI Chat and AI team. A picture goes to models that can see it, a PDF as its text. A model that sees no pictures says so, and an older picture does not stop the chat (`packages/studio/server/ApiAttachments.ts`, `ApiConversation.ts`, `packages/core/src/providers/OpenAiCompatibleProvider.ts`).
- The file explorer works from the keyboard and lists the whole project instead of the first 60 files (`packages/studio/client/src/components/FileExplorerPanel.tsx`).
- The test-and-fix dialog has a Stop button and starts only when asked (`packages/studio/client/src/components/SelfHealingModal.tsx`).

### Changed
- API chats say why a request failed, in the provider's own words: wrong key, no credit, no such model, or not reachable. Models that cannot use tools answer with text instead of failing, and a model's thinking no longer runs into its answer (`packages/studio/server/ApiConversation.ts`, `packages/core/src/providers/OpenAiCompatibleProvider.ts`).
- Cross-review and test-and-fix use the chat's own model, effort and permission.
- The Test button of a custom provider asks its model a short question, because many of these services have no list of models (`packages/studio/server/CloudKeys.ts`).

### Fixed
- Work is no longer lost: merging or deleting a worktree with uncommitted files is refused or asks first, a file changed by the AI while it is open is not overwritten, queued messages survive a restart, and damaged data files are restored from the previous copy (`GitWorktrees.ts`, `ProjectChanges.ts`, `CliChat.ts`, `SafeFile.ts` in `packages/studio/server`).
- Rewinding files gives them back with the line endings they had, and files kept by Git LFS as they were (`packages/studio/server/Checkpoints.ts`).
- A project whose folder was moved or deleted says so. Its chats used to run in another folder (`packages/studio/server/StudioServer.ts`).
- A chat finishes when its AI does, even if a program the AI started is still running (`packages/studio/server/ProcessEnd.ts`).
- MCP servers are written in the format each CLI reads, and can be switched off for Claude Code (`packages/studio/server/McpManager.ts`).
- The app's window reloads after a crash instead of staying blank (`packages/desktop/app.mjs`).
- Typing in a newly opened chat no longer goes to the terminal hidden under it, and Ctrl+F works there at once (`packages/studio/client/src/components/TerminalPane.tsx`).
- In multi-AI chats and AI team, text typed while the previous message is still being sent is kept (`packages/studio/client/src/App.tsx`).
- The first-launch question about counting users no longer covers Connect AI and Settings (`packages/studio/client/src/index.css`).
- The Windows installer finds an earlier install in a folder with a Thai name, and no longer leaves its unpacked files behind when Windows still holds one of them (`packages/desktop/installer/installer-main.mjs`, `installer/windows/installer.nsi`).
- A release that should be signed but cannot be stops the build instead of going out unsigned. Certificates from a card, USB key or cloud work too (`scripts/sign-windows.mjs`).
- A failed background check of the OpenCode models no longer shows an error nobody asked for (`packages/studio/client/src/App.tsx`).
- API chats appear in the chat history, and a summary by an API provider in a multi-AI chat works (`HistoryPanel.tsx`, `ChatPanel.tsx` in `packages/studio/client/src/components`).

### Security
- Only the app's own window can use its local server, with a new key at every start. Other programs and pages on the computer, and the browser the AI controls, are refused (`packages/studio/server/StudioServer.ts`, `packages/desktop/app.mjs`).
- The built-in tools of API chats stay in the project folder, links included (`packages/core/src/tools/FileTools.ts`).
- Read-only chats get only the browser tools that look. In chats that ask first, running scripts in a page and uploading files ask too, or are left out where the CLI cannot ask (`packages/studio/server/BrowserTools.ts`).
- Opening a project no longer runs programs named in its Git settings, and programs lying in a project are not started in place of Git or Windows' own (`packages/studio/server/SafeGit.ts`, `SystemPrograms.ts`).
- Files on other computers in the network open only after a click, and Git and interface updates are installed only with a matching checksum (`PreviewFiles.ts`, `GitInstaller.ts` in `packages/studio/server`, `packages/desktop/client-updater.mjs`).
- Updated Vite, DOMPurify, cross-spawn, semver, postcss-selector-parser, KaTeX and the packaging tool to versions without known vulnerabilities. `npm audit` reports none.

## [1.3.6] - 2026-12-25

### Fixed
- Custom providers can be added. Their keys could not be saved, because the encrypted key store only accepted OpenRouter, DeepSeek and Groq (`packages/core/src/providers/CredentialStore.ts`, `packages/studio/server/CustomProviders.ts`).

## [1.3.5] - 2026-12-24

### Changed
- Connecting an AI takes one button. It installs what is missing, opens the sign-in page and notices by itself when the sign-in is done. The same list is the first screen of a new install and Settings > Connect AI, which replaces the separate AI Tools and AI Accounts pages. A folder is no longer needed first (`packages/studio/client/src/components/ConnectAi.tsx`, `SetupGuide.tsx`, `packages/studio/server/StudioServer.ts`).
- One look for the whole app, in the logo's colours, with four kinds of button. Toolbar buttons show their names, and the main button starts a new chat (`packages/studio/client/src/design.css`).
- Modes are now called Chat, Multi-AI Chat and AI team, and each AI has the same name on every screen.
- Several chats at once: one bar with "One at a time" and "Side by side" replaces four icons and a list. A chat opens next to another by right-click or by dragging it from the side bar or a tab, and Ctrl+1 to Ctrl+9 jump between chats (`packages/studio/client/src/components/SessionCanvas.tsx`, `RoomMenu.tsx`, `rooms.css`).
- X on a tab or a pane closes a chat from view and keeps it in the side bar. It used to delete the chat. Deleting is now in the "…" menu, with rename, find, export, terminal view and moving.
- "Open several chats" is a list of AIs with a number next to each. The new chats open together, and a set can be saved.
- Adding a project starts with the folder, which also fills in the name.
- The app opens about twice as fast after an install, an update or a restart of the computer: the server now ships as 8 files instead of over 200, and Playwright is loaded when a browser is first used instead of at every start (`scripts/bundle-server.mjs`, `scripts/stage-app.mjs`, `packages/studio/server/ExternalBrowser.ts`, `packages/core/src/providers/BrowserLogin.ts`).

### Added
- Every chat shows what it is doing: the AI is working, it waits for your answer, or it finished while you looked elsewhere. A chat that needs an answer is also called out above the chats. The green dot used to mean only that the program was open (`packages/studio/server/CliChat.ts`, `TerminalSessionManager.ts`, `packages/studio/client/src/roomState.ts`).

### Fixed
- When an account cannot be checked, the app asks before it starts a new sign-in, because that replaces the account already signed in.
- A failed check of the OpenCode models is shown as an error, not with a check mark.
- UI updates between releases install once. They used to fail at the last step, so the app downloaded the same 16 MB at every start and every hour (`packages/desktop/client-updater.mjs`).
- The app only takes a UI update made for its own version, and shows its built-in UI after an app update (`packages/desktop/client-updater.mjs`).
- Forgetting a saved web session works in the installed app, where its module could not be found (`packages/desktop/app.mjs`).

## [1.3.4] - 2026-11-26

### Changed
- English is now the app's first language on new installs and first launch; Thai is second. The Windows and macOS installers no longer follow the computer's language and offer English and Thai only, preserving a Japanese or Chinese choice already made in the app (`packages/desktop/app.mjs`, `packages/desktop/installer/*`, `installer/windows/installer.nsi`, `packages/studio/client/src/i18n.ts`, `packages/studio/server/i18n.ts`).
- Cross-review and self-healing prompts sent to AI agents are written in English and ask the agent to reply in the language the user wrote in, and to check that each review finding is real before changing code (`packages/studio/server/CrossReviewManager.ts`, `packages/studio/server/SelfHealingManager.ts`).

### Fixed
- OpenCode permission refusals are matched by the exact refusal message instead of a Thai prefix (`packages/studio/server/CliChat.ts`).

## [1.3.3] - 2026-11-23

### Added
- Background tasks for Claude chats: the turn Claude Code starts by itself when a background task ends (stream-json `init` between turns) is now shown instead of dropped, with a notice, notification, stop, permission cards and queueing; running tasks from `background_tasks_changed` appear as a strip in the chat (`packages/studio/server/CliChat.ts`, `packages/studio/client/src/components/ChatView.tsx`).

### Fixed
- The idle close of a live Claude no longer kills background tasks that are still running (`packages/studio/server/CliChat.ts`).

## [1.3.2] - 2026-11-23

### Added
- `@room` handoff: the composer's `@` menu lists other chat rooms above project files; picking one sends the receiving AI a bounded summary of that room (requests, final answers, edited files, task list, folder) so work can continue across providers (`packages/studio/server/Handoff.ts`, `packages/studio/client/src/components/MentionMenu.tsx`, `packages/studio/client/src/handoffUtils.ts`).

## [1.3.1] - 2026-11-23

### Fixed
- Clicking a session under another folder in the sidebar or command palette now switches to that folder and opens the session in one click (`packages/studio/client/src/App.tsx`).
- The Claude model list no longer repeats each model as both an alias and a full ID, replaces the outdated `claude-fable-5-1` with `claude-fable-5-2`, and shows Claude Desktop-style names (`packages/studio/server/Providers.ts`, `packages/studio/client/src/components/ModelCombo.tsx`).

### Changed
- Conversations started by typing a first message now default to the "Auto" permission instead of "Read only" (`packages/studio/client/src/App.tsx`).

## [1.3.0] - 2026-11-19

### Changed
- Streamlined Computer Use to a single switch in Settings > AI control: once enabled, AI agents can click, type, edit, and work directly across regular apps (including Microsoft Edge, Chrome, terminals, and code editors) without repetitive per-app approval popups (`packages/desktop/computer-control.mjs`, `packages/studio/client/src/components/ComputerUsePanel.tsx`).
- Sensitive apps and pages (password managers, crypto wallets, and banking) still prompt the user in an Allow / Deny confirmation window before acting; password input fields and SuperAi's own window remain protected.

### Fixed
- Prevented `computer_focus_window` from un-maximizing already maximized windows when bringing them to the front (`packages/desktop/computer-control.mjs`).
- Prevented `ClientBundleUpdater` from shadowing newer built-in UI builds (or dev builds) with older cached OTA client bundles (`packages/desktop/client-updater.mjs`, `packages/desktop/app.mjs`).

## [1.2.9] - 2026-11-19

### Fixed
- Filtered stale trajectory `ERROR_MESSAGE` errors (such as recovered `API error (attempt 1): request failed: stream idle timeout (10m0s): context deadline exceeded`) that Antigravity CLI (`agy`) re-emits on subsequent resumed turns and `/compact` runs (`packages/studio/server/CliChat.ts`).
- Added clear localized guidance (`th`, `en`, `ja`, `zh`) when a genuine `stream idle timeout` / `context deadline exceeded` failure occurs (`packages/studio/server/CliProvider.ts`).

## [1.2.8] - 2026-11-19

### Fixed
- Fixed an Electron main-process crash (`TypeError: Cannot read properties of undefined (reading 'getURL')`) in `BrowserController.state()` when OAuth or sign-in popups close themselves inside the built-in browser panel (`packages/desktop/browser.mjs`).
- Adopted popup windows cleanly without passing `webContents: undefined` to `new WebContentsView(...)`, preserving `window.opener`, `persist:superai-preview` session cookies, and `about:blank` redirects.
- Hardened `browser_click`, `browser_type`, and `browser_press` against mid-action popup switches or self-closing tabs (`packages/desktop/browser-automation.mjs`).

## [1.2.7] - 2026-11-19

### Added
- Antigravity CLI MCP integration for all SuperAi Browser Use and Computer Use tools, plus clearer tool labeling in chat.
- Hidden file input discovery & direct upload in Browser Use (`browser_upload`) and Chrome/Edge DevTools tab attachment.
- Non-blocking asynchronous skill discovery and pre-turn Git checkpoints (`deferCheckpoint` + `AbortSignal`), plus optimistic composer clearing and queue-edit restoration.

### Changed
- Chrome and Edge launched by SuperAi start in the background unless revealed for sign-in; Codex Auto uses native workspace-sandbox review.

## [1.2.6] - 2026-11-18

### Added
- Dynamic Client Assets (OTA): background Web Client Bundle sync via GitHub releases and runtime hot-swap without desktop binary updates.
- Composer image preview: clicking attached image thumbnails in the chat composer opens full-sized zoomable preview lightbox like Claude Desktop.
- Copy image and Save image actions via right-click context menu and viewer controls.
- GitHub Actions workflow for automatic client bundle builds and OTA asset releases (`client-ota.yml`).

### Changed
- Redesigned image preview lightbox with Claude Desktop aesthetic: floating blurred translucent dark backdrop, larger centered view, and click-backdrop-to-dismiss.
- Stabilized chat scrolling: ResizeObserver pins chat to bottom as images render, and session switching seamlessly restores latest message position.

### Fixed
- Fixed Skills panel infinite reload loop caused by 1.8s workspace polling.

## [1.2.5] - 2026-11-18

### Added
- Open a new session without choosing a project folder first (general chat workspace), just like Claude Desktop and Codex Desktop.
- Rewind project files to before any message with checkpoints (#48).
- Review AI edits section by section and keep or undo each hunk (#47).
- Global shortcut for Quick Ask from anywhere on your computer (#46).

### Changed
- Redesigned the left sidebar: primary New Session action at the top, unified search + favorites bar, cleaner session rows without duplicate provider subtitles, and a compact 2-column bottom utility dock.
- Simplified the live chat working indicator to show `กำลังทำงาน` alongside token count and elapsed time without repeating the CLI and model name.
- Improved scrolling performance in long chats by skipping off-screen rendering (#45).

### Fixed
- Opening a 2nd or subsequent session now immediately switches focus to the newly opened session instead of reverting to the first session.

## [1.2.4] - 2026-11-17

### Added
- Full Markdown in chat answers: headings, nested and task lists, tables, code
  coloured by language, math (KaTeX) and Mermaid diagrams.
- Click a file path in an answer to open its folder; `file.ts:42` opens that
  line in Preview.
- The app asks before counting the computer as a user. Nothing is sent and no
  ID exists until the user allows it; saying no deletes the ID.

### Changed
- The message box starts as one line and grows with text and images, like
  Claude Desktop. Expand and Stop left the + menu.
- The AI answers in the language the user writes in, instead of always Thai
  (Agent team, multi-AI answers and summaries, question cards).
- Dates and times follow the app language; speak-to-type uses the multilingual
  model outside the Thai app.
- Release notes, README screenshots and the download guide come in English
  first, with Thai versions alongside.

### Fixed
- The Microsoft Store build no longer sends the usage count, as its privacy
  policy says.

## [1.2.3] - 2026-11-17

### Added
- Videos linked in an answer (mp4, webm, mov) play right in the chat. An image
  or video outside the project shows a "Show this image/video" button.
- macOS: Settings > macOS permissions lists the microphone, camera, screen
  recording, Accessibility and Full Disk Access, with the Allow prompt or the
  matching System Settings pane for each. Ported from Patiphan Wilaiphit's
  earlier work.

### Changed
- Updates go straight to the newest version. A user several versions behind
  no longer installs them one at a time.
- Electron 45, React 19, Express 5 and transformers.js 4 (voice dictation).

## [1.2.2] - 2026-11-17

### Changed
- macOS: every release is signed with the same certificate, so Accessibility
  and Screen Recording permissions stay granted after an update. This update
  changes the signature once: allow both again (or press Reset in
  Settings > AI control) after installing it.
- Minor dependency updates (playwright-core, ws, autoprefixer, postcss).

## [1.2.1] - 2026-11-16

### Added
- macOS first-run setup in the Allow window: "Open System Settings" for each
  permission, each row turns green by itself once allowed, and Screen Recording
  offers "Reopen SuperAi".
- macOS "Reset" (Allow window and Settings > AI control) for a permission whose
  switch shows on but no longer counts, as happens after an update.
- The side browser plays videos (mp4, webm, mov) and opens a file outside the
  project after you click "Open this file".

### Changed
- Computer use is faster: screenshots take about 220 ms instead of 590 ms on
  Windows and go to the AI as JPEG (about 4x smaller); the first command no
  longer waits for the input helper to start.
- The AI cursor is drawn in full (click ring, shadow, label) and glides smoothly.

### Fixed
- Open sessions and chat history survive a power cut: a save interrupted by
  the computer turning off no longer leaves an empty list behind.
- macOS: clicking the Dock was taken for SuperAi and refused; typing on a
  slower Mac could paste the old clipboard instead of the text.

## [1.2.0] - 2026-11-16

### Added
- The AI has its own pointer with a label saying what it is doing ("Click",
  "Thinking…"), on screen during computer use and inside pages in Browser use.
- A stop key: while the AI controls the computer, Ctrl+Alt+Esc (⌘⇧Esc on macOS)
  stops it at once from anywhere, like the Stop button. If another app holds
  that key, a fallback is used and shown on the Stop button.

### Changed
- On Windows, computer-use clicks usually no longer take your mouse: buttons
  are pressed through accessibility, and when the real mouse is needed it is
  put back where you had it.
- Password managers, crypto wallets and banking apps are view-only for the AI.

### Security
- The AI never types into a password field; it asks you to type it yourself.
- Screenshots sent to the AI leave out SuperAi's own bar, glow and pointer.

## [1.1.0] - 2026-11-16

### Added
- Computer use asks for apps by name: the Allow / Deny window lists them with
  their level, and clicks and typing reach only those apps. Web browsers are
  view-only, terminals and code editors take clicks and scrolling only, and
  the AI can never control SuperAi itself. Settings lists the allowed apps.
- The AI can read an app as a short list of its buttons and fields and act on
  them without screenshots or moving the mouse (agent-desktop, bundled).

### Changed
- Updates download quietly and then offer "Restart to update"; a downloaded
  update also installs when you quit the app.

### Fixed
- The edge glow while the AI controls the computer is unbroken: no gaps at the
  corners, not hidden by the taskbar, and every edge pulses together.

## [1.0.49] - 2026-11-16

### Added
- Computer use asks first: an Allow / Deny window (this task or the whole chat)
  before the AI looks at or controls the screen. Deny is remembered briefly so
  the AI does not ask again at once; Settings > AI control lists allowed chats
  and can revoke them all.
- Every screen: the status bar with Stop and the edge glow show on each display,
  the AI can work on screen 2 and 3, and clicks land right at mixed scaling.
- New computer tools: drag, zoom, cursor position, wait, double/triple click.
- /goal and /boost can be sent from chat; slash commands reach the AI as typed.
- The Microsoft Store build says when a newer version exists.

### Fixed
- The AI's browser reaches same-origin iframes and open shadow roots, page
  confirm()/prompt() no longer freeze it, typing no longer drops the last
  letter, and tabs can be picked by number.

## [1.0.48] - 2026-11-13

### Added
- Computer use (opt-in): with "Let the AI control this computer" turned on in
  Settings > AI control, the AI can see the screen, click, type in any language,
  press key combinations and scroll to work in other apps. A bar with a Stop
  button shows while it acts.
- The AI can also use Google Chrome or Microsoft Edge on the computer, in its
  own window with a SuperAi profile that keeps sign-ins.
- The installer, Setup and the uninstaller come in English, Japanese, Chinese
  and Thai; the language chosen there is the app's starting language. The tray
  menu and update messages are translated too.

### Changed
- Account choice: once you have accounts of your own, the computer's original
  login is no longer offered and the first account you added is the default.
  The picker shows your accounts as buttons.

## [1.0.47] - 2026-11-13

### Added
- The whole app is available in English, Japanese and Chinese as well as Thai:
  every screen and every message. The first run uses the computer's language
  (English when it is not one of these), and the getting-started screen has a
  language picker.
- The AI can use the browser panel inside the app: Claude, Codex and OpenCode
  can open pages, read them, click, type, choose options, scroll and take
  screenshots while you watch. Nothing to set up.
- MCP servers can be added by pasting the usual "mcpServers" JSON, to several
  AIs at once.

## [1.0.45] - 2026-11-12

### Fixed
- With a side panel open, the row under the message box wrapped into three rows
  and left the options icon alone on the last one. It is now two full rows.

## [1.0.44] - 2026-11-12

### Changed
- Closing the window now hides the app in the system tray instead of quitting, so
  background work keeps running. Click the tray icon to reopen it; choose Exit in
  the tray menu to quit.

## [1.0.43] - 2026-11-12

### Fixed
- Codex could not edit files on Windows ("blocked by policy") when its account
  folder had no Windows sandbox configured: every account added in the app, and
  machines without the Codex desktop app. The app now enables the sandbox itself.

### Changed
- The permission menu offers the same short list for every AI: read only, ask
  first, automatic, full access.
- The "ask before working" switch is gone; the AI decides when to ask first.
- Shorter chat options panel and footer.

## [1.0.42] - 2026-11-11

### Added
- Question cards: when the AI needs a decision it shows a card with options (works
  with every agent and permission mode, including Claude's own questions). An
  "ask before working" switch in the chat footer makes the AI ask first.
- Chat rooms on API providers (OpenRouter, DeepSeek, Groq) and custom
  OpenAI-compatible providers added with a base URL, models and key.

### Changed
- Task checklists follow the agent's own task list more accurately, and streamed
  replies render more smoothly.

## [1.0.41] - 2026-11-11

### Fixed
- Saving an API key failed with "encryption not ready" when the stored credentials
  file could not be decrypted on this machine; the file is now set aside and a new
  one started, and errors show the real reason.
- The update prompt had no styles: the mandatory update is a full-window screen
  again and the optional update a small card.

## [1.0.40] - 2026-11-11

### Added
- Several accounts for Claude, Codex and OpenCode, chosen per tab or seat
  (Settings > AI accounts).
- OpenRouter, DeepSeek and Groq in Agent and Chat with your own API key, checked
  before saving and stored encrypted (Settings > API Key).
- Remaining credit for OpenRouter and DeepSeek in the Usage panel.

### Fixed
- OpenCode chats that stopped without an answer when a skill left a file in the
  temp folder; any turn that still ends without an answer now says why.
- Codex quota stuck on old figures; it is now read live from the account.
- The running-step label showed `@'` for PowerShell scripts.

### Changed
- OpenCode messages start about 2 seconds sooner (no account check per message).

## [1.0.39] - 2026-11-10

### Fixed
- Antigravity chats that never answered because the model name already contains an
  effort level (for example `gemini-4-argon-high`) while the app also sent a
  conflicting effort value.
- Effort selection for Antigravity is now limited to `low`, `medium`, and `high`,
  and the effort field is disabled when the selected model encodes its own level.
- Antigravity permission errors are surfaced with an actionable message instead of
  silently producing no response.

### Changed
- Hard updates are read only from the latest release entry, not from markers in
  older release notes.
- Titlebar language switcher icon and badge styling.

## [1.0.38] - 2026-11-10

### Added
- First-run interactive tour with TH / EN / JA / ZH switching.
- Anonymous usage counter for the download page (random machine id, app version,
  and OS only; can be disabled in Settings → Notifications & tips).

### Changed
- Multi-language coverage for the welcome screen, tour, sidebar, and composer.

## [1.0.37] - 2026-11-10

### Fixed
- macOS builds of v1.0.36 were actually v1.0.35, causing update loops.
- The updater now verifies the version inside the downloaded artifact before
  installing and fails with a clear error instead of looping.

### Added
- Four UI languages: Thai, English, Japanese, Simplified Chinese.
- Community download count in the update panel.

## [1.0.35] - 2026-10-29

### Added
- Agent Workspace 2D/3D office visualizer with live Main and Sub-agent states.
- Clarifying questions with multiple-choice, recommended, and free-text answers.
- Tool permission controls, including read-only / plan mode for sub-agents.
- Independent clarify toggles for Agent and Chat modes.

## [1.0.34] - 2026-10-28

### Added
- Permission request popups and notification bar for Claude, Codex, and OpenCode.
- Full Codex app-server and OpenCode permission protocols.
- Accurate cancelled, expired, and failed permission states.

## [1.0.31] - 2026-10-24

### Added
- Interactive artifact preview and richer multi-tab terminal handling.
- Provider-specific model selection improvements.

## [1.0.28] - 2026-10-21

### Added
- Warm Charcoal minimal interface with a compact three-icon mode switch.
- Quick provider chat and safe read-only mode.
- Unified history with full-text search.
- Session hide and restore.
- Git worktrees and branch switching.
- Ctrl/Cmd + click URL opening.
