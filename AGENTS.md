# dsh-comfyui-panel

The ComfyUI UI workflow is canonical. Keep plugin state in the Host’s `dsh_comfyui` storage domain and implement changes in this plugin. DSH core and ComfyUI sources are read-only for this repository.

## Change and verify

1. Read the relevant entry below and [CODING_STANDARDS.md](CODING_STANDARDS.md).
2. Put regression coverage in the layer described in [test/README.md](test/README.md). A new route or tool needs Host smoke coverage. An integration point the fake Host cannot validate also needs the real DSH contract.
3. Run `npm run typecheck` and `npm test`. A built Harness checkout at `../deepseek-harness` or `DSH_ROOT` enables the contract in `npm test`.
4. Update both user READMEs and the `Unreleased` changelog for user-visible changes. Follow the [documentation and hook rules](CONTRIBUTING.md).
5. Write commit messages as [Conventional Commits](CONTRIBUTING.md#write-commit-messages): `<type>[optional scope][!]: <description>`, for example `fix(proxy): drop credentials`. The changelog stays in Keep a Changelog format.

## Source map

| When changing | Start here |
| --- | --- |
| Host routes, agent tools, runtime-context digest | [index.js](index.js) wires dependencies, routes, tools, and lifecycle. Proxy: [proxy.js](proxy.js). Workflow tools: [workflow-tools.js](workflow-tools.js). Runs: [execution.js](execution.js). Every fetched route sets `requestBody: 'buffered'`, GET included, or DSH answers an empty 400. |
| Session mirrors, revisions, seed cursors, run records | [session-store.js](session-store.js) owns session facts and cleanup through `release()`. |
| Tool-to-editor commands | [commands.js](commands.js) owns the per-session queue, long polls, answers, and expiry. |
| Canvas, toolbar, commands, conversation column | Sources under [client/](client/); [scripts/build-client.mjs](scripts/build-client.mjs) bundles them into the self-contained [client.js](client.js) DSH serves. Editor access goes through EditorAdapter in [client/editor/](client/editor/). |
| Editor, workflow tabs, camera, or ComfyUI event payloads | [ComfyUI integration surface](dev/comfyui-bridge.md) records the frontend contracts and upgrade checks. |
| Desk defaults or transcript mapping | [desk.js](desk.js) owns those helpers. |
| Run polling and terminal states | [run-tracker.js](run-tracker.js) watches ComfyUI queue and history. |
| Projection and digest | [projection.js](projection.js) is the Host-side source. |
| Durable workflows, desk, settings, or run ownership | [storage.js](storage.js) owns the domain. Adding a table or an optional field with an absent-value fallback is compatible. Field removal or incompatible changes require a version bump and a migration. The domain layer provides no migrations. |
| Process discovery, start/stop, restart or profile override | Start with [service.js](service.js), [supervisor.js](supervisor.js), and the [supervise reference](docs/supervise.md). |
| Localized title or detail page | [locale](locale/) maps each language to its README. [Packaging tests](test/packaging.mjs) verify the published paths. |
| Release, market index, or a hygiene failure in Git history | [Release guide](dev/release.md) covers publishing, pinning, and history checks. |

## Verification by change

- **Client**. Follow the [live panel check](dev/panel-check.md) for reload, browser automation, and manual checks. A fresh browser profile can sync its own graph over the session mirror. Run checks in a disposable draft.
- **README pictures**. After a toolbar or sheet change, re-capture with `npm run shot:readme` and follow the [screenshot recipe](dev/panel-check.md#readme-screenshots).
- **Layout**. Open the PNG from `comfyui_screenshot` or `npm run shot -- workflow.json` and inspect it. Use `comfyui_graph_read layout=true` for overlap pairs.
- **Types**. Give functions meaningful JSDoc `@param` and `@returns` types so `checkJs` can catch bad calls.
- **Parallel suites**. Host smoke binds five consecutive ports. Assign each worktree its own block, for example `DSH_COMFYUI_TEST_PORT=19188 npm test`.
- **Proxy**. Keep `prefix` at `/comfyui`. Read [SECURITY.md](SECURITY.md) before changing forwarded headers or the iframe.

## Parallel work

An in-repo worktree can share installed dependencies.

```bash
git worktree add -b <branch> .worktrees/<name> main
ln -s ../../node_modules .worktrees/<name>/node_modules
```

## Logs

- Panel-managed ComfyUI output in `~/.dsh/comfyui/comfyui.log`.
- Plugin diagnostics in `~/.dsh/profiles/<profile>/.plugin-manager/logs/`.
- Host stdout in `~/.dsh/dsh.log` when launched through [scripts/dsh-web.sh](scripts/dsh-web.sh).
