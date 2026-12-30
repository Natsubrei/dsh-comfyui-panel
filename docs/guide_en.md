# User guide

[Project home](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/README_en.md) · [Configuration and troubleshooting](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md) · [Assistant tools](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/tools_en.md) · [简体中文](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/guide.md)

[Quick start](#quick-start) · [Assistant](#assistant) · [Workflows and preflight](#workflows-and-preflight) · [Discover and import](#discover-and-import) · [Inputs and models](#inputs-and-models) · [Runs and outputs](#runs-and-outputs)

## Quick start

1. Open **ComfyUI** from the DSH sidebar. The panel connects to `http://127.0.0.1:8188` by default. To use another port or a remote server, [change the connection address](https://github.com/Natsubrei/dsh-comfyui-panel/blob/main/docs/configuration_en.md#change-the-connection-address). You can open workflows once the top bar shows **Server online** or **External**.
2. If a local ComfyUI is not running yet, open **Settings**, enter the ComfyUI directory, click **Check directory**, then **Save and start**. With a saved directory, click **Start** right on the canvas.
3. Pick a file under **My workflows**, click **Preview**, then **Open workflow**. If the file is on your computer, click **Import JSON / ZIP**, check it, then choose **Open as draft**.
4. Once the workflow syncs, click **Explain this workflow** or **Check missing dependencies** in an empty **Assistant** conversation, review the draft, and send it. With the character-sticker workflow from the homepage, try “Change the character's pose to a heart gesture, run it once, and show me the result”.

Click the workflow name in the top bar to see node count, workflow revision, and last sync time. Switching pages keeps your camera view and canvas edits. Press Esc to return to the canvas. While prefilling or typing a file name, the first Esc exits that operation. The panel follows the DSH theme; canvas colors are set separately inside ComfyUI.

## Assistant

Click the assistant icon at the right of the top bar to expand or collapse the conversation. On wide screens, drag its left edge to resize, or focus the divider with Tab and press Left/Right. On narrow screens the assistant starts collapsed. With it open, Esc closes menus first, then collapses the dock.

Empty-conversation suggestions follow the canvas. When disconnected, you can ask for connection troubleshooting. With a blank canvas, ask for a saved workflow recommendation. Once nodes are present, ask for an explanation, a dependency check, or a parameter to try first. Clicking a suggestion only fills the draft, and suggestions hide once you start typing.

### Reviewing assistant edits

Try asking “Set the sampler to 24 steps and change the seed to 123. Don't run it yet.” The panel lists actual changes above the composer. Click the heading to collapse the list. A node name locates and highlights that node on the canvas while its tab is still active; otherwise the panel asks you to switch back to that tab first. Deleted nodes and groups have no location button.

When the assistant finishes, choose an action.

- **Keep** dismisses the review and leaves the canvas as it is. Save the workflow separately to write a file.
- **Undo turn** asks for confirmation before restoring the active tab to its state before the first edit. Pan, zoom and selection are ignored. The panel blocks a restore if the canvas changed, another tab is active, or this window lost editing access.
- **Open original copy** opens the earlier canvas in a separate tab, keeping your current work intact. Use it to compare versions or recover a setting after a conflict. Both undo and opening the copy require editing access in this window; in a view-only window you can only keep the edits.

The window keeps one restore point in memory for the latest assistant edits. Consecutive edits in one turn on one tab are grouped. On older DSH versions without turn information, each edit call is reviewed separately. Switching conversations, reloading the editor or closing the panel clears the restore point. Undo only changes the canvas. Saved files, submitted jobs and outputs are unaffected. Temporary run settings still appear on the run in the conversation.

### Sending messages and attachments

| Action | Shortcut |
| --- | --- |
| Send a message | Enter |
| Insert a line break | Shift+Enter |
| Queue or steer while the assistant is busy | Enter follows DSH's “Busy message behavior” setting (queue by default). Ctrl/Cmd+Enter chooses the other action |
| Turn all queued messages into steering | With an empty input and queued messages, press Ctrl/Cmd+Enter |

The send button states the current action: **Send message**, **Queue message**, or **Steer message**. You can paste a UTF-8 `.txt`, `.md`, or `.json` file. Message plus attachments are limited to 4,000 characters in total. Upload images from the **Inputs** page.

### Slash commands and skills

Type `/` in the composer to see commands and local skills available in this session. Use Up/Down to choose, Enter to confirm, and Esc to close the menu. The menu groups entries into **Add**, **Commands** and **Skills**, and typing a name filters the list. Commands that take arguments are placed in the composer first, and other commands run immediately; selecting a skill fills `/skill-name ` into the composer so you can add its instructions and send. Skills marked **user-only** can only be called by you from the menu and are not available to the assistant.

![Command and skill menu shown after typing a slash in the assistant composer](../assets/readme/commands.png)

### Models, permissions, and approvals

- Click the model chip above the composer to pick **Model** or **Effort** under **Model and reasoning effort**. Search by name when more than four models are listed. Effort labels come from the model catalog, such as Off, Low, High, Max, or Default.
- Click the permission chip to change permissions for this session. Enabling `danger-full-access` requires a second confirmation.
- A dot on the assistant icon means a tool call is waiting for approval. Expand the assistant, review the tool and arguments, then choose **Allow once** or **Reject**.

### Switching sessions and reading history

**Switching sessions does not switch the canvas.** Clicking **New session** only creates a new conversation; every conversation reads and writes the currently open canvas. To change canvases, switch tabs or open another workflow. If the composer holds unsent text or attachments, the panel asks for confirmation and then clears them.

The assistant dock loads recent history using DSH's window: up to 500 messages, at least 50 messages and at least 2 turns. Click **Load earlier** at the top to page backward; loaded entries stay visible. Thinking, context injections, and cross-session recall each render as collapsible rows. Expand a tool call to read full arguments and results, up to 65,536 characters each.

## Workflows and preflight

**My workflows** lists files under `workflows/` in the connected ComfyUI user directory. To save the canvas, click **Save current canvas**, enter a name, and click **Save as new file**. Names can include subfolders, such as `landscapes/dusk`. If the file exists, the panel asks for a different name. Other sessions using the same directory can open saved files.

### Checking dependencies

Click **Preview** next to a file to check a saved workflow, or **Check current canvas** for what you are editing. The panel checks node types, models referenced by supported loaders, and input images referenced by `LoadImage` and `LoadImageMask`. When dependencies are missing, you can inspect available alternatives. Click **Ask Assistant** to put the findings into a message draft, which you can edit before sending.

Only images at the top level of the input directory can be checked directly. Files in subdirectories, the output directory, or the temp directory, plus files referenced by `LoadImageOutput`, are marked **Unverified**. Preflight does not install nodes, download models, or run workflows. Even with nothing missing, a run can still fail with out-of-memory errors or similar issues.

### Opening files, copies, or drafts

| Action | How it opens |
| --- | --- |
| **Open workflow** | If the same path is already open, switches back to its tab with unsaved edits intact. If the file changed after preflight, review the updated result and click Open again |
| **Open copy** | Edits a separate copy in a new tab |
| **Open as draft** | Opens a local import or Civitai download that is not saved yet |

Before opening a workflow, the panel tries to refresh node definitions so newly added models and input images are recognized. Earlier blank draft tabs close automatically. If you start editing while the refresh is in flight, your draft stays open.

## Discover and import

### Searching Civitai

**Discover** sorts by this week's downloads on Civitai by default. Switch to today, this month, this year, or all time, sort by rating or publish date, or search a keyword like `upscale`. Click a card's author notes to read the full text. Switching to **Models** to check dependencies and coming back keeps your filters, search results, and scroll position.

Click **Preview** to download and check a workflow. If login is required, click **Open source page**, sign in, download the file, and click **Import local file** in the prompt. You can also set `CIVITAI_API_KEY` before starting DSH to download directly. Anyone with access to the workflow library can use that credential to request eligible workflows. **Review third-party workflows and their custom nodes before running them.**

### Importing JSON or ZIP

Click **Import JSON / ZIP** on **My workflows**. Choose a ComfyUI canvas workflow; API prompts lack the information needed to rebuild the canvas. When a ZIP holds several workflows, you can switch between them.

Uploaded or downloaded files can be up to 12 MB each, and the extracted JSON must also total no more than 12 MB. For larger archives, extract locally and import individual JSON files.

## Inputs and models

- **Inputs** lists top-level images, videos or audio available through the matching ComfyUI loaders (`LoadImage`, `LoadVideo`, `LoadAudio`). Images support PNG, JPEG and WebP up to 20 MiB each; videos support MP4, WebM, MKV, MOV and AVI up to 100 MiB; audio supports MP3, WAV, OGG, FLAC, M4A and AAC up to 50 MiB. A category is unavailable when its loader node is absent. If a filter hides a newly uploaded file, click **Show upload** to clear the filter. Click a preview to enlarge an image or play audio or video, or **Add to canvas** to add the matching loader node and return to the canvas.
- **Models** browses installed models by category and filename. Hover a row and click the copy icon on the right to copy its relative path. If a category is empty, check `models/<category>` on the server machine.

## Runs and outputs

**New session** keeps the canvas open. Previously recorded runs stay with their original conversation. If you click **Run** and see no progress, check the ComfyUI queue before submitting again. When conversations share a connection, a missing submission timestamp or a server clock behind the DSH host can prevent the panel from identifying the owner.

### Cancelling a run

The top-bar progress bar shows only this conversation's jobs. After you click **Cancel**, the Host verifies ownership and never interrupts jobs from other sessions. Once ComfyUI confirms the interruption, you can click **Stop assistant** in the notice if the assistant is still executing tools.

Stopping the assistant while it waits to submit or checks temporary settings prevents submission. Once the request has gone to ComfyUI, cancel the run separately.

### Finding results or troubleshooting failures

Outputs checks about every 2 seconds while a job is queued or running and every 10 seconds when idle or results are ready. Checks pause while the browser tab is hidden and resume immediately when you return. Reopen Outputs or switch runs to recheck execution details.

**Outputs** shows the ten most recent runs of the current session. Switch records with the dropdown, or click **Follow latest** to return to the newest result. Each page shows up to 8 files, and filename filtering searches only the current page. You can download originals, enlarge images or play video and audio, or **Copy to inputs** to reuse this session's images, videos or audio. Uploaded and copied files are written to the shared input directory on the connected server.

- On failure, click **Run failed** in the top bar to view that run, the failing node, and the reason, then click **Ask why this run failed**.
- To discuss a result image, zoom a PNG, JPEG, or WebP image and click **Ask about this image**. Image analysis requires a vision-capable model. Conversation attachments support static images only; play video and audio on the plugin page, and ask the assistant to use `comfyui_media` to extract video frames and attach them to the conversation.

Both actions append the selected run or image identifier to the draft; after sending, the assistant can query details with them.

### Deleting files

Only when the panel started a local ComfyUI, the directory is verified, and the configuration has taken effect can a signed-in DSH owner use **Delete file** on the **Inputs** or **Outputs** page. Assistant tools cannot delete media. Only top-level supported media files can be deleted, never subdirectories or symlinks. **Confirmed deletions are permanent and cannot be undone.**
