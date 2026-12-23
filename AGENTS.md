# AGENTS.md

This is a DeepSeek Harness (DSH) plugin repository (`dsh-comfyui-panel`).

- Edit files inside this plugin repository only.
- When adding, moving, or locating a source or test file, see "Where code lives" in `CODING_STANDARDS.md`.
- Before finishing, run `npm run build:client && npm run typecheck && npm test` and make sure all checks pass.
- Before changing the ComfyUI editor bridge, read `dev/comfyui-bridge.md`.
- Before editing `client/styles/` or page layout, run `npm run preview:ui -- --theme both --narrow 440x720` (boots a throwaway Host, never touches the live GUI) and inspect its PNGs; check UI review items in `CODING_STANDARDS.md`.
