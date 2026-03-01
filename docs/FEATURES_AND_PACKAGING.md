# gitsmo Features & Packaging

## Drag-and-drop ledger
- Commit rows are draggable; drop a commit onto the branch drop zone to cherry-pick without menu clicks.
- Drop zones and drag affordances are visible near the Branch / Merge controls for intuitive graph-based operations.

## Theme control
- Header exposes a theme toggle between the default 'glass' look and a deeper 'midnight' variant.
- CSS variables adapt panel colors, borders, and gradients per theme so UI restyling stays centralized.

## Git productivity additions
- New backend commands: cherry-pick, list conflicts, resolve conflicts (ours/theirs/manual), staging helpers, branch/merge/rebase helpers, reflog restore.
- Frontend exposes conflict resolution, staging actions, branching, merge/rebase controls, reflog restore, and diff/file truncation safeguards.

## Testing & persistence
- Rust tests cover `parse_decorations` and other helpers (`cargo test`).
- App saves last repo and selected commit via `localStorage` keys for persistence across restarts.

## Packaging
1. Run `npm install` then `npm run tauri:build` to produce desktop bundles (macOS/Linux/Windows). 2. Ensure `src-tauri/icons` contains required PNG/ICNS/ICO assets for bundling. 3. Use `npm run tauri:dev` for local dev, and `npm run tauri:build -- --target <target>` for specific platforms.
4. For a CI-friendly package, export `TAURI_PLATFORM` and `TAURI_ARCH` env vars or use the `tauri-bundler` config in `src-tauri/tauri.conf.json`.
