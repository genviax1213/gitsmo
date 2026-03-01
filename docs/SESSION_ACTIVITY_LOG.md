# gitsmo Session Activity Log

Date: 2026-02-24

## Timeline
1. Scaffolded app with Tauri + Rust + React (Vite TS) under `/mnt/rll/project/gitsmo`, then moved to `/mnt/rll/projects/gitsmo`.
2. Added web app icon set + `site.webmanifest`.
3. Implemented Rust command `get_repo_status` and React wiring.
4. Added native folder picker (`@tauri-apps/plugin-dialog`) and capability permissions.
5. Implemented real commit graph backend (`get_commit_graph`) and details backend (`get_commit_details`).
6. Added lane rendering, connector paths, commit selection, branch/tag badges, and stable lane color hashing.
7. Updated UI theme to dark/glass + gradient style.
8. Fixed center-pane disappearing issue by splitting pane loading/error states.
9. Added virtualization for commit rows.
10. Added conflict/staging/commit/branch-merge-rebase/recovery controls with Rust command handlers.
11. Optimized node-click performance by splitting diff retrieval into `get_commit_diff_preview` and adding client-side caches + stale-request protection.

## Core Files Touched
- `src-tauri/src/lib.rs`
- `src/App.tsx`
- `src/App.css`
- `src/index.css`
- `src-tauri/Cargo.toml`
- `src-tauri/capabilities/default.json`
- `src-tauri/tauri.conf.json`
- `package.json`

## Notes
- Graph and details are now decoupled to avoid graph disappearance during details loading.
- Diff preview is lazy-loaded/cached to avoid click latency.
