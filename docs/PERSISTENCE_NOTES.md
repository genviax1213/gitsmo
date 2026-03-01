# gitsmo Persistence Notes

## Current Persistence (client-side)
`src/App.tsx` currently persists:
- Last repository path: `localStorage['gitsmo:lastRepoPath']`
- Last selected commit by repo: `localStorage['gitsmo:selectedCommit:<repoPath>']`

This survives app restarts and machine reboots (within the same user profile and app storage context).

## Cache Behavior
- In-memory caches (not persisted across restarts):
  - commit details cache
  - diff preview cache
- These are rebuilt per session for speed.

## Recommended Next Persistence Layer
For durable multi-repo state and audit trail, add a small SQLite store in Tauri (`src-tauri`) for:
- recent repositories list
- last-opened branch per repo
- UI pane states/filters
- operation history (conflict resolutions, reset actions)

## Safety Reminder
Current recovery includes reflog reset modes (`soft`, `mixed`, `hard`).
Use `hard` only when intentional; it discards working tree changes.
