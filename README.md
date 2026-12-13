# Mothership

<img src="build/icon.png" width="128" alt="">

*Every session, every client, docked in one place.*

A Mac workspace for video editors using Claude Code, Codex and Grok Build. Open a client
folder, start a conversation with the assistant you want, and review frames beside your work.

**[Download Mothership 0.6.0 for Mac](https://github.com/ziscolwp/mothership/releases/download/v0.6.0/Mothership-0.6.0-arm64.dmg)** · [Installation guide](#install) · [Release notes and checksum](https://github.com/ziscolwp/mothership/releases/tag/v0.6.0)

For Apple silicon Macs (M1 or newer) running macOS 13 Ventura or later. The app uses your own assistant login.

## Chat in 0.6.0

When the assistant is ready, **Chat** shows your messages in blue and puts each reply below it.
Use **Send** or press Return. Shift + Return adds a line. Each open tab keeps its own unsent
draft while the app is running. **Stop** interrupts the current reply. Scroll up to read older
messages and choose **Latest message** to jump back.

- While the assistant works, Chat shows its latest public update, recent actions and a timer.
  Expand the steps to follow commands, file reads, searches, tools and subagents. Command labels
  omit arguments and output. Choose **Worked for…** or **Work details** above a finished answer
  to revisit its steps. Available detail and timestamps depend on the assistant.
- Expand **Edited files** during a run or choose **View changes** under the answer. Select a
  file to inspect its reported additions and removals. Counts add together confirmed patches
  in that request, so editing a line twice can count twice. Previews are read-only, may be
  shortened and omit sensitive-looking lines. Shell edits and unreported changes can be missing.
- Click a linked project file in a reply to select it in Finder. Links to hidden files,
  symbolic links and files outside the session folder are unavailable.
- Choose **Attach** or drag in files from Finder. Click a picture name in the conversation to
  preview it. For a screenshot that exists only on the clipboard, save and attach it or paste
  directly in **Terminal**.
- **Activity** remains available alongside Chat. **Terminal** has the original controls and full output. It opens
  when the assistant needs a permission, sign-in or another action Chat can't handle. Click into
  the terminal to respond. Choose **Chat** to switch back once the prompt is ready.
- If an older session shows **Restart to update**, wait until it finishes and choose that button
  once to enable sending. You can keep using **Terminal** in the meantime.
- Chat keeps your previous reading size. Terminal starts at its original 13 px. Each view
  remembers its own text size from now on.
- Chat shows up to 80 recent messages from the selected conversation. Very long messages and
  older history may be shortened. Mothership keeps no separate chat archive.

## Accounts in 0.3.0

Open **Accounts** in the sidebar or click the account above a terminal. The list groups logins by
assistant and shows the email, plan, weekly usage and local reset time when reported. A five-hour
window appears only when the assistant supplies one. **Refresh** checks the profiles again.

- **This session** marks the selected running tab. Each row shows its open session count.
  **Default** is the preferred profile for new work. **Next session** previews the actual choice
  after the weekly threshold and backup rules. Choose **Set default** and **Save** to change it.
- **Add Claude** or **Add Codex** creates another isolated profile. Main uses the usual login on
  this Mac. Select an account by email when starting a session. Use the row’s **•••** menu to
  sign in again or remove an added profile. Close tabs using that profile first.
- The signed-in count includes verified logins only. Two profiles with the same email on one
  provider count once. The same email on Claude and Codex counts separately. Profiles without a
  reported email keep their nickname. Grok may require running `/usage` inside its terminal.
- Email and plan details stay in memory. Mothership stores the local profile name and weekly
  snapshot, and marks older readings with their age. Expired readings disappear at reset.
  Claude checks use [auth status](https://code.claude.com/docs/en/cli-reference) and the built-in
  [usage command](https://code.claude.com/docs/en/commands) in safe mode. If the screen is
  unavailable, the existing session status line can still supply the weekly reading. Codex uses
  [account and limit reads](https://developers.openai.com/codex/app-server/) without starting a turn.

## Workspace features

- **Start with your preferred assistant.** Pick a default at the top of the sidebar. Use
  **New session** (⌘N) to pick an assistant and folder, or **+ New here** (⌘T) to open a second
  session beside an existing one. Home shows recent sessions and projects.
- **See the images.** Click a thumbnail in **Activity**, open a local image link in the terminal,
  or choose **Images** to see session pictures and recent files in the project. Use the arrow keys to
  move between images, + and − to zoom, drag to pan, 0 to fit and Escape to close. **Quick Look**
  opens the original in macOS. Refresh checks for changes after an export.
- **Save separate logins.** Main uses the usual login for that assistant on this Mac. Under
  **Accounts → Add account**, pick the assistant, enter a label like Studio, then complete its
  sign-in. Each added login gets separate settings and history. Close its sessions before signing in
  again. Removing it from the list keeps its local data. Adding the same label again creates a new profile.
- **Plan new work around a weekly budget.** In **Accounts**, choose a default, a percentage
  (95% initially), and a backup under **At the threshold**, then save. Without a backup the app
  warns you. A backup can be a second Claude subscription or another assistant. Additional Codex
  and Grok accounts of the same provider can be chosen manually. A second Claude account can take
  new work before the first reaches 100%. Mothership never resubmits a request or transfers a chat.
- **Usage needs a recent report.** The default must have reported its weekly usage in the last
  30 minutes. By default the backup must also have reported within 30 minutes and be below the
  threshold. For an idle backup you can allow switching without a recent backup reading. A backup
  already observed at the threshold for the current week remains ineligible. A provider may report
  usage only after a reply, or may omit it. Unknown usage is never displayed as zero. An account
  that reports a hard limit or sign-in error pauses as a backup until a fresh reading or successful login.

## Projects and sessions

- **Clients and their folders, read from disk.** Point the app at the folder your clients are in and
  it lists every client and every folder inside each one, as they are: videos (`Video 3`, `41`), `Base`,
  `References`, anything. Nothing is added by hand and no folder has to be laid out one way. A new
  folder shows up by itself within a few seconds. Click an agency name to collapse or expand its clients.
  A session runs in the folder you start it in. See
  [How folders are read](#how-folders-are-read).
- **The left panel** has two parts. On top, **Open sessions**: every session that is open, always in
  sight, grouped by what it wants from you. **Asks you**: waiting for your answer (a permission, a
  choice, a plan, or a turn that ended on a question), lit in amber with the question. **Working**:
  the assistant is on it, with what it is doing right now ("Running the render", "Reading grid.png"). A turn
  that ended while a background agent still runs stays here as **Waiting on an agent**, since it
  carries on by itself (the row counts the agents down as each finishes). **To review**: finished
  since you last looked, with the first line of what the assistant said. **Idle**: the rest, also a session
  whose assistant has exited (**Terminal**, see below). A session moves up by itself the moment it starts working or asks,
  and drops to Idle once you have looked at what it finished and gone on to another (a question you
  read but didn't answer stays marked **Asked you** there; a permission asks until you answer it). Each row has its name and where it runs
  (**Crew Engine**, or **Crew Engine › Video 3**). **2 need you** in the heading counts questions and
  work to review, and is a button that shows the next one.
  The Dock icon also shows how many sessions need you.
- **Clients** share their initials and color with their open sessions. Dots beside a name show
  activity. Hover over a client or focus its row with Tab to reveal the star and **+**. Click the
  star to move the client to **Favorites** at the top. Click again to return it to its agency.
  Favorites and collapsed groups are remembered on this Mac.
- **Find a client or session** with ⌘K, even from a terminal. Combine an agency or client name
  with a video number or session title. Search reveals matches inside collapsed groups.
  Press Escape to clear the search and restore your layout.
- **Activity** shows the latest steps and images the assistant reports. A subagent's steps are marked
  with its name when available. Select **Activity** again to hide it.
- **Start a session** by clicking **+** beside a client. The selected assistant starts in the
  client's folder in a real terminal, using the account shown for new sessions.
- **Open a client** (click its name) for its past sessions, each with **Resume**, the latest three
  first, and **Folders**, folded away: its videos in number order, then `Base` and the rest, each with
  its own **+** for the times a session should start in one of them. The app remembers what you open.
- **Switch sessions**: click a row, or ⌃Tab and ⌃⇧Tab for the next and the previous one, ⌘1 to ⌘9 for
  the first nine as they are listed now (each row shows its key), and ⌘J for the next one that needs you.
- **Another session in the same place**: **+ New session in this folder** (⌘T) on a session. The
  session header always says where you are (**WREN › VIDEO 2**) above the session's name. An untitled
  second session reads "New session 2" until the app receives a title or first prompt.
- **Names**: give one when you start it, or leave it empty and it is named automatically: the assistant's own
  title for the conversation, or your first prompt until there is one. **Rename** any session: the ✎
  beside its name (open or past, in the tree or in History), the **Rename** button in the session
  header, or a double-click on the name. Your name always wins; clear it to go back to automatic. A
  `/rename` inside Claude is picked up too.
- **History** (⌘Y): every past conversation in your watched folders, newest first, by day, each under its
  client › project. Search names, titles, prompts and projects, filter by client, **Resume** one in its
  own folder (or **Show** it, when it is open).
- **Sessions keep running when you quit.** A small background host owns the sessions' terminals, so
  quitting the app (or closing its window) leaves the terminals running. Open the app again and every session is
  where you left it, with its output. **File › Stop All Sessions and Quit…** (⌥⌘Q) stops them all;
  **Close** stops one. They do stop when the Mac restarts or you log out; then **Resume** them.
- **When an assistant exits, the tab stays a terminal.** Use the button above the terminal
  to start it again in the original folder and account. A confirmed saved conversation resumes.
  Otherwise the app starts a fresh conversation. Running `exit` in the shell ends the terminal.
- **An update never interrupts a session.** After an update the app starts the new version's host
  beside the old one: every session you start from then on runs on the new version at once, and the
  sessions that were open keep running where they are. Those show a small ↻ in the list and
  **Restart to update** on their page: it stops that one session and picks its conversation up on the
  new version (do it when the session is idle; anything it runs in the background stops with it).
  **File › Restart All Sessions…** does the same for all of them in one step. The old host stops by
  itself once its last session is gone.
- **Choose folders** (bottom of the left panel): a checklist of every agency, client and video, right
  below the list. Tick what you want in the list, untick what you don't; it applies at once. Unticking
  an agency hides all its clients, a client all its videos. **Tick all** shows everything again. Kept as
  `hiddenFolders` in `config.json`. A session open in a hidden client still shows at the top.
- **Delete** a Claude conversation using the bin beside a past session (hover it), **Delete** in History, or
  **Delete conversation** in an open session's menu. It asks first, stops Claude if it runs, and moves the
  conversation's transcript to the macOS **Trash** (put it back from there if you change your mind).
- **New client**: **+ New client** at the bottom. Type the client's name, pick an agency (the ones you
  have, like `mesa`; none; or a new one) and the first video (`1`). It makes
  `<watched folder>/<agency>/<client>/1`, shows the client in the panel as **CLIENT › Video 1**,
  and opens New session there. A name that is already a folder is refused; nothing is ever overwritten.
- **New video**: **+ New video folder** in a client's **Folders** suggests the next one in the way that
  client names them (`11` after `2` and `10`, `Video 5` after `Video 4`) and makes `<client>/<name>`. You can also
  make folders yourself in Finder, or let Claude make them: they show up by themselves.
- **Alerts**: a macOS notification when a session finishes its turn ("Done: …", with what Claude said)
  or asks for permission or input (with the question), unless you are looking at it. A turn that only
  waits for a background agent sends none. Click it to jump to that session. While the app is closed, the background
host still sends them (as plain macOS notifications).

## Install

1. [Download the DMG](https://github.com/ziscolwp/mothership/releases/download/v0.6.0/Mothership-0.6.0-arm64.dmg) on an Apple silicon Mac with macOS 13 or later. Open it, drag **Mothership** into **Applications**, then eject the disk image.
2. Open **Mothership** from **Applications**. This build is ad hoc signed and has no Apple Developer ID or notarization. If macOS cannot verify the developer, first confirm that you trust this download. Then use **System Settings → Privacy & Security → Open Anyway** for Mothership. [Apple’s guidance](https://support.apple.com/en-us/102445) explains the warning.
3. Install at least one command-line assistant if you don't already have one. Choose [Codex CLI](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/quickstart) or [Grok Build](https://github.com/xai-org/grok-build). Use **Accounts** to sign in if needed.
4. Choose your clients’ folder on the start screen, select your assistant and click **New session**. You can change the folder later under **Watched folders…** (⌘,).

### Build from source

Developers building the app locally need [Node.js](https://nodejs.org) 22 or later and the Xcode Command Line Tools. The DMG includes the built app.

```bash
git clone https://github.com/ziscolwp/mothership.git
cd mothership
npm ci             # also unpacks Electron and builds the terminal (node-pty) for it
npm run package    # builds dist/mac-arm64/Mothership.app
```

The build is local and has no Developer ID or notarization. To sign a local build for this Mac
and verify it before copying the app into Applications, run

```bash
codesign --force --deep --sign - dist/mac-arm64/Mothership.app
codesign --verify --deep --strict dist/mac-arm64/Mothership.app
```

Keep a copy of the previous app when updating. Use `npm run dev` to run from source.

### How folders are read

```
Client/                   ← the folder you choose
  Coda Social/            ← an agency: its clients have a Base folder
    Jonah Park/          ← a client
      Base/               ← listed, after the videos
      Video 3/            ← a video; Claude runs here
      Video 4/
    RIO/                  ← a client too, without a Base
      Rio Video 3/
  Acme/                   ← a client straight in the folder you chose
    Base/
    41/                   ← "Video 41"
```

- A folder with a `Base` folder inside is a **client**.
- A folder whose own folders have a `Base` is an **agency**, and every folder in it is a client.
- Where there is no `Base` at all, the names decide: a folder with videos inside (`Video 3`, `41`) is a
  client, a folder whose folders have videos inside is an agency, and anything else is a client.
- Every folder directly inside a client is listed: videos first, by their number, then the rest by name.
  A client with nothing in it yet is listed too, as its own folder.
- Names show trimmed (`Kite Media ` reads **Kite Media**); the folders themselves are never renamed.
- Skipped: names starting with `.` or `_`, `node_modules`, Premiere's own folders, and links to other
  drives. Untick anything else you don't want to see in **Choose folders**.

The folders are looked up again when the window comes to the front, when you open New session, and
every few seconds while the window is on screen.

## Keys

| Key | |
|---|---|
| ⌘N | New session… |
| ⌘K | Focus sidebar search. Escape clears it. |
| ⌘T | New session in the folder of the session you are on |
| ⌃Tab / ⌃⇧Tab | The next / the previous open session |
| ⌘1 … ⌘9 | The first nine open sessions, in the order of the list |
| ⌘J | The next session that asks you something or has work to review |
| ⌘W | Close the session (asks while Claude is working) |
| ⌥⌘Q | Stop all sessions and quit |
| ⌘Y | History |
| ⌘, | Watched folders |
| ⇧↩ / ⌘↩ | New line in Claude's prompt (never sends it) |
| ⌘⌫ | Delete the line you are typing, back to its start |
| ⌘← / ⌘→ | To the start / the end of the line |
| ⌘C / ⌘V | Copy the terminal selection / paste: text, a screenshot (attached as an image), or files copied in Finder (as their paths). Right-click has Copy and Paste too, and files dropped on a terminal paste as their paths. |
| ⌥⌘P | Pin the window on top of every other window (also the **Pin** button, top right) |
| ⌘+ / ⌘− / ⌘0 | Enlarge, shrink or reset text in the current view. Chat and Terminal remember separate settings. |

Closing the window or quitting keeps sessions running; **Stop All Sessions and Quit…** (⌥⌘Q) stops them.
History lists saved conversations from the configured accounts within watched folders.

## How it works

- Sessions run in a background host (`out/main/host.js`, run as Node on the app's Helper binary, detached, so macOS never takes it for the app),
  which the app reaches over `host.sock` and starts when it isn't running. It stops by
  itself a minute after its last session ends with no app open.
- **Each build of the host's code has a folder of its own**, `hosts/<build>/` in the app's folder
  (`<build>` is a hash of the built host code, so an update to the window alone keeps the running
  host): its `host.sock`, `host.pid`, hook scripts, `events/` and `shots/`. The app talks to this
  build's host and to every older one that still has a session open (`src/main/hosts.ts`), and stops
  an older one once it has none. The host of the versions before this (it sits in the app's folder
  itself) is treated the same way; for its sessions the app swaps in a `hook.sh` that holds back the
  end of a turn while agents still run, since that host took every end of a turn for "finished"
  (`src/main/legacy-hook.ts`).
- **Account selection** is handled before the assistant starts. The CLI owns its sign-in.
  Added profiles use separate `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `GROK_HOME` directories. Managed launches
  clear inherited provider API keys and authentication overrides. Session names and history are keyed by
  account and conversation. The assistant runs interactively in its folder, followed by your shell.
- **Claude** receives app-specific hooks and a weekly [status line](https://code.claude.com/docs/en/statusline)
  via `--settings`. This replaces a custom status line for Mothership sessions only. The weekly reader
  uses `/usr/bin/jq` and sends the percentage and reset time to the host. History reads the beginning
  and end of local Claude transcripts. Claude's [multiple account instructions](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts)
  describe the separate configuration folders.
- **Codex** uses its [app server](https://developers.openai.com/codex/app-server/) over standard input
  and output to match the terminal's thread to saved history, images and the weekly window.
  A thread without a verified ID cannot be resumed automatically.
- **Grok** uses its local saved session events and the provider's `usage --json` report where available.
  [CodexBar](https://github.com/steipete/CodexBar) was a reference for provider usage reporting.
  Live status, history and budget details depend on what each CLI version supplies.
- **Previews** use local raster files up to 60 MB. The gallery scans up to 64 folders and 2,400
  entries for up to 96 recent images. It skips hidden paths, symlinks and dependencies.
  Images outside the project need a confirmed session image event. Stored tool captures are
  limited to 128 MB per tab and removed on close. Use Quick Look for original resolution.
- **Back up** `~/Library/Application Support/Mothership/` before resetting or moving this app.
  It includes the watched folders, names, seen sessions, host files and `profiles.json`.
  **Deleting that folder can permanently remove the settings, login files and conversations of
  added accounts.** The main accounts use their usual locations. Treat all backups as private.

## Tests

After `npm run build`, run `node test/e2e/accounts.mjs` to exercise account checks, adding a
second login, changing the default during an active session, refreshing limits, and the compact
layout. The test uses disposable profile directories with synthetic provider responses.

```bash
npm run typecheck
npm test           # state rules, activity, order, keys, transcripts, names, the hook bridge, History, folders, real terminal sessions, hosts of two versions
npm run e2e        # drives the built app on scratch folders
node test/e2e/sidebar.mjs    # search, favorites, folder visibility and compact window layouts
node test/e2e/chat.mjs       # live work, changes, links, independent zoom, drafts, safe send and permissions
OLD_APP=/Applications/Mothership.app node test/e2e/chat.mjs  # include a session from an earlier release before updating
node test/e2e/workspace.mjs  # simulated sign-in, backup selection, all three assistants and the image viewer
node test/e2e/old-host.mjs   # after a build: this window against the installed app's host (what open sessions run on after an update)
OLD_APP=~/Mothership-0.1.0-before-sidebar.app node test/e2e/old-host.mjs   # the same against another bundle's host
```

These tests use disposable profiles, simulated provider commands and scratch projects. They do
not validate a subscription, authorize a real sign-in or spend a paid turn.

## Layout

```
src/host/       the background host that keeps sessions running after the app quits
  server.ts       sessions, hook events, the socket, alerts while the app is closed, idle exit
  protocol.ts     the messages between the app and the host
src/main/       Electron main process
  index.ts        window, menu, IPC, notifications, dock badge
  hosts.ts        every host as one: this build's, and older ones that still have sessions open
  host-client.ts  reaching one host (starting it when needed)
  shell.ts        starts the selected assistant, then your shell in the same terminal
  profiles.ts     account folders, saved preferences and weekly usage
  signIn.ts       interactive provider login with no session replay
  workspace.ts    history and session selection for all accounts
  codex.ts        Codex thread observer and history
  grok.ts         Grok session observer and history
  legacy-hook.ts  the hook script for sessions on the host from before builds had folders
  create.ts       New client and New video folders
  sessions.ts     terminals (node-pty), session states, Activity steps and pictures, names, resume
  seen.ts         which finished sessions you have looked at
  restart.ts      Restart All Sessions
  pictures.ts     thumbnail, image and Quick Look handlers
  hooks.ts        hook.sh + claude-settings.json, and the events folder
  transcripts.ts  History: head and tail of each transcript
  projects.ts     finding the clients under the watched folders, and every folder in each
  store.ts        config.json and names.json
src/preload/    the window's bridge (window.api)
src/renderer/   the React window: left panel (open sessions, clients), session view with Activity, new-session dialog, History, settings
src/shared/     types and pure logic: states, activity (what a tool call reads as), order, transcript parsing, names, clients and projects, the API
test/           unit tests, the stand-in claude, and the e2e script
```

## License

[MIT](LICENSE)
