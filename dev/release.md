# Release

## GitHub Actions

1. Open **Actions → release → Run workflow** on `main`. Enter the new version and leave `dry_run` checked to verify the plan.
2. Run it again with `dry_run` unchecked to publish. The workflow runs the checks, then `scripts/release.mjs` dates the changelog in Asia/Shanghai and creates the version commit, market index commit, and tag. The workflow pushes them and creates the GitHub Release from up to eight changelog highlights.
3. To publish to npm as well, run `npm publish --access public` from the released tag. npm-based indexes use the `dsh-plugin` keyword and `dsh.bundle` metadata.

The workflow pushes directly to `main`. Branch protection must allow that push. A fine-grained `RELEASE_TOKEN` with Contents write permission lets the push trigger the test workflow. Pushes made with the default `GITHUB_TOKEN` skip that trigger.

## Manual release

1. Update `package.json` and date `[Unreleased]` in `CHANGELOG.md` as `[<version>] - YYYY-MM-DD` in Asia/Shanghai. Add a new empty `[Unreleased]` section. Point its compare link at `v<version>...HEAD` and the new version link at the range from the previous tag to `v<version>`.
2. Commit the version bump with `--no-verify`. The market-index gate still expects the old version at this point. If you use `scripts/release.mjs` to prepare the local release, let it perform both this version bump and the index steps.
3. Run `npm run market`. It pins the new version to the bump commit and takes `publishTimestamp` from that commit. Run `npm test`, then commit the generated `market/index.json`.
4. Tag the index commit with `git tag v<version>` and push with `git push origin main --tags`. The index installs the version bump commit. The tag points at the commit that includes the updated index and passes the checks.

## Release checks

Generate `market/index.json` with `npm run market` so its SHA, timestamp, and `engines.dsh` agree with the release commit and package. Keep published tags fixed and use the next patch release to correct a published version.

The [repository hygiene check](../CONTRIBUTING.md#enable-the-local-hook) scans the working tree and commit history. Resolve any offending commit before publishing, then rerun the check.
