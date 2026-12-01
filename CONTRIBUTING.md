# Contributing

## Run the checks

```bash
npm ci
npm run typecheck
npm test
```

CI runs these checks on Linux and Windows with Node 22 and 24. `npm test` includes the real DSH contract when it finds a built Harness checkout at `../deepseek-harness` or `DSH_ROOT`. Run `npm run contract` to require that checkout explicitly. For test placement and browser checks, see [the test guide](test/README.md).

## Update the docs

- Update the [Chinese README](README.md) and [English README](README_en.md) for a user-visible change. They also serve as localized plugin detail pages. Use absolute raw GitHub URLs for README images so they work on npm and in DSH. Refresh the pictures when the bottom bar or a sheet changes: [README screenshots](dev/panel-check.md#readme-screenshots).
- Add one bullet per user-visible change under the appropriate [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) category in [Unreleased](CHANGELOG.md#unreleased). Omit empty categories.
- For a new editor dependency, record how to verify it after an upgrade in the [ComfyUI integration notes](dev/comfyui-bridge.md). In the PR, say which frontend version you tested.

## Enable the local hook

Run `git config core.hooksPath .githooks` from a fresh clone to enable the pre-commit hook. It runs `npm test` and, when dependencies are installed, `npm run typecheck`.

The standard hygiene check rejects home-directory paths in the tree and commit history. The hook also sets `DSH_HYGIENE_STRICT=1`, which checks for the local account name and hostname as bare words. CI uses the standard check.

Maintainers can find live checks in the [panel check guide](dev/panel-check.md) and publishing steps in the [release guide](dev/release.md).
