# gitsmo

A Git desktop client inspired by GitKraken-style workflows, built via clean-room reimplementation.

## Legal/Engineering Approach
- No decompilation or extraction of proprietary code/assets.
- No bypassing licensing, authentication, or protections.
- Rebuild functionality from public behavior and Git CLI/libgit2 semantics.

## Phase 1 Scope
- Repository open/clone/init
- Status view (staged/unstaged/untracked)
- Commit create/amend
- Branch create/switch/delete
- Pull/fetch/push
- Diff viewer (file + hunk level)
- Conflict detection + basic resolution UI

## Proposed Tech Stack
- Desktop shell: Tauri
- UI: React + TypeScript
- Git engine: git CLI first, optional libgit2 backend later
- Local storage: SQLite

## Local Commands
- Install dependencies: `npm install`
- Web app dev: `npm run dev`
- Desktop dev (Tauri): `npm run tauri:dev`
- Production desktop build: `npm run tauri:build`

## Suggested Next Steps
1. Confirm stack (Tauri+React or Electron+React).
2. Create app shell and repo-workspace model.
3. Implement Git service layer with integration tests.
4. Build timeline graph + commit/diff panes.
