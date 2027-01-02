# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The version in `package.json` is the source of truth, and every release is pinned
by a commit in `market/index.json`. Dates are the Asia/Shanghai calendar date of
the version bump.

## [Unreleased]

### Fixed

- Opening the panel on a workflow whose saved camera does not fit the current viewport (for example, saved while the assistant dock was open) now fits the graph to the visible canvas instead of leaving it small in a corner. The graph also refits when the canvas resizes, until the camera is moved by the user.

## [0.25.0] - 2026-12-30

### Added

- Show local DSH skills in the assistant composer's `/` menu, grouped under **Skills** with DSH-style ranking and keyboard navigation. Selecting a skill fills `/skill-name ` into the draft without sending it, and skills limited to user invocation are labeled **user-only**.

### Changed

- Relax the `engines.dsh` range to `>=0.1.2-alpha.4 <0.5.0-0`, capping at the 0.5.0 minor version so 0.4 prerelease and patch updates are no longer blocked; add DSH `0.4.0-rc.2` to the contract test matrix and document verified support.

### Fixed

- Pressing Enter again while the `/` command catalog is still loading no longer runs a command or submits a message twice.
- Navigating the `/` menu with the arrow keys scrolls the highlighted entry into view when it moves outside the visible menu area.

## [0.24.0] - 2026-12-30

### Added

- Support image, video and audio media across the Inputs, Outputs and Library tools: browse, upload, preview, delete, copy outputs into inputs and add the matching `LoadImage`, `LoadVideo` or `LoadAudio` node.
- Add the `comfyui_media` assistant tool to inspect an owned run's output metadata or extract up to four JPEG frames from a video.

### Changed

- Run reports and `comfyui_outputs` now include images, videos and audio in a unified media list while keeping the existing `images` field as image filenames for compatibility.
- With `mode=save` and no `outputIds`, `comfyui_outputs` saves up to four media files, including video and audio. `comfyui_run` and `mode=attach` continue to attach only PNG, JPEG and WebP images to the conversation.

### Fixed

- Video cards no longer show a duplicate placeholder below the thumbnail. The video icon still appears if the browser cannot load the preview.
- Missing `ffprobe` or `ffmpeg` errors now direct users to install FFmpeg on the machine running DSH, including when ComfyUI runs remotely.

## [0.23.0] - 2026-12-29

### Added

- Review the latest assistant edits above the composer. Compare old and new values, see node, link, group and layout changes, and click a node to locate it on the canvas.
- Keep the changes, undo the turn on its original tab (with a confirmation step), or open the previous canvas as a copy. Undo checks for conflicting edits and verifies editing access before restoring. The restore point stays in the current window until dismissed, replaced or cleared by a session change or editor reload.

### Fixed

- Node highlights now use the graph being drawn and share an overlay when edits arrive close together.
- Undo now uses ComfyUI's load cancellation hook to recheck immediately before replacing the graph, so a manual edit made while a restore is queued is preserved and reported as a conflict.
- Review diffs no longer match groups without ids by list position; they pair by explicit id, unchanged content or a unique title, and otherwise show a removal and addition.

## [0.22.1] - 2026-12-27

### Changed

- Canvas sync skips the full JSON round trip when checking an unchanged workflow. Outputs reuses the ten most recent runs until the session's records change.
- The panel now separates page rendering, assistant menus, conversation rows and editor communication. The Host shares route registration and isolates session compatibility, diagnostics and workflow execution helpers.

### Fixed

- After **New session**, manual runs can appear in the new conversation even when the editor keeps the same socket. The Host checks the window and submission time before assigning a shared socket's unclaimed runs.
- Stopping the assistant while a run waits to submit or checks temporary parameters prevents that run from entering the ComfyUI queue.
- A failed ownership check can no longer activate the run bar. Delayed progress replies no longer reopen finished runs or replace a newer run.
- A view-only window can no longer send the first canvas snapshot after another window has taken edit rights.
- Delayed model or permission changes from the previous conversation no longer update the current assistant menu.

## [0.22.0] - 2026-12-27

### Added

- Settings can test a trusted ComfyUI address, show versions, device and latency, and save it through DSH. Switching servers separates assistant sessions, saved workflows, startup settings and media URLs by address.
- The panel now supports DSH `0.4.0-rc.1` and tests it alongside earlier releases in CI.
- Settings can copy a diagnostic report without server addresses, local paths, credentials or workflow contents. If clipboard access is blocked, you can select the report manually.
- The DSH plugin manager now shows localized setup and trust information with a bundled illustration.

### Changed

- The DSH plugin page now displays the package README directly; the separate localized detail documents and preview illustration were removed.
- `comfyui_outputs` now omits raw `outputs` by default. Metadata pages include `total` and up to eight files. Pass `includeRaw=true` with a prompt ID to restore the full field.
- Outputs pauses polling in hidden tabs and checks less often when idle. The Host shares concurrent execution detail requests and caches settled results for up to one minute.

### Fixed

- Workflow imports and exports reject symlinks below the session workspace, so they cannot read or write files outside it.
- External ComfyUI detection no longer blocks the Host event loop with synchronous process commands, and status polling reuses a confirmed external-listener result for 30 seconds.
- ComfyUI screenshots are written to a private temporary directory with random names and private file permissions.
- If the canvas or active tab keeps changing while ComfyUI builds the API prompt, the panel discards the snapshot after three attempts and retries on the next sync.
- Switching conversations or reloading the editor cancels pending syncs so the previous conversation cannot pick up edits from the new canvas.
- The panel shows the workflow revision returned by the Host. Repeated syncs of an unchanged graph and failed requests no longer advance it.
- A superseded sync reports the revision that actually landed, and a Host `stale` refusal retries on the next tick instead of showing an error.
- HTTP and WebSocket proxy connections now work with IPv6 addresses such as `http://[::1]:8188`.
- The proxy limits year-long caching to successful responses for hashed scripts, styles, fonts, and WebAssembly. Base64url hashes from Vite and Rolldown are recognized; unversioned files, error responses, and responses marked `private` or `no-cache` keep the upstream cache policy.

## [0.21.0] - 2026-12-26

### Added

- Empty Assistant conversations offer editable questions based on the connection and canvas. Failed runs and individual output images can also start a draft tied to the selected result.
- The **Run failed** indicator opens the matching run in Outputs and shows the failing node when available.
- **Steer and queue** in the Assistant: a message sent while a turn is running can queue behind it or steer the current turn. With an empty input and queued messages, Ctrl/Cmd+Enter steers every queued message. The send button names the action (**Send message**, **Queue message**, or **Steer message**).
- The Assistant transcript now pages with DSH's window (500 messages, at least 50 messages and two turns) and offers **Load earlier** for older pages. Tool arguments and results are kept in full up to 64,000 characters, and thinking, context injections, and session recall render as collapsible rows like DSH's chat.
- The model chip opens a DSH-style model and reasoning-effort menu: a model list with a search box when more than four models are available, an effort pane using the catalog's own names (such as Off, Low, High, Max, or Default), and a check mark on the current selection.

### Changed

- The READMEs now walk through one real workflow from reading the canvas to checking a failed run and preflighting a missing model, with new screenshots. Setup, tools, and troubleshooting moved into focused pages under `docs/`; the READMEs link to them.
- The separate queue/steer mode button is gone. While a turn is running, Enter and Ctrl/Cmd+Enter follow DSH's busy-Enter setting (queue by default; the other gesture steers), and the send-button label reflects the action.
- Assistant tool rows use DSH's flat disclosure layout, with a summary in the row and full input and output after expanding.
- The Assistant toggle uses the same panel icon in both states, and **Settings** no longer shows a redundant connection-mode label.

### Fixed

- A stopped local server shows a neutral startup prompt. First-time setup and remote connection failures show the target address. The first sync waits for the editor without reporting a misleading API error. Profile-managed launches no longer ask for a local folder.
- Assistant transcript paging and **Load earlier** now work across the supported DSH range: follow and page requests retry without unsupported options, hosts without `events` page through `throughSeq`, a reconnect keeps already loaded older rows, and the HTTP polling fallback requests only the newest 40 messages without dropping earlier pages.

## [0.20.1] - 2026-12-24

### Changed

- `comfyui_run` with `wait=true` and the Host fallback in `comfyui_progress` now return a small summary (status, failing node, error, output image filenames) instead of ComfyUI's raw `/history` entry, so the workflow embedded in `extra_pnginfo` no longer bloats model context.
- `comfyui_graph_read` with `layout=true` checks at most 600 nodes and caps overlap and tight-spacing lists (200 entries each) with `truncated` flags.
- Panel bridge routes (`POST /api/comfyui/events`, `POST /api/comfyui/commands/poll`, and `POST /api/comfyui/cancel`) now reject `sessionId`s the Host does not already know, and per-session in-memory state is bounded.

### Fixed

- Pending workflow state is flushed to storage when the panel unloads, and seed increment/decrement cursors now survive conversation clear and compaction instead of re-issuing seeds.
- When one window parks a poll and another takes over editing, the parked window now gets `editing: false` instead of editing rights that belong to the other window.
- Run tracking bounds terminal entries in memory (default 50) and drops its unused full-history map.
- Assistant question cards now show the recorded answers once settled, rather than leaving the initial preselected options frozen on screen.
- `comfyui_graph_read` with `nodeTypes: []` (or `nodeIds: []`) now matches no nodes instead of ignoring the filter, and `comfyui_edit` rejects non-integer or negative `expectedRevision` values instead of skipping the check.
- `comfyui_workflow_load` no longer renames a session that switched to a different synced workflow while the editor was loading.
- Proxy redirects keep query strings (`/comfyui?x=1` now redirects to `/comfyui/?x=1`) and strip the upstream mount path before prefixing `Location` headers, avoiding doubled base paths.
- In-memory session drafts evicted under pressure pick the oldest `updatedAt` record other than the one just saved.
- After stopping a panel-started ComfyUI, **Start** can adopt a ComfyUI you started manually. A process adopted by PID is no longer replaced by an automatic launch when its health checks fail while its PID is still alive, and **Stop** verifies the process's start identity before signalling.
- The Host transcript for the Assistant sidebar (desk session) now folds queued user messages, image-only messages, and tool error fallbacks the same way as the client history, so settled questions are not re-asked or misread.
- Closing a tab from an assistant close command no longer pops a second save dialog and only syncs after the close actually succeeds.
- The run bar now shows only runs confirmed to belong to the current session, and top-bar **Cancel** goes through the Host's ownership check instead of calling ComfyUI `/interrupt` directly, which could stop another session's job.
- Workflow import/export paths inside the workspace such as `..notes.json` are accepted instead of being mistaken for `..` parent traversal.
- `comfyui_node_info` rejects prototype-chain names like `__proto__` and `constructor` (and non-object entries) as unknown node types instead of returning an empty record.
- Restoring saved service settings keeps a valid input or output directory when the other one is invalid, dropping and warning about only the bad field.
- A desk session newly created while recovering the Assistant sidebar is archived if resuming or saving it fails, instead of leaving an orphan "ComfyUI" session in the sidebar.
- `scripts/release.mjs` now checks that `--notes-file` is writable before changing any files or git state, stages the notes alongside the target, and rolls back its commits, tag, and file edits on failure so a rerun starts clean.
- A workflow name the assistant just saved is adopted into the editor tab with bounded retries instead of caching "file missing" forever (and a stale lookup never renames a different session's tab), and a failed sync retries tab-only changes (`lastTabsJson` is cleared alongside `lastJson`).
- The Assistant sidebar's fallback polling reuses unchanged rows and caches decoded attachment images, so polling every 2s no longer re-downloads every image in the transcript or re-renders the whole list.

## [0.20.0] - 2026-12-24

### Added

- **Inputs** and **Outputs** can permanently delete supported top-level media files after confirmation when the panel started the local ComfyUI and its folder and settings are confirmed. Assistant tools cannot delete files.

- **Outputs** adds a filename search box to filter the files on the current page.

- The Assistant sidebar's model menu now offers a **thinking-effort** selector when the selected model exposes reasoning levels, and the model chip shows the active effort (for example `deepseek-flash · High`).

### Changed

- Sub-pages now fill the panel width with consistent spacing, aligned settings rows, matching preview cards, and simpler empty states.
- **Outputs** replaces the status sidebar with a full-width gallery, a compact status line with collapsible details, and **Go to canvas** in the page header.

- **New session** now starts only a new conversation and leaves the open workflow tab untouched. Conversations are decoupled from editor tabs: switching or creating a conversation syncs the currently visible canvas into that session, so the assistant always reads and edits the graph you have open instead of opening blank tabs or restoring old per-session tabs.

- Improved Assistant Markdown rendering: nested inline formatting (`***bold italic***`, code inside bold, links with formatted labels), bare URLs, soft line wrapping (without breaking Chinese sentences), continuous ordered-list numbering with indented continuations, task-list checkboxes, aligned tables, styled blockquotes, and clearer heading and code-block hierarchy. User messages keep their literal line breaks. Model selection also reads DSH's `{ next, lastUsed }` projection shape so external model changes stay in sync.

- Added `npm run preview:ui` (`scripts/ui-preview.mjs`), which boots a throwaway DSH Host on its own home directory (never touching a live GUI session) and captures real panel screenshots in light/dark themes and optional narrow widths without requiring ComfyUI. Stylesheets must now contain no hardcoded hex colours and no bare list-container box chrome (`test/css.mjs` checks Chromium CSSOM parsing plus token and empty-state rules), `npm run check` discovers JavaScript files automatically instead of listing files by hand, and `CODING_STANDARDS.md` records UI review rules for reviewers.

- Removed the redundant **Explore Civitai** button from the **Workflows** heading; the top-bar **Discover** tab already navigates there.

- Removed the always-on **Import JSON / ZIP** button from the **Discover** toolbar and stopped import buttons spinning during list searches. **Workflows** keeps **Import JSON / ZIP** (spinner shown only while importing), and **Discover**'s sign-in prompt still offers **Import local file**.

- Visual polish across the panel using Harness theme tokens for light and dark themes: segmented top-bar navigation with a raised active pill and an explicit open state on the Assistant toggle, layered page backgrounds with elevated cards and softer borders, grouped model list container, consistent custom select chevrons and focus rings, blue focus halos on inputs, card-based server settings sections, and native bubble colours in the Assistant sidebar. Also fixes an invalid narrow-width toolbar grid track and a 4 px nav overflow below 520 px.
- **Installed models** drops the per-row **Ask Assistant** icon and the separate **Copy name** button. Each row shows a compact copy icon on the right (revealed on hover or keyboard focus) with brief copied feedback. The empty-category hint drops its inline **Refresh status** button; refresh now sits beside **Search** as an icon for both empty and non-empty categories.

## [0.19.0] - 2026-12-22

### Added

- **Discover** opens on this week’s most downloaded Civitai workflows. Choose a day, week, month, year or all time for the rankings. The `comfyui_library` search also accepts `period`.
- Review DSH tool requests in the Assistant sidebar and choose **Allow once** or **Reject**. A dot on the Assistant icon signals a pending request when the sidebar is closed.
- After you cancel a run from the top bar and ComfyUI confirms the interruption, you can choose **Stop assistant** if the assistant is still working.
- The assistant can rename nodes, change execution modes (`always`, `mute`, or `bypass`), manage groups, and add `Note` or `MarkdownNote` annotations. `comfyui_edit` also accepts a title and size when adding a node. `comfyui_graph_read` returns groups and `comfyui_node_info` describes both annotation types.
- Dependency checks flag missing input images for `LoadImage` and `LoadImageMask`. Images in subfolders, output or temporary directories, and `LoadImageOutput` files appear under **Unverified**.
- The assistant can see when ComfyUI is running on CPU and warn about slow generation.

### Changed

- Both README guides now walk through opening a workflow, reviewing tool requests, and checking results with screenshots from the same session.
- `npm test` checks route and tool coverage, buffered requests, client initialization, translations, storage, and the test list. Source checks that use the TypeScript parser run when development dependencies are installed.
- The UI test help now warns that `--reuse-session` can change the current canvas and session.

### Removed

- Removed the contributor, coding standards, panel check, release, user research, and test guides. The shorter [ComfyUI integration guide](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/dev/comfyui-bridge.md) covers frontend APIs and manual upgrade checks.

### Fixed

- Civitai downloads now follow redirects to its Cloudflare R2 host. When a download requires sign-in, you can open the source page, import a local file, or view instructions for setting `CIVITAI_API_KEY`.
- Opening a workflow refreshes node definitions so the editor can recognize new models and input images. An empty draft closes automatically unless you start editing it during the refresh.
- New models become available for run overrides sooner. The `/object_info` cache expires after 15 seconds and clears after image uploads, copies to inputs, and dependency checks.
- The assistant receives an explicit instruction to avoid resubmitting interrupted runs automatically.
- Git tests now isolate temporary repositories so hooks in a linked worktree cannot redirect test commits to the working repository.

## [0.18.0] - 2026-12-14

### Changed

- The Assistant now starts folded below 900 pixels of workbench width and opens over the page with a dimmed backdrop. It fills the workbench on phone widths and gains a Close button.
- **Discover** author notes open in a dialog from their two-line preview instead of stretching the grid row.
- **Workflows**, **Inputs**, and **Models** share one compact error banner with **Retry** and, when available, **Start**. A successful start reloads the list.

### Fixed

- The **Models** page no longer repeats its load error above the list.
- The stopped-canvas card keeps its border and rounded corners in both themes.

## [0.17.1] - 2026-12-14

### Changed
- The install guide now defers the Node.js requirement to the `engines.node` range declared by the installed DSH instead of naming a fixed version, because that range changes between DSH releases.

### Removed
- The unused Civitai like count. The Discover cards stopped showing it in 0.17.0, but the search result still carried the field and both guides kept its translation key.

## [0.17.0] - 2026-12-13

### Added
- `comfyui_progress` accepts optional `submissionId` to retry recovery after a `submission_unknown` `comfyui_run` result. It returns `recovered`, `submission_unknown`, or `expired` using exact `dsh_submission_id` matching only.

- `comfyui_run` accepts optional temporary `overrides` (node id → scalar widget inputs) and `expectedRevision`. Overrides apply only to the queued API prompt: the canvas is unchanged, PNG `extra_pnginfo.workflow` still embeds the canvas graph, and the run result plus outputs page record which fields changed. A mismatched `expectedRevision` returns `WORKFLOW_CHANGED` without submitting. Invalid overrides return `INVALID_OVERRIDES` with per-field reasons. An explicit seed override wins over control-after-generate and does not move the seed cursor used by later runs. Overrides and seeds are also kept on the ComfyUI prompt, so the outputs page can still show them after the Host forgets its in-memory note.
- Mixed sync and snapshot consistency on the panel: AI edits, tab switches, live reads and the 30s full sync still post immediately; ordinary parameter edits from the 1.2s poll are debounced. A capture retries when the active tab or normalized UI workflow changes mid-flight so the UI graph and API prompt stay aligned.
- Shared ComfyUI `/queue` reads in the run tracker (short soft cache; cancel verification bypasses it).
- `comfyui_run` returns `status: "submission_unknown"` with `retryable: false` when the `/prompt` response is lost, after querying the queue and history once. It does not resubmit automatically, and it does not claim a prompt this session already tracks.
- `comfyui_graph_read` accepts optional precise-query filters: `nodeIds`, `nodeTypes`, `search`, `upstreamDepth` / `downstreamDepth`, `includeWidgets`, `includeConnections`, `fullWidgets`, and `limit`. The response includes `revision`, `matched`, and `truncated`.
- Plugin config `forwardAuthorization` (default `false`) forwards the browser `Authorization` header to ComfyUI when an authenticated remote upstream needs it.
- `comfyui_edit` accepts optional `expectedRevision` and `atomic`. A mismatched revision returns `WORKFLOW_CHANGED` without applying the edit; `atomic: true` restores the pre-batch canvas when an operation fails.
- Session mirrors keep `connectionId`, `activeTabId` and `graphSignature` so an edit can target the live panel connection, active tab and normalized UI workflow.
- Command channel keeps a bounded receipt cache and exposes `GET /api/comfyui/commands/status` so a late panel result can still be recorded after the tool wait ends.
- Panels send a stable `connectionId` with command poll and result posts.

### Changed

- Buttons and fields keep a visible edge. Ordinary actions use a hairline border and a fill that sits off the page; primary actions use the theme emphasis; navigation, close, and the Assistant toggle stay borderless; stop and cancel use a destructive style. Search fields, inputs, and selects use the same border in light and dark. Panels and cards stay flat.
- The workbench uses a flatter top bar. Workflow name, revision, and sync time open from the title; server status stays visible. Resource pages and the Assistant share the same spacing, type, and controls.
- **Discover** cards show the Civitai author’s description under the cover: two lines by default, and the full text when expanded. HTML is removed before display. `comfyui_library` search results omit that text.
- **Inputs** uses **Add to canvas** for the LoadImage action. Thumbnails open a larger preview.
- The Assistant input has no upload button. Paste a text, Markdown, or JSON file into the field.

- Removed the **Earlier DSH workflows** list from **Workflows**. Historical rows remain in DSH storage and are not deleted; the panel no longer lists, previews, downloads, or copies them. The `legacy` library action is gone. Install docs now mention `npm i -g @deepseek-ai/dsh` for installing DSH itself.


- The proxy no longer forwards `Authorization` to ComfyUI by default, so a DSH credential stays on the DSH origin. ComfyUI cookies are still forwarded. See SECURITY.md.
- Workflow sync, command-result, and upload body caps are named separately and documented in SECURITY.md.
- Only the panel connection that currently holds edit rights receives commands. A newly opened window of the same session takes those rights; a window that already lost them does not take them back by polling again. After the holder disconnects, another window can take over.
- Edit commands carry the Host's tab identity and graph signature so the panel can refuse an edit when the live canvas moved before Host revision caught up.
- When a panel has already claimed a command, a timeout, cancel, or unload returns `state: "unknown"` with `retryable: false` instead of telling the model to retry blindly.
- The panel caches each command result before posting it and resends the same payload on transport failure instead of re-running the command.
- Workflow load, tab switch and tab close report a claimed-but-unconfirmed command as `state: "unknown"` with `retryable: false`, like edit.
- The panel resends receipts the Host has not accepted after each successful command poll, without running the command again.
- `GET /api/comfyui/commands/status` sets `requestBody: "buffered"`, so DSH can dispatch the GET instead of answering an empty 400.

### Fixed

- Workflow sync only accepts mirror updates from the panel connection that currently holds edit rights. A later snapshot from a window that lost edit rights is rejected with `reason: "not_editor"` instead of overwriting the editor's graph. Sync posts include `connectionId`; when no holder exists yet, the first sync still establishes the mirror. The non-editor window shows a view-only hint from command poll.
- A window whose sync was rejected as `not_editor` posts its current graph once a command poll confirms it holds edit rights, including when that rejection arrives after the confirmation. A window that stays view-only does not keep retrying. A rejected snapshot is not shown as a successful sync.
- `comfyui_run` serializes seed calculation, `/prompt` submission, and seed-cursor commit per session so concurrent `increment` runs cannot reuse the same seed. GPU waiting stays outside that gate.
- When `expectedRevision` is set, `comfyui_run` rechecks the synced revision immediately before `/prompt` (after override validation) and returns `WORKFLOW_CHANGED` without queuing if the mirror moved.
- Recovering a lost `/prompt` advances the seed cursor like a successful submit, ordered by submission sequence so a delayed older recovery cannot roll a newer cursor back. Concurrent `comfyui_progress` lookups for the same `submissionId` share one in-flight recovery. Recovered mappings go through the bounded pending map. Immediate recovery with `wait: true` follows the same wait-and-attach path as a normal queued run.

- **Inputs** upload notices distinguish a new upload, an unchanged existing image, and a ComfyUI-renamed copy.
- **Models** empty state no longer tells you to click **Ask Assistant** when that button is absent, and can mention `models/<category>`.
- Civitai authorization errors use slightly larger alert text so the recovery hint is easier to notice.
- After **Save as new file** on the preview page, the success message stays and the form remains so you can save another copy without leaving.


- `comfyui_edit` with `atomic: true` refuses the batch with `ATOMIC_SNAPSHOT_UNAVAILABLE` when the editor cannot snapshot the canvas, instead of editing without a restore point and risking `rollback_failed`.
- `comfyui_run` temporary `overrides` use `/object_info` when available to check INT/FLOAT ranges and COMBO choices (for example steps, cfg, seed, sampler_name, checkpoint). Missing or incomplete node definitions still allow the previous scalar-only checks so a cache miss does not reject every override. Illegal values keep returning `INVALID_OVERRIDES` with per-field reasons.
- Unresolved `/prompt` intents stay in a bounded in-memory map (TTL 15 minutes, cap 32) so `comfyui_progress` can look them up by `submissionId`. Only lost responses that stay unknown are stored, so successful queue requests do not consume the cap. A recovered submissionId keeps its promptId for the same TTL and returns `recovered` again without re-claiming; agent dispose does not clear these intents because clear/compaction reuse the session id. The `submission_unknown` action text tells the model to pass `submissionId`.
- Lost `/prompt` recovery matches `extra_data.dsh_submission_id` exactly. The Host stamps that id on every queue request; a missing field stays `submission_unknown` instead of claiming a same-session prompt by create time.

## [0.16.0] - 2026-12-13

### Added

- **Workflows** offers direct canvas saving and a separate list of earlier DSH workflows with preview, JSON download and non-overwriting copy to ComfyUI.
- **Workflows** lists ComfyUI files, previews JSON and ZIP dependencies, and saves the canvas as a new file. **Discover** searches Civitai. **Inputs** uploads images and adds `LoadImage` nodes. **Outputs** lists this session’s recent runs and can copy an image to inputs. **Models** browses installed files. Names and missing dependencies can be added to an Assistant draft.
- The session tool `comfyui_library` searches Civitai, checks workflow dependencies and can save a new ComfyUI file without overwriting an existing one. It also lists inputs and installed models and copies saved output images to inputs.

### Changed

- The panel now accepts DSH 0.3.x, including 0.3.0-alpha.1. Each market entry keeps the DSH range declared by its release commit.
- The top bar uses labeled SVG icons to switch between seven pages. The editor keeps unsaved tabs open. Escape returns to **Canvas**, and **Discover** restores search results and scroll position.
- **Outputs** replaces **Latest run** with larger previews. Select a run thumbnail in the top bar to open the page.
- The panel and workflow tools now share ComfyUI’s `workflows/` directory. The load tool drops `source`. Older DSH records remain read-only.
- `comfyui_workflow_save` and `comfyui_workflow_import` require `overwrite: true` to replace an existing file.
- **Workflows** identifies its ComfyUI folder. The **Outputs** heading now aligns with the empty state and run details.
- **Settings** shows the server address and management mode. Check the directory, discard changes or save and start in one step. Saved startup changes are marked until the next start.
- **Outputs** puts the run selector above the preview. Switch back to the latest run or open the canvas from an empty history.
- **New session** opens a blank canvas tab beside the current one and starts a new conversation. It asks before clearing an unsent draft, preview or unsaved edit. A session change in another window can be deferred while editing.
- The Assistant answers `ask_user_question` in the sidebar, including a choice, custom text and skip, and the turn continues after the answer.
- **Ask Assistant** keeps the current page open. The Assistant sits beside it on wide screens and folds away on narrow screens when you select a page.

### Fixed

- Escape handles lost focus on workbench pages and closes the preview or file name form before returning to the canvas.
- Image uploads preserve the current list and filter. The search field has a clear button.
- Settings explain when launch changes take effect before saving, with a separate restart action for managed processes.
- **Open workflow** returns to the canvas and reuses the tab for the same file path. **Open copy** creates a separate named draft.
- Assistant edits now mark the tab as modified, so **Open workflow** keeps them instead of reloading the file.
- Remote and proxied connections no longer trigger local process management. Ambiguous listeners stay external. Profile commands survive panel restarts.
- A process that exceeds the startup timeout stays stoppable. Unloading cancels monitoring and leaves adopted processes running.
- A rejected settings write preserves the previous launch plan. The panel flags memory-only settings and keeps edits during status updates. Startup errors appear both on the canvas and in Settings.
- The Assistant leaves composition keys to the IME. On narrow screens, keyboard focus stays out of the covered page and Escape closes the open menu first.
- The editor accepts the authenticated owner passed by DSH WebServer. The Assistant reads the model catalog from the new `models` namespace when available.
- One missed health check of a panel-managed ComfyUI does not reload an editor that is already usable.
- If a settings request times out, the panel resumes status checks without repeating the action.
- Editing a setting clears the previous error on that page.
- Opening a local file checks whether it changed after preview. A change has to be confirmed again.
- **Outputs** can return to the previous page. Switching runs resets pagination and copy feedback. Run history shows submission times and an option to follow the latest run.
- A failed sort on **Discover** does not load further pages from the previous cursor.
- **Inputs** shows the uploaded image even when its filename exceeds the search limit. A new `LoadImage` includes the image in its dropdown.
- **Models** omits `custom_nodes`, `configs`, and `datasets`.
- **Models** keeps the selected category available for retry if loading fails.
- Assistant menus no longer cover a multi-line input.

## [0.15.0] - 2026-12-09

### Added

- Settings in the panel now accepts absolute paths for the ComfyUI input and output directories. They are passed as `--input-directory` and `--output-directory` on start; empty fields keep the ComfyUI defaults.
- **Run on CPU** in the panel Settings starts ComfyUI with `--cpu`, for a machine with no usable GPU.

### Changed

- The assistant column shows images a tool attached. A markdown image that points at a workspace file is named, instead of collapsing to a stray `!`.
- A failed start names the actual error, such as `Torch not compiled with CUDA enabled`, instead of the exit count or the whole log. ANSI color and a line cut off mid-word are left out. When that PyTorch has neither CUDA nor ROCm, the card and Settings say Run on CPU only starts it slowly, and that an NVIDIA card needs a CUDA build while an AMD card needs ROCm.
- A server that starts answering after a failed start clears the failed state, and the toolbar reports External again instead of keeping a stale start-failure card.
- The server status polls every ten seconds while ComfyUI is healthy, so a server stopped outside the panel no longer keeps its badge for half a minute.
- The install instructions name the Plugins page in the left sidebar, where Discover and third-party installs live, and state the Node.js 24.9 requirement.
- Verify the panel against `comfyui-frontend-package` 1.61.13, the frontend ComfyUI 0.47 ships. The `comfyui_status` frontend row and the integration notes name the new version.

### Fixed

- Loading or switching a workflow frames every node. FitView zooms to the selection and the frontend can restore a cached camera afterwards, which left the canvas at a high zoom on part of one node.
- Loading a workflow reuses the open draft tab instead of opening another "Unsaved Workflow". Opening a different file closes that draft when it has no edits. A modified draft stays open.

## [0.14.0] - 2026-12-03

### Added

- Drag the Assistant sidebar divider or use the arrow keys to resize it. Reopening the sidebar restores the chosen width.

### Changed

- Frame the editor and Assistant as separate panes on a shared workbench. The toolbar above the canvas shows the workflow name and server controls, and the run sheet shows each output preview above its filename, ahead of the prompt id. The Assistant opens over the canvas on narrow screens and leaves the transcript blank until there is a conversation.
- Tighten the workbench frame, use neutral tones for the ComfyUI mark and frame, and move the Assistant toggle to the right end of the shared toolbar.
- Center the content of the stopped, failed, and stalled cards. A failed start shows its log path separately.
- Give Settings and Latest run the same panel width, frame, and header. The Settings directory field and action row have no divider between them.
- Use a text label for Latest run, and keep toolbar labels visible when the bar wraps. The Assistant toggle is an icon.
- Keep a run output’s filename and download link on one line. A long name is truncated.

### Removed

- The **Check workflow** toolbar button. `comfyui_workflow_check` and workflow import still report missing nodes and models.

## [0.13.0] - 2026-12-02

### Added

- **Latest run** keeps this session’s ten most recent runs across a DSH restart. It shows whether ComfyUI is unreachable, still being checked, or no longer confirms the run, and downloads saved images and videos.
- **Check workflow** reports missing node types and model inputs for the current workflow or a saved slot. Importing a workflow runs the same check.

### Fixed

- Continue following long queued and running prompts. The 30-minute `lost` threshold applies while ComfyUI cannot confirm the prompt.
- Include `node_errors` in `comfyui_run` results when ComfyUI accepts a prompt with some invalid outputs.

## [0.12.0] - 2026-12-01

### Added

- `comfyui_outputs` returns images from an earlier run in the same session,
  without queueing another prompt. It can report metadata, attach up to four
  images, or save them in a new directory in the session workspace.

### Changed

- An edit stops at the first failure and reports the completed count, failure
  index and reason, and either the revision the Host accepted or a sync error.
- A confirmed queue deletion ends a waiting run and is remembered across Host
  restarts when storage saves it. An interrupt request has its own pending
  result. Progress and cancel only see prompts owned by the calling session.
- The canvas session can report status and list workflows before its first
  graph sync. Reading, editing, and running still wait for that sync.
- The column beside the canvas follows the DSH session stream when the Host
  provides one. A failed, cancelled, or queued turn is not shown as still
  thinking.
- The Chinese and English guides have a shorter quick start and new screenshots
  of the panel, slash menu, and settings.

### Fixed

- Concurrent requests share one ComfyUI desk session on first open. New switches
  the canvas and conversation only after the new session's agent is ready.
- Cancelling a panel command removes it when the browser has not taken it yet.
  Unloading the plugin ends commands and long-polls that are still waiting.
- A profile without `storageDomain` no longer leaves the first panel open
  waiting. Workflows stay in memory until the domain is available.
- A late `execution_start` leaves a finished run in its terminal state.
- After ComfyUI restarts, progress and cancel default to the new run even when
  the server resets its queue numbering.

## [0.11.0] - 2026-11-18

### Fixed

- On Windows, a ComfyUI that was already running showed as stopped instead of
  external. Naming the listener needs `ss`, `lsof`, or `/proc`, and Windows
  has none of them, so the pid was unknown and the snapshot read that as "no
  server". The state now says external with no pid, and goes back to stopped
  once the upstream stops answering.
- The comfy-cli lookups build their paths the way the platform they describe
  builds them, rather than with the Host's separator. On Windows a POSIX home
  came back with backslashes, which broke the discovery assertions and the
  candidates they compared.
- A finished run is no longer left running when the next status arrives in
  the same burst. Cancel reports that the prompt was not queued or running,
  instead of claiming an interrupt ComfyUI did not perform.
- An edit, load, or tab change fails when the Host did not receive the
  graph. A slower sync cannot overwrite a newer one, and a long editor file
  name no longer rejects the whole sync.
- Start adopts a ComfyUI this checkout is already serving, so Stop can reach
  it. A server this plugin does not own still cannot be stopped, and one that
  has already exited says it is not running.
- A screenshot that does not fit the command channel is shrunk, or the
  command fails, instead of being dropped. An empty workflow no longer toasts
  "Empty canvas" on load.
- A non-numeric `supervise` timing value fails at load instead of disabling
  the restart limit.
- The panel no longer warns when the ComfyUI frontend is not the verified
  version. `comfyui_status` still reports the mismatch.
- The permission menu shows the same three modes as the native picker:
  read only, workspace write, and full access, with full access asking
  before it switches.
- The model and permission menus read `remote.session` and
  `remote.permissionPresets`, which are their own services. Reading them off
  `remote` threw, and the throw was shown as an empty list. The current
  permission comes from the session's `permissions` projection, and choosing
  one submits `/permission`, which is the command the native picker runs.
- The transcript's "earlier turns" line follows the history page's `hasMore`.
  A page of 40 records is not truncated when that page is the whole session.

### Added

- The plugin's page speaks the UI language: `locale/en.json` and `locale/zh.json`
  carry the package's title, description and the README to show, so DSH reads
  `README_en.md` for English and `README.md` for Chinese instead of always
  showing the front page.
- The right column renders markdown: headings, lists, fenced code with its
  own copy control, tables, quotes, and inline code, bold, italic, strike,
  and links. Everything is built as elements, never as HTML, and a link
  whose scheme is not http, https, or mailto stays text.
- An assistant turn has a copy control, and a send that failed offers Retry
  instead of making the reader retype the line.
- The column reports what it is doing: a Working badge in the header, a
  thinking indicator while a reply is due, and a faster transcript poll
  while one is.
- A new conversation stays in the header; the native plus menu never held one.
- Each turn carries its time, and a reply its output tokens.
- The transcript route reports when the session holds more turns than the
  column was given, and the column says so at the top instead of starting
  mid-thread.

### Changed

- The settings dialog puts "Start with DSH" and Save on one row. A save that
  landed says so beside the title and then stops, instead of leaving no answer
  or a note that outlives the value it described.
- A slash typed into the composer opens the session's commands the way the
  native composer opens them: two sections, each row a glyph, a name, and what
  it does; typing on filters the list and the arrow keys move through it. The
  plus button is gone. A command that takes an argument is put into the line to
  be finished there instead of running bare and answering with its usage line;
  one that takes none runs where it is and reports its own answer in the
  column. The menu carries the commands that act on this canvas: the model, the
  permission, and feedback are left out — the first two are the chips beside the
  field, and all three still run when the line is typed.
- A submitted line that starts with a slash runs as that command, rather than
  being sent to the model as a prompt.
- The model and permission chips carry the session's current values again, and
  their pickers list the choices. Their remote namespaces used to be read once
  while the client was still starting, before the plugins that own them had
  registered, so both read as empty for the life of the page.
- The collapse icon beside New mirrors the column it collapses: the dock is on
  the right of the canvas, and the glyph now shows its divider there.
- A message's time, token count and copy control sit under the bubble rather
  than inside it, and are there without hovering. A time the reader has to
  point at is a time the column may as well not carry.
- The empty column's hint is the editing hint only; it no longer also promises
  that replies render as markdown.
- A tool call is a card: its name, whether it finished, how long it took, and
  (expanded) the arguments it was called with and the result it returned. A
  call and its result are one card, not two lines.
- The column follows new turns only while the reader is at the bottom.
  Scrolled up, it leaves their place and offers Jump to latest.
- The package's front page is Simplified Chinese, `README.md`; the English
  README is `README_en.md`. Each links the other by absolute URL, so the switch
  works on npm as well as on GitHub. Both are now a feature tour with
  screenshots of the panel, the command menu and the settings sheet, and the
  repository has a 1280×640 social preview.
- `docs/` keeps only what a user reads (`supervise.md`); the ComfyUI surface,
  the client check loop and the release sequence moved to `dev/`.

## [0.10.1] - 2026-11-09

### Added

- A portable Windows build starts from the panel: choose the folder the
  archive was unzipped into and it is saved as the `ComfyUI` checkout inside,
  the `python_embeded` beside it is used as the interpreter, and the launch
  passes the same `--windows-standalone-build` its own launcher does.
- A card with no folder says where a ComfyUI comes from and links to
  `docs.comfy.org/installation`. Without it, someone who had never installed
  ComfyUI was told to pick a folder that did not exist yet.

### Changed

- A stopped server with no folder chosen now says to open ComfyUI first (desktop
  app or portable build) and offers the folder as the alternative. Opening
  ComfyUI is what most people do; choosing a folder is only for letting the
  panel start it.
- The server controls are a flat bar over the bottom centre of the canvas,
  where ComfyUI keeps nothing, instead of a chip over its bottom-left settings
  and frame-rate readout. Nothing hides behind a menu: Start, Stop, Settings,
  and Cancel are one click away.
- The bar always holds the same three buttons — Start, Stop, Settings — with a
  command that does not apply greyed out and explained on hover, instead of the
  set changing with the state. Restart is gone: Stop then Start covers it.
  Settings is a word, not a gear. Fit and manual Sync are gone (ComfyUI's zoom
  menu frames the view and the panel frames it on load; the panel syncs every
  second).
- The ComfyUI folder is no longer guessed from a private list (`~/ComfyUI`,
  `~/workspace/ComfyUI`). Detection now reads what the official tools record:
  `COMFYUI_HOME`, then comfy-cli's `default_workspace` and `recent_workspace`
  in `~/.config/comfy-cli/config.ini`, then the one directory comfy-cli itself
  installs into (`~/comfy/ComfyUI`). Nothing recorded means an empty field.
- Status labels lost their trailing ellipsis: `Starting`, `Checking`, and
  `Starting ComfyUI` instead of `Starting…`, which read as a sentence that was
  still going.
- The bar says `Running` as soon as the server is up, instead of
  `Running · connecting… Ns` while the embedded editor boots: that phase is the
  stage overlay's to report, and the compound label read as if the server were
  the thing still connecting. A broken bridge still reads `Running · Bridge
  error`.
- The panel control is called Settings, not Server settings. Settings holds
  configuration only — the folder, **Start with DSH**, Save — because the bar
  already says what state the server is in.
- The assistant composer matches the media desk: a soft card, a hairline
  ring while it is focused, a borderless field that grows with the text, and a
  32px round send button centred on the line it sits beside.
- The open Assistant dock collapses with the same panel icon the DSH shell
  uses for its sidebar, at 17px, instead of a text chevron.
- The collapsed Assistant tab uses the same glass as the bottom toolbar, the
  same pill radius and hover wash. Its zero-width dock no longer keeps a
  backdrop root of its own, which had made the tab paint dark while the
  toolbar painted light.
- Reload and Open in new tab are gone. Stop then Start is the recovery, and the
  editor is replaced on the way; the second tab also fought the panel over
  which editor the session mirrors.
- Settings is a glass sheet attached above the bar — the directory, **Start
  with DSH**, Save — instead of a form that pushed the canvas down.
- A stopped server shows a card with the mark, the reason, and the folder,
  instead of a bare line of text. The card carries no buttons: the bar below
  owns Start and Settings, and a second copy only asked which one was real.

### Fixed

- A start that fails says why on the card (`ComfyUI did not start` plus the
  error), instead of the same "not running" line as a server that was never
  started. The log path is shown beside the folder when the error does not
  already name it.
- Starting, restarting, or reloading the editor no longer asks "leave this
  page?": the panel replaces the iframe element instead of navigating it, so
  ComfyUI's unsaved-changes guard never fires on a reload the user did not
  request.

## [0.10.0] - 2026-11-08

### Changed

- The ComfyUI page opens from the left sidebar. The editor fills the main
  column, and an assistant sits on the right. That column talks to one real
  session, so the model can use the existing tools, and the column shows that
  session's replies and tool calls.
- The server controls are a chip at the bottom-left of the canvas. The sidebar
  entry uses the official single-colour ComfyUI mark. Collapsing the column
  leaves a tab on the right edge.
- Archiving that session, or pressing New, starts another one. The previous
  session keeps its history.

## [0.9.1] - 2026-11-04

### Added

- A Simplified Chinese README, `README.zh-CN.md`, linked from `README.md`.

## [0.9.0] - 2026-11-04

### Added

- Two tab tools: `comfyui_workflow_switch` moves the editor to another open tab
  without losing its unsaved edits, and `comfyui_workflow_close` closes one after
  the user has asked for it — a tab with unsaved changes opens ComfyUI's own
  save dialog, and a temporary tab with unsaved changes is refused.
- The panel reports its open tabs with every sync: `comfyui_status` lists them
  (`name`, `path`, `temporary`, `modified`, `active`), and the digest line names
  the count and the active one when more than one is open.

### Changed

- `comfyui_progress` returns `history` only for a prompt id the Host is not
  already watching; a watched prompt carries its outputs on `hostRun`.

### Fixed

- Loading a workflow keeps it in its own tab instead of opening a second,
  "Unsaved Workflow" one beside it.
- The Host accepts the canonical spelling of a node id (`"9"`) in a synced
  projection, so a panel that sends live LiteGraph ids still reaches the model.
  Any other spelling (`"09"`, `"9.0"`) drops that node only.
- A run the Host started keeps its session inside the run tracker. A run that
  settles after its agent is gone can no longer be written back into a fresh
  agent for the same session.

## [0.8.1] - 2026-11-03

### Added

- Releases can be cut from GitHub Actions: Actions -> release -> Run workflow
  runs the suite, creates the version and market-index commits, tags the index
  commit, and creates the GitHub Release. Publishing to npm stays a manual
  `npm publish` from the released tag.

## [0.8.0] - 2026-11-03

### Added

- `comfyui_status` gains `diagnostics`: one row for each layer between the
  model and a run (`upstream`, `frontend`, `panel`, `commandChannel`,
  `storage`, `supervisor`, `workflow`), with a one-sentence `detail` and an
  `action` when that layer is broken. It is built only from facts the status
  call already read, so the report sends no extra request.
- `comfyui_run` with `wait=true` returns a successful run's output images as
  image attachments beside the text result (up to four `type: 'output'` files,
  20 MB each), so the images appear in the conversation. A missing attachment
  service, an unreadable or unsupported image, or a model route that does not
  declare image input falls back to the text result with the file names, so an
  image failure never loses the run.
- `comfyui_workflow_list` now also lists the `.json` workflows in ComfyUI's
  user `workflows/` directory, and `comfyui_workflow_load` loads one by name
  with `source: "comfyui"`. Names are paths below `workflows/` without the
  extension; a saved slot wins when both share a name, and `source` picks one
  explicitly. A failed `/userdata` read leaves the slots in place with a
  `warning`.
- `comfyui_run` attaches the session's UI workflow to `/prompt` as
  `extra_data.extra_pnginfo.workflow`, so `SaveImage` writes it into the PNG's
  text metadata and dragging the image back into ComfyUI restores the graph.
  The API prompt is not attached.
- New `comfyui_cancel` tool interrupts the run this session queued, or a given
  prompt id, through `POST /interrupt`; a prompt that already finished is a
  no-op. Copying output files to a chosen path is still missing.
- `comfyui_run` no longer goes dark when the panel closes. The Host polls
  `/queue` and `/history/{id}` for every prompt the tool queued, writes the
  state into the session's run record, and `comfyui_progress` returns it as
  `hostRun` with the output file names. A queue read that fails keeps the last
  status and retries; after 30 minutes the tracker stops and reports `lost`.
  Panel step progress still needs the panel, and the tracker ends with the
  plugin.
- The top bar shows the latest preview from the editor's `b_preview` and
  `b_preview_with_metadata` events as a thumbnail. A new preview replaces the
  old one and revokes its object URL; preview Blobs stay in the page and are
  never posted to the Host.
- `progress_state` reduces to the running node on the bar (`node 12 · 14/20`),
  elapsed seconds tick while a run is active, and `executed` output file names
  appear in the run line's tooltip. Runs without `progress_state` keep the
  existing `progress` readout.
- A running prompt this session queued gets a `Cancel` button. It POSTs
  `/comfyui/interrupt` with that `prompt_id`, disables itself as
  "Cancelling…" until the editor reports the interruption, and reports a
  failed request in the run line instead of throwing.

### Changed

- `comfyui_cancel` removes a prompt that is still waiting in the queue instead
  of interrupting the running one, and its result says which happened
  (`action: "deleted"` or `"interrupted"`). The Host also starts its own watch
  for a run the panel's Queue button started, from that run's execution events,
  so `hostRun` keeps updating after the panel closes. If a successful Cancel
  never gets the matching interruption event, the bar's button becomes usable
  again after 10 seconds and the progress line keeps its numbers.

### Fixed

- A ComfyUI that starts after the plugin, or survives a plugin reload, is now
  adopted as soon as the panel or `comfyui_status` sees it healthy. Before,
  adoption was attempted once at load and such a server stayed `External`
  forever, with no Stop or Restart. A listener whose working directory is not
  the configured checkout is reported as `external` with its pid instead of
  the contradictory `stopped`.

## [0.7.2] - 2026-11-02

### Added

- A ComfyUI that reports a frontend version other than 1.57.1 shows a panel
  notice. The panel keeps working. A server that omits the field is left alone.

### Changed

- The panel path is fixed at `/comfyui`. A profile patch that sets another
  `prefix` fails plugin load instead of serving the proxy where the panel
  never opens.
- Adopting an already-running ComfyUI no longer requires Linux `/proc` when
  `lsof` can name the process working directory. The panel looks for
  `.venv/Scripts/python.exe` on Windows.
- The npm package ships `docs/comfyui-bridge.md` and `SECURITY.md`, and no
  longer ships `scripts/dsh-web.sh`. That script stays in the repository for
  maintainers.

### Fixed

- `npm test` no longer fails because the current account name or hostname is an
  ordinary word in the tree. Path leaks are still rejected. The pre-commit hook
  keeps the stricter word scan (`DSH_HYGIENE_STRICT=1`).
- A workflow name that came from a file is dropped when the editor no longer
  holds that file. A name a tool gave the canvas stays. The editor tab is
  renamed with the frontend's own path, so Save stays under `workflows/` and
  the modified dot does not freeze.

### Security

- The proxy strips the DSH session cookie (`dsh-auth-…`) before forwarding a
  request to ComfyUI. Other cookies and `Authorization` are still forwarded;
  point `upstream` at a server you trust. See SECURITY.md.

## [0.7.1] - 2026-10-31

### Added

- Workflows have a name that the panel, the model, and the saved slots agree on.
  The session record carries an optional `name`; the panel bar shows it, the
  runtime-context digest reads `rev … · "name" · …`, `comfyui_status` includes
  it, and `comfyui_workflow_list` marks the slot the session is editing.
  `comfyui_workflow_save` and `comfyui_workflow_load` set it, and the panel
  reports the name the editor would save under when the user opens or saves a
  file in ComfyUI. A name only reaches the editor's tab when ComfyUI already
  holds `<name>.json`, so the panel never points Save at a path that does not
  exist; a reload of a named session no longer looks like a nameless
  "Unsaved Workflow".

### Changed

- `npm test` now runs the real-runtime contract when a built DeepSeek Harness
  checkout is next to this repository, so a DSH API drift fails the next
  ordinary test run instead of sitting unnoticed until a release. A machine
  without the checkout skips it, as CI does.
- Host smoke takes its five ports from `DSH_COMFYUI_TEST_PORT` (default 18188),
  so several checkouts, such as parallel worktrees, can run the full suite
  without colliding.

## [0.7.0] - 2026-10-31

### Added

- Saved workflows are now a first-class feature. `comfyui_workflow_save` stores
  the session's synced graph under a name in a new `workflows` table of the
  `dsh_comfyui` domain, `comfyui_workflow_list` reads the slots back,
  `comfyui_workflow_load` replaces the open panel's graph through the command
  channel, and `comfyui_workflow_export` / `comfyui_workflow_import` move UI
  workflow JSON to and from files. Only `load` needs the panel open, and the
  file tools work in a session that has already synced or restored a workflow.

### Fixed

- `comfyui_workflow_load` waits for the frontend's own `loadGraphData` and the
  following sync, so the Host's mirrored workflow is the loaded one when the
  tool returns. A failed state POST rejects the load instead of reporting
  success over a stale mirror, and a page still running the previous client
  answers the command as an empty edit, which the tool also reports.
- `npm run contract` mounts the native tool executor the current DSH composition
  requires and drives tools through the batch API, so the real-runtime check
  runs again; it now covers saving, listing, exporting, importing, and loading a
  named workflow.

### Security

- Export and import paths must stay inside the session workspace; a relative
  path resolves against it and a path that escapes it is rejected instead of
  letting the tool read or overwrite arbitrary files.

## [0.6.11] - 2026-10-31

### Changed

- A panel edit or screenshot gives up after 20 s / 15 s instead of 45 s / 30 s.
  The panel answers in milliseconds when it is there, and the old budget only
  made a closed tab feel like a hang.
- The bar polls the server status at the pace the state deserves: 1 s while a
  start is in flight, 30 s once the server runs healthy, 5 s otherwise. A start
  is the one transition the panel cannot see any other way, and polling for it
  every five seconds left `Starting ComfyUI…` on screen after the editor was
  already usable.

### Fixed

- Disposing a session now ends everything its panel was still holding. DSH
  emits `agent/disposed` on clear and compaction too, and the same session id
  comes back with a new agent; a queued edit used to wait out its timeout and
  could be handed to the next panel, changing a graph the model no longer
  believed it touched. The queued command, the parked long-poll, the run
  record, and the seed cursors go with the agent; the canvas stays in
  `sessions` and in storage.
- The first sync tick no longer reads the editor's graph before ComfyUI
  initializes it. The frontend logs `ComfyApp graph accessed before
  initialization` and the bar showed a `Bridge error` chip until the next tick;
  the panel now asks `isGraphReady` first, and an older frontend without that
  flag behaves as before.
- `npm run ui` clicks the sidebar tab entry itself instead of a coordinate
  sampled while the right sidebar was still sliding open, which missed the
  entry and reported a timeout.

## [0.6.10] - 2026-10-23

### Changed

- The README's limits now say what happens to an adopted server instead of
  leaving the unload behaviour to be discovered.

### Fixed

- Unloading the plugin no longer stops a ComfyUI it *adopted* — a server that
  was already running when the plugin loaded, or the plugin's own child from
  before a Host crash. Only a child spawned in this plugin lifetime is stopped.
  The previous code killed any process it had attached to, including one the
  user started by hand, which contradicted the comment above the unload hook.
- A supervisor that spawns a replacement for an adopted pid marks it owned
  again, so the next unload does stop that child.

## [0.6.9] - 2026-10-23

### Added

- The state summary — and with it `comfyui_status` — now says whether the panel
  has reported the editor's socket id (`clientIdKnown`). That id is what a run
  is addressed to, and when it is missing the editor shows nothing about the
  run while the image still lands on disk; the model could not tell the two
  apart from the summary before.
- `npm run typecheck` runs the TypeScript checker over every `.js` and `.mjs`
  file (`allowJs` + `checkJs`), and CI and the pre-commit hook run it next to
  `npm test`. A mocked test cannot see a call site that drops an argument; the
  checker can, and the sync that queued every run under an id no socket owned
  was exactly that.
- `npm run ui` now asserts that the socket id reached the Host: it asks
  `/api/comfyui/state` from the page for the session it opened and requires
  `clientIdKnown`, so the same break is caught at the browser level and not
  only in the type annotations.

### Changed

- The sidebar entry reads `ComfyUI, shared with the model` /
  `与模型共用的 ComfyUI`: one line, no full stop, like the other sidebar tabs.
- The README and the npm description are English only. The Chinese quick start
  sat between two English sections, and npm metadata cannot carry two languages;
  the market index keeps `description.en` and `.zh` for the card.
- `test/ui/README.md` explains how to run the check on a machine that hands
  over neither the launch address nor a working browser, and `AGENTS.md` lost
  the one paragraph the tools already enforce and gained the client-bundle
  caveat a directory rename runs into.
- The docs describe the plugin that exists: the README no longer claims a
  ComfyUI WebSocket of the panel's own, the pre-commit hook is not credited with
  `npm run contract`, `AGENTS.md` marks only what `npm run ui` actually asserts,
  and `test/ui/README.md` stops promising that the panel starts a stopped
  ComfyUI by itself.

## [0.6.8] - 2026-10-23

### Fixed

- Read execution events from the editor's own event bus instead of opening a
  ComfyUI WebSocket of the panel's own. That socket never received anything but
  `status` broadcasts — no prompt queues under its id — so the run record, the
  digest's run segment, `comfyui_progress` and the completion shown in the bar
  all stayed empty while the editor itself ran fine.
- A run that was joined after its `execution_start` — a reload, or the editor's
  socket reconnecting mid-generation — now reads as running instead of staying
  `queued` until the image is already on disk.
- An edit whose tool call timed out is no longer replayed: `comfyui_edit`
  removes it from the queue when it gives up, and a poll discards any command
  older than 60 s. A panel that reconnected later used to apply the edit with
  no tool call left to own the result.
- `increment` and `decrement` now continue from the seed the previous run used.
  The panel keeps showing its own seed, so every tool-driven run started from
  the same number and quietly reproduced the image.
- A sync that a newer one has superseded is dropped before it is posted, so two
  overlapping pushes cannot leave the Host holding the older graph under the
  higher revision until the next forced sync 30 s later.
- `npm run ui` can open the panel again: its coordinate waits returned `true`
  instead of a point, so the click went out with no position. It also asserts
  that an execution event dispatched on the editor's bus reaches the bar.

## [0.6.7] - 2026-10-23

### Added

- Add `comfyui_edit` op `move_node`: repositioning a node no longer means
  removing and re-adding it, so a relayout keeps every link and widget value.
  A batch now takes up to 128 operations, so a whole rebuild fits in one call
  instead of a remove/add batch followed by a link batch.
- `comfyui_edit` answers with the graph's `nodes` and `links` counts, so a batch
  that half-applied is visible in the result instead of in the next status read.
- Add `comfyui_screenshot`: the panel serializes its editor canvas to a PNG, the
  Host writes it to the temporary directory, and the tool returns the path.
- `comfyui_graph_read layout=true` reports `overlaps` and `tight` pairs computed
  from the boxes, and `missing` nodes without a `pos`/`size`.
- Add `npm run shot -- workflow.json`: render a workflow file to a PNG in a
  headless browser, framed the way the editor frames it, with the same overlap
  verdict (exit code 2 when boxes overlap).

### Removed

- Drop the session-header `ComfyUI` shortcut. The panel stays reachable from
  the right sidebar: its guide lists every registered tab type, and the tab
  is restored once opened. The header row keeps only DSH's own controls, so
  the plugin no longer injects a button into a conversation's title bar.

### Fixed

- Fix `comfyui_run` queueing with a client id no socket owned, which put a
  tool-driven run's image on disk and nowhere in the panel: the sync now
  reports the id the embedded editor connected with (its `api`, else the
  iframe's `window.name` / `sessionStorage`), so the queue entry, node
  progress, preview and history all show up in the editor again.
- Fix the panel spinning forever on `Loading the editor…` while ComfyUI is
  stopped: the stage now follows the server snapshot, so a stopped server shows
  `ComfyUI is not running` with Start and Server settings, a starting one shows
  elapsed seconds, and a frontend that never exposes `comfyAPI.app` after 45 s
  offers Reload instead of an endless spinner.
- `test/ui/browser.mjs`: `waitFor` no longer times out when the expression
  evaluates to an object (the answer is coerced before it crosses the DevTools
  protocol), and `findBrowser` names the paths it looked at.

## [0.6.6] - 2026-10-22

### Added

- Host a plugin market index at `market/index.json` (`npm run market`) and
  document installation through Settings → Plugins → Discover.
- Add `npm run ui`: a dependency-free headless check of the panel in a real
  browser. It starts a scratch session, mounts the tab, and asserts that the
  editor boots, counters match the graph, zooming does not count as an edit, a
  widget edit bumps the revision once, and Fit frames the graph. See
  `test/ui/README.md`.
- Add `test/repo-hygiene.mjs` to `npm test`: it fails when the tree or any
  commit contains a home directory, the local account, or the hostname.
- Add a GitHub Actions workflow that runs `npm test` on Node 22 and 24.
- Document the ComfyUI integration surface in `docs/comfyui-bridge.md`: the
  `comfyAPI` shim, string ids, `extra.ds`, the camera math, command ids, and
  `server.client_id`.
- Publish counters, revision, and sync time as `data-*` attributes so the UI
  check does not parse localized bar text.
- Add `test/market-index.mjs`: validates the index with the real DSH
  validator and pins every version to a commit that exists here.

### Changed

- Publish as **`dsh-comfyui-panel`** (MIT). The package was `@local/dsh-comfyui`,
  a local-only name; every id that names the plugin moved with it.

### Fixed

- Drop a machine-specific path from the client-ops test fixtures.

## [0.6.5] - 2026-10-22

### Changed

- Fit uses ComfyUI's own `Comfy.Canvas.FitView` command instead of a local
  reimplementation, so it frames the selection when there is one and matches
  the button in the editor's corner.
- The fit button is named after that action ("Zoom to fit" / "缩放以适应").

## [0.6.4] - 2026-10-22

### Changed

- Trim the panel bar so it does not compete with the editor: 26 px, smaller
  buttons, counters before tools.

## [0.6.3] - 2026-10-22

### Changed

- Show the sync clock and a toast naming what changed, instead of internal
  wiring details.
- Format the sync time without a locale guess.

## [0.6.2] - 2026-10-22

### Added

- Explain the panel while it boots: a spinner with elapsed seconds, a
  "ComfyUI is not running" state with a Start button, and an explicit loading
  message instead of a white rectangle.

## [0.6.1] - 2026-10-22

### Fixed

- Normalize LiteGraph string ids so the model-facing projection survives every
  sync.

## [0.6.0] - 2026-10-22

### Fixed

- Queue tool-driven runs as the panel's own socket (`server.client_id`), so the
  run appears in the panel's queue, previews, and history.

## [0.5.2] - 2026-10-22

### Changed

- Randomize the seed a tool-driven run queues.

## [0.5.1] - 2026-10-22

### Changed

- Order the bar by what each click does.

## [0.5.0] - 2026-10-22

### Changed

- Move the server lifecycle (start/stop/restart) into the panel's top bar and
  keep configuration in the settings section.

## [0.4.3] - 2026-10-21

### Fixed

- Stop counting zoom, pan, and panel resize as workflow edits: `extra.ds` is
  stripped before comparing revisions.
- Adopt a ComfyUI that was started outside the plugin instead of launching a
  duplicate, and hide Stop/Restart for it.

## [0.4.2] - 2026-10-21

### Changed

- Open the Server settings section only when the user asks; an unhealthy
  upstream no longer expands it.

## [0.4.1] - 2026-10-21

### Added

- Add the pre-commit hook, the executable host smoke test, and the real-runtime
  contract test.

## [0.4.0] - 2026-10-21

### Added

- Manage the ComfyUI process from the panel: start, stop, restart, remember the
  checkout directory, and start with DSH.

## [0.3.0] - 2026-10-21

### Added

- Project the workflow for the model, register tools per session, persist state
  in the `dsh_comfyui` domain, and supervise the process.

## [0.2.0] - 2026-10-21

### Added

- Add the Host-to-panel command channel and the graph edit tools.
- Fall back to the most recent panel when a session has none.
- Reconnect the panel event socket and resync periodically.

## [0.1.0] - 2026-10-21

### Added

- First working panel: `/comfyui` HTTP + WebSocket proxy, same-origin iframe,
  workflow and event bridges, run tools, and hashed asset caching.

[Unreleased]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.25.0...HEAD
[0.25.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.11...v0.7.0
[0.6.11]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.10...v0.6.11
[0.6.10]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.9...v0.6.10
[0.6.9]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.8...v0.6.9
[0.6.8]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.7...v0.6.8
[0.6.7]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/v0.6.6...v0.6.7
[0.6.6]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/b8cbce40bf4ab2ec87e9c8afb4de7ae01696b45c...v0.6.6
[0.6.5]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/774bb8f3e71845e05e2721bf6e1f29fa74f15d6d...b8cbce40bf4ab2ec87e9c8afb4de7ae01696b45c
[0.6.4]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/63ed6aeb877f1ce4880b374415a91b1dde4fe683...774bb8f3e71845e05e2721bf6e1f29fa74f15d6d
[0.6.3]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/e3cc22590109353d289080e7a33a9e4ed3df9d11...63ed6aeb877f1ce4880b374415a91b1dde4fe683
[0.6.2]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/edd4ab6982ed51e43a1bb1e57be0c28446554922...e3cc22590109353d289080e7a33a9e4ed3df9d11
[0.6.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/7903a6b74940ea9f497b2ddac8a37a4292411849...edd4ab6982ed51e43a1bb1e57be0c28446554922
[0.6.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/36284e9b7a8059d5ab4d7e310d339298c61f2ee2...7903a6b74940ea9f497b2ddac8a37a4292411849
[0.5.2]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/574d09b373f130c2d1d646ab558fe77ee6036bd3...36284e9b7a8059d5ab4d7e310d339298c61f2ee2
[0.5.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/174f466797015f7815a9f9b57e9b575db8e19684...574d09b373f130c2d1d646ab558fe77ee6036bd3
[0.5.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/74484dd9e3092d47b2fd3a79fd8f8223f8186250...174f466797015f7815a9f9b57e9b575db8e19684
[0.4.3]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/63fa318bc4f92f17835349ecd74f89e499c3a2c8...74484dd9e3092d47b2fd3a79fd8f8223f8186250
[0.4.2]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/893a36d64d453e5812da1e2f540f00b90917ec72...63fa318bc4f92f17835349ecd74f89e499c3a2c8
[0.4.1]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/f6c25df33445a48869034cabfc749a87dd52dd83...893a36d64d453e5812da1e2f540f00b90917ec72
[0.4.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/3fe3c63e9f037fcebcf206b9f84a454d6664720d...f6c25df33445a48869034cabfc749a87dd52dd83
[0.3.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/0e24c7d1b07e9189ed8c6944585690eb5dba4969...3fe3c63e9f037fcebcf206b9f84a454d6664720d
[0.2.0]: https://github.com/Natsubrei/dsh-comfyui-panel/compare/20094cd382784dd7dfc4b474221b71e5a5c57e3a...0e24c7d1b07e9189ed8c6944585690eb5dba4969
[0.1.0]: https://github.com/Natsubrei/dsh-comfyui-panel/commit/20094cd382784dd7dfc4b474221b71e5a5c57e3a
