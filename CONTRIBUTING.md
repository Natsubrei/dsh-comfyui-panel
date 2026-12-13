# Contributing

## Run the checks

```bash
npm ci
npm run typecheck
npm test
```

CI runs these checks on Linux and Windows with Node 22 and 24. `npm test` includes the real DSH contract when it finds a built Harness checkout at `../deepseek-harness` or `DSH_ROOT`. Run `npm run contract` to require that checkout explicitly. For test placement and browser checks, see [the test guide](test/README.md).

## Update the docs

- Update the [Chinese README](README.md) and [English README](README_en.md) for a user-visible change. They also serve as localized plugin detail pages. Use absolute raw GitHub URLs for README images so they work on npm and in DSH. Refresh the pictures when the toolbar or a sheet changes: [README screenshots](dev/panel-check.md#readme-screenshots).
- Add one bullet per user-visible change under the appropriate [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) category in [Unreleased](CHANGELOG.md#unreleased). Omit empty categories.
- For a new editor dependency, record how to verify it after an upgrade in the [ComfyUI integration notes](dev/comfyui-bridge.md). In the PR, say which frontend version you tested.

## Browser client sources

The panel UI is authored under `client/` (`client/main.js` plus `client/editor/` and `client/bridge/`). Run `npm run build:client` after changing those files; the committed `client.js` is the self-contained file DSH serves. `npm test` checks that `client.js` matches a fresh bundle.

## Write commit messages

New commits follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope][!]: <description>
```

The type is one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`. The scope is optional and names the area, for example `feat(graph):`. Add `!` before the colon for a breaking change, and describe it in a `BREAKING CHANGE:` footer. Examples:

- `feat(graph): add node search to comfyui_graph_read`
- `fix: keep the default graph read stable`
- `chore(release): release 0.17.0`

Merge commits written by git or GitHub (`Merge pull request ...`, `Merge branch ...`) and `git revert` subjects (`Revert "..."`) are accepted as they are. Existing history is not rewritten: the rule applies to new commits only.

The `commit-msg` hook rejects a message that does not follow the rule, and pull request CI checks the commits the pull request introduces. If a pull request is merged with **Squash and merge**, edit the squash message so it follows the rule too.

The changelog keeps the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format described above; commit types do not replace the changelog categories.

## Enable the local hooks

Run `git config core.hooksPath .githooks` from a fresh clone to enable the hooks in `.githooks`. The `commit-msg` hook checks the message as described above. The pre-commit hook runs `npm test` and, when dependencies are installed, `npm run typecheck`.

The standard hygiene check rejects home-directory paths in the tree and commit history. The hook also sets `DSH_HYGIENE_STRICT=1`, which checks for the local account name and hostname as bare words. CI uses the standard check.

Maintainers can find live checks in the [panel check guide](dev/panel-check.md) and publishing steps in the [release guide](dev/release.md).
