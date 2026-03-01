# Clean-Room Reimplementation Plan

## Goal
Ship a Git client with comparable UX outcomes to GitKraken for common Git workflows.

## Non-Goals
- Cloning proprietary UI assets/branding.
- Binary reverse engineering or protocol abuse.

## Functional Buckets
- Repo lifecycle: open, clone, init
- Branching: checkout, create, delete, merge, rebase
- History: commit graph, search, filters
- Changes: staged/unstaged, partial staging, discard
- Collaboration: remotes, pull/fetch/push, PR deep links

## Milestones
- M1: repo + status + commit
- M2: branch + merge + rebase basics
- M3: graph + diff + conflict UX
- M4: settings, credentials, polishing

## Quality Gates
- Deterministic Git command wrappers
- Snapshot tests for graph rendering
- E2E smoke tests on sample repos
