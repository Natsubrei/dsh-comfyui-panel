# Tests

`npm test` checks syntax, then runs the four layers in [test/run.mjs](run.mjs). The runner stops at the first failing file.

| Layer | Put a test here when it covers |
| --- | --- |
| Unit | A decision based on values, such as interpreter selection or transcript row mapping. |
| Module | One module’s public interface, such as command expiry, storage fallback, or editor operations behind a stub. Use the real neighboring module when their interaction is the rule under test. |
| System | A route or tool through the composed plugin. Use [Host smoke](host-smoke.mjs) for each route and tool, plus the [DSH contract](dsh-contract.mjs) for runtime paths, services, schemas, or scopes the fake Host cannot validate. `npm test` runs the contract when a built Harness checkout is available. |
| Release | Package contents, documented tool names, README pictures, changelog, repository hygiene, or the market index. |

Add new files to their layer in the runner. Browser-only behavior belongs in [test/ui/panel.mjs](ui/panel.mjs). Run it separately with `npm run ui` using the [browser test guide](ui/README.md).

## Try the bridge with a mock upstream

From the repository root, run `node test/mock-comfyui.mjs` and open ComfyUI in DSH. The toolbar should show **External** and the bridge should sync one node. A `comfyui_run` call returns `p1`. This fixture exercises the proxy and sync, and produces no images. Stop it before starting a real ComfyUI on port 8188.
