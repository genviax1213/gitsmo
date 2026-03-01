import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import './App.css'

type RepoChange = { path: string; staged: string; unstaged: string }
type RepoStatus = {
  repoPath: string
  branch: string
  upstream: string | null
  ahead: number
  behind: number
  changes: RepoChange[]
}
type GraphCommit = {
  hash: string
  shortHash: string
  parents: string[]
  author: string
  date: string
  subject: string
  lane: number
  laneKey: string
  branches: string[]
  tags: string[]
}
type CommitFileStat = { path: string; added: string; deleted: string }
type CommitDetails = {
  hash: string
  shortHash: string
  author: string
  date: string
  subject: string
  body: string
  files: CommitFileStat[]
  filesTotal: number
  filesTruncated: boolean
}
type ConflictFile = { path: string; state: string }
type ReflogEntry = { hash: string; selector: string; subject: string; date: string }

const REPO_PATH_KEY = 'gitsmo:lastRepoPath'
const LANE_COLORS = ['#61afef', '#98c379', '#e5c07b', '#e06c75', '#c678dd', '#56b6c2']
const LANE_GAP = 26
const ROW_HEIGHT = 34
const NODE_RADIUS = 6
const OVERSCAN_ROWS = 10

function selectedCommitKey(repoPath: string) {
  return `gitsmo:selectedCommit:${repoPath}`
}

function App() {
  const [repoPath, setRepoPath] = useState(() => localStorage.getItem(REPO_PATH_KEY) ?? '')
  const [status, setStatus] = useState<RepoStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)

  const [commits, setCommits] = useState<GraphCommit[]>([])
  const [graphLoading, setGraphLoading] = useState(false)
  const [graphError, setGraphError] = useState<string | null>(null)

  const [selectedCommit, setSelectedCommit] = useState<CommitDetails | null>(null)
  const [selectedHash, setSelectedHash] = useState<string | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState<string | null>(null)

  const [conflicts, setConflicts] = useState<ConflictFile[]>([])
  const [conflictsLoading, setConflictsLoading] = useState(false)
  const [conflictsError, setConflictsError] = useState<string | null>(null)

  const [reflog, setReflog] = useState<ReflogEntry[]>([])
  const [reflogLoading, setReflogLoading] = useState(false)
  const [reflogError, setReflogError] = useState<string | null>(null)

  const [operationLoading, setOperationLoading] = useState(false)
  const [operationMessage, setOperationMessage] = useState<string | null>(null)
  const [operationError, setOperationError] = useState<string | null>(null)

  const [commitMessage, setCommitMessage] = useState('')
  const [commitAmend, setCommitAmend] = useState(false)
  const [branchName, setBranchName] = useState('')
  const [mergeTarget, setMergeTarget] = useState('')
  const [rebaseTarget, setRebaseTarget] = useState('')
  const [reflogMode, setReflogMode] = useState<'soft' | 'mixed' | 'hard'>('soft')
  const [selectedReflogHash, setSelectedReflogHash] = useState('')
  const graphListRef = useRef<HTMLDivElement | null>(null)
  const detailCacheRef = useRef<Map<string, CommitDetails>>(new Map())
  const diffCacheRef = useRef<Map<string, string>>(new Map())
  const detailReqIdRef = useRef(0)
  const diffReqIdRef = useRef(0)
  const detailDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [diffPreview, setDiffPreview] = useState<string | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [filesRenderLimit, setFilesRenderLimit] = useState(80)
  const [dropHint, setDropHint] = useState<string | null>(null)

  const commitIndex = useMemo(() => {
    const lookup = new Map<string, number>()
    commits.forEach((commit, index) => lookup.set(commit.hash, index))
    return lookup
  }, [commits])

  const laneCount = useMemo(() => {
    if (commits.length === 0) return 1
    return Math.max(...commits.map((commit) => commit.lane)) + 1
  }, [commits])

  const totalGraphHeight = commits.length * ROW_HEIGHT
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS)
  const endIndex = Math.min(
    commits.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS,
  )
  const visibleRows = commits.slice(startIndex, endIndex)

  useEffect(() => {
    const el = graphListRef.current
    if (!el) return
    const updateSize = () => setViewportHeight(el.clientHeight)
    updateSize()
    const resize = new ResizeObserver(updateSize)
    resize.observe(el)
    return () => resize.disconnect()
  }, [commits.length])

  useEffect(() => {
    const savedPath = localStorage.getItem(REPO_PATH_KEY)
    if (savedPath?.trim()) void refreshRepository(undefined, savedPath)
  }, [])

  useEffect(() => {
    return () => {
      if (detailDebounceRef.current) clearTimeout(detailDebounceRef.current)
    }
  }, [])

  function laneColorForKey(laneKey: string) {
    let hash = 0
    for (let i = 0; i < laneKey.length; i += 1) hash = (hash * 31 + laneKey.charCodeAt(i)) >>> 0
    return LANE_COLORS[hash % LANE_COLORS.length]
  }

  function hasMeaningfulStatus(code: string) {
    const normalized = code.trim()
    return normalized.length > 0 && normalized !== '.' && normalized !== '?'
  }

  function canStage(change: RepoChange) {
    return hasMeaningfulStatus(change.unstaged)
  }

  function canUnstage(change: RepoChange) {
    return hasMeaningfulStatus(change.staged)
  }

  function canClear(change: RepoChange) {
    return hasMeaningfulStatus(change.unstaged)
  }

  async function loadCommitDetails(path: string, commitHash: string) {
    const cacheKey = `${path}::${commitHash}`
    const cached = detailCacheRef.current.get(cacheKey)
    if (cached) {
      setSelectedCommit(cached)
      setDetailsError(null)
      setDetailsLoading(false)
      setFilesRenderLimit(80)
      setDiffPreview(diffCacheRef.current.get(cacheKey) ?? null)
      setDiffError(null)
      return
    }

    const requestId = ++detailReqIdRef.current
    setDetailsLoading(true)
    setDetailsError(null)
    try {
      const details = await invoke<CommitDetails>('get_commit_details', { repoPath: path, commitHash })
      if (requestId !== detailReqIdRef.current) return
      detailCacheRef.current.set(cacheKey, details)
      setSelectedCommit(details)
      setFilesRenderLimit(80)
      setDiffPreview(diffCacheRef.current.get(cacheKey) ?? null)
      localStorage.setItem(selectedCommitKey(path), commitHash)
    } catch (err) {
      if (requestId !== detailReqIdRef.current) return
      setDetailsError(typeof err === 'string' ? err : 'Unable to fetch commit details.')
    } finally {
      if (requestId === detailReqIdRef.current) setDetailsLoading(false)
    }
  }

  async function loadDiffPreview(path: string, commitHash: string, silent: boolean) {
    const cacheKey = `${path}::${commitHash}`
    const cached = diffCacheRef.current.get(cacheKey)
    if (cached) {
      setDiffPreview(cached)
      setDiffError(null)
      return
    }

    const requestId = ++diffReqIdRef.current
    if (!silent) {
      setDiffLoading(true)
      setDiffError(null)
    }

    try {
      const preview = await invoke<string>('get_commit_diff_preview', {
        repoPath: path,
        commitHash,
        maxChars: 16000,
      })
      if (requestId !== diffReqIdRef.current) return
      diffCacheRef.current.set(cacheKey, preview)
      setDiffPreview(preview)
      setDiffError(null)
    } catch (err) {
      if (requestId !== diffReqIdRef.current) return
      setDiffError(typeof err === 'string' ? err : 'Unable to fetch diff preview.')
    } finally {
      if (!silent && requestId === diffReqIdRef.current) setDiffLoading(false)
    }
  }

  async function loadSecondaryData(path: string) {
    setConflictsLoading(true)
    setReflogLoading(true)
    const [conflictResult, reflogResult] = await Promise.allSettled([
      invoke<ConflictFile[]>('list_conflicts', { repoPath: path }),
      invoke<ReflogEntry[]>('list_reflog', { repoPath: path, limit: 30 }),
    ])
    setConflictsLoading(false)
    setReflogLoading(false)

    if (conflictResult.status === 'fulfilled') {
      setConflicts(conflictResult.value)
      setConflictsError(null)
    } else {
      setConflicts([])
      setConflictsError('Unable to fetch conflicts.')
    }

    if (reflogResult.status === 'fulfilled') {
      setReflog(reflogResult.value)
      setReflogError(null)
      if (reflogResult.value.length > 0) setSelectedReflogHash((prev) => prev || reflogResult.value[0].hash)
    } else {
      setReflog([])
      setReflogError('Unable to fetch reflog.')
    }
  }

  function handleDragStart(event: DragEvent<HTMLButtonElement>, commitHash: string) {
    event.dataTransfer.setData('text/plain', commitHash)
    event.dataTransfer.effectAllowed = 'copy'
  }

  async function cherryPickDropped(commitHash: string) {
    if (!status?.repoPath) return
    await runAction(
      'cherry_pick_commit',
      { commitHash },
      `Cherry-picked ${commitHash.slice(0, 7)}`,
    )
    setDropHint(`Cherry-picked ${commitHash.slice(0, 7)}`)
  }

  async function refreshRepository(event?: FormEvent, pathOverride?: string) {
    event?.preventDefault()
    const effectivePath = (pathOverride ?? repoPath).trim()
    if (!effectivePath) {
      setStatusError('Repository path is required.')
      return
    }

    localStorage.setItem(REPO_PATH_KEY, effectivePath)
    setRepoPath(effectivePath)
    setStatusLoading(true)
    setGraphLoading(true)
    setStatusError(null)
    setGraphError(null)
    setOperationError(null)
    setOperationMessage(null)

    const [statusResult, graphResult] = await Promise.allSettled([
      invoke<RepoStatus>('get_repo_status', { repoPath: effectivePath }),
      invoke<GraphCommit[]>('get_commit_graph', { repoPath: effectivePath, limit: 1200 }),
    ])

    setStatusLoading(false)
    setGraphLoading(false)

    if (statusResult.status === 'fulfilled') {
      setStatus(statusResult.value)
    } else {
      setStatus(null)
      setStatusError(typeof statusResult.reason === 'string' ? statusResult.reason : 'Unable to fetch status.')
    }

    if (graphResult.status === 'fulfilled') {
      const graph = graphResult.value
      setCommits(graph)
      if (graph.length > 0) {
        const savedHash = localStorage.getItem(selectedCommitKey(effectivePath))
        const candidate = savedHash && graph.some((x) => x.hash === savedHash) ? savedHash : graph[0].hash
        setSelectedHash(candidate)
        await loadCommitDetails(effectivePath, candidate)
      } else {
        setSelectedHash(null)
        setSelectedCommit(null)
        setDiffPreview(null)
      }
    } else {
      setGraphError(typeof graphResult.reason === 'string' ? graphResult.reason : 'Unable to fetch graph.')
      setSelectedCommit(null)
      setDiffPreview(null)
    }

    await loadSecondaryData(effectivePath)
  }

  function onSelectCommit(commitHash: string) {
    if (!status) return
    if (commitHash === selectedHash) return
    setSelectedHash(commitHash)
    setDiffPreview(null)
    setDiffError(null)
    setDiffLoading(false)
    setFilesRenderLimit(80)

    const cacheKey = `${status.repoPath}::${commitHash}`
    const cached = detailCacheRef.current.get(cacheKey)
    if (cached) {
      setSelectedCommit(cached)
      setDetailsError(null)
      setDetailsLoading(false)
      setDiffPreview(diffCacheRef.current.get(cacheKey) ?? null)
      if (!diffCacheRef.current.has(cacheKey)) void loadDiffPreview(status.repoPath, commitHash, true)
      return
    }

      if (detailDebounceRef.current) clearTimeout(detailDebounceRef.current)
    detailDebounceRef.current = setTimeout(() => {
      void loadCommitDetails(status.repoPath, commitHash)
    }, 0)
  }

  async function chooseRepositoryFolder() {
    try {
      const nativeSelected = await invoke<string | null>('pick_repo_folder')
      if (typeof nativeSelected === 'string' && nativeSelected.trim().length > 0) {
        await refreshRepository(undefined, nativeSelected)
        return
      }
      const selected = await open({ directory: true, multiple: false, title: 'Select repository folder' })
      const fallbackPath = Array.isArray(selected) ? selected[0] : selected
      if (typeof fallbackPath === 'string' && fallbackPath.trim().length > 0) {
        await refreshRepository(undefined, fallbackPath)
      }
    } catch (err: unknown) {
      const message =
        typeof err === 'string'
          ? err
          : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
            ? (err as { message: string }).message
            : JSON.stringify(err)
      setStatusError(`Unable to open folder picker: ${message}`)
    }
  }

  async function runAction(name: string, payload: Record<string, unknown>, successMsg: string) {
    if (!status?.repoPath) return
    setOperationLoading(true)
    setOperationError(null)
    setOperationMessage(null)
    try {
      await invoke(name, { repoPath: status.repoPath, ...payload })
      setOperationMessage(successMsg)
      await refreshRepository(undefined, status.repoPath)
    } catch (err) {
      setOperationError(typeof err === 'string' ? err : 'Operation failed.')
    } finally {
      setOperationLoading(false)
    }
  }

  return (
    <main className="app theme-light">
      <header className="topbar">
        <div className="brand">
          <h1>gitsmo</h1>
          <p className="slogan">Focus your flow. Ship every commit.</p>
        </div>
        <div className="header-actions">
          <span className="pill">Tauri + Rust + React</span>
        </div>
      </header>

      <section className="workspace">
        <aside className="panel left-pane">
          <h2>Repositories</h2>
          <form onSubmit={refreshRepository} className="repo-form">
            <label htmlFor="repo-path">Local repo path</label>
            <input id="repo-path" type="text" value={repoPath} onChange={(e) => setRepoPath(e.target.value)} />
            <div className="actions">
              <button type="button" onClick={chooseRepositoryFolder}>
                Choose Folder
              </button>
              <button type="submit" disabled={statusLoading || graphLoading}>
                {statusLoading || graphLoading ? 'Loading...' : 'Load Status'}
              </button>
            </div>
          </form>

          {status ? (
            <div className="meta">
              <p><strong>Branch:</strong> {status.branch}</p>
              <p><strong>Upstream:</strong> {status.upstream ?? 'none'}</p>
              <p><strong>Ahead/Behind:</strong> +{status.ahead} / -{status.behind}</p>
              <p><strong>Working tree:</strong> {status.changes.length} changes</p>
            </div>
          ) : null}
          {statusError ? <p className="error">{statusError}</p> : null}

          <h3>Conflict Resolution</h3>
          {conflictsLoading ? <p>Loading conflicts...</p> : null}
          {conflictsError ? <p className="error">{conflictsError}</p> : null}
          {conflicts.map((item) => (
            <div key={item.path} className="mini-row">
              <span>{item.state} {item.path}</span>
              <div className="mini-actions">
                <button onClick={() => void runAction('resolve_conflict', { filePath: item.path, strategy: 'ours' }, `Resolved ${item.path} using ours`)} disabled={operationLoading}>Ours</button>
                <button onClick={() => void runAction('resolve_conflict', { filePath: item.path, strategy: 'theirs' }, `Resolved ${item.path} using theirs`)} disabled={operationLoading}>Theirs</button>
                <button onClick={() => void runAction('mark_resolved', { filePath: item.path }, `Marked ${item.path} resolved`)} disabled={operationLoading}>Mark</button>
              </div>
            </div>
          ))}

          <h3>Staging</h3>
          {status?.changes.slice(0, 8).map((change) => (
            <div key={change.path} className="mini-row">
              <span>{change.path}</span>
              <span className="file-status">staged: {change.staged || '-'} • unstaged: {change.unstaged || '-'}</span>
              <div className="mini-actions">
                <button
                  onClick={() => void runAction('stage_file', { filePath: change.path }, `Staged ${change.path}`)}
                  disabled={operationLoading || !canStage(change)}
                >
                  Stage
                </button>
                <button
                  onClick={() => void runAction('unstage_file', { filePath: change.path }, `Unstaged ${change.path}`)}
                  disabled={operationLoading || !canUnstage(change)}
                >
                  Unstage
                </button>
                <button
                  onClick={() => void runAction('discard_file', { filePath: change.path }, `Cleared ${change.path}`)}
                  disabled={operationLoading || !canClear(change)}
                  title="Discard unstaged working-tree changes for this file"
                >
                  Clear
                </button>
              </div>
            </div>
          ))}

          <h3>Commit</h3>
          <div className="stack">
            <input placeholder="Commit message" value={commitMessage} onChange={(e) => setCommitMessage(e.target.value)} />
            <label className="inline-check"><input type="checkbox" checked={commitAmend} onChange={(e) => setCommitAmend(e.target.checked)} /> Amend</label>
            <button onClick={() => void runAction('create_commit', { message: commitMessage, amend: commitAmend }, commitAmend ? 'Commit amended.' : 'Commit created.')} disabled={operationLoading || !commitMessage.trim()}>Run Commit</button>
          </div>

          <h3>Branch / Merge / Rebase</h3>
          <div className="stack">
            <input placeholder="branch name" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
            <div className="mini-actions">
              <button onClick={() => void runAction('create_branch', { branchName }, `Created ${branchName}`)} disabled={operationLoading || !branchName.trim()}>Create</button>
              <button onClick={() => void runAction('switch_branch', { branchName }, `Switched ${branchName}`)} disabled={operationLoading || !branchName.trim()}>Switch</button>
              <button onClick={() => void runAction('delete_branch', { branchName, force: false }, `Deleted ${branchName}`)} disabled={operationLoading || !branchName.trim()}>Delete</button>
            </div>
            <input placeholder="merge target" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)} />
            <div className="mini-actions">
              <button onClick={() => void runAction('merge_branch', { branchName: mergeTarget }, `Merged ${mergeTarget}`)} disabled={operationLoading || !mergeTarget.trim()}>Merge</button>
              <button onClick={() => void runAction('abort_operation', { operation: 'merge' }, 'Merge aborted')} disabled={operationLoading}>Abort Merge</button>
            </div>
            <input placeholder="rebase target" value={rebaseTarget} onChange={(e) => setRebaseTarget(e.target.value)} />
            <div className="mini-actions">
              <button onClick={() => void runAction('rebase_onto', { target: rebaseTarget }, `Rebased onto ${rebaseTarget}`)} disabled={operationLoading || !rebaseTarget.trim()}>Rebase</button>
              <button onClick={() => void runAction('abort_operation', { operation: 'rebase' }, 'Rebase aborted')} disabled={operationLoading}>Abort Rebase</button>
            </div>
          </div>

          <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const commitHash = event.dataTransfer.getData('text/plain'); if (commitHash) void cherryPickDropped(commitHash) }}>
            Drop commit onto branch to cherry-pick
          </div>
          {dropHint ? <p className="drop-hint">{dropHint}</p> : null}

          <h3>Recovery (Reflog)</h3>
          {reflogLoading ? <p>Loading reflog...</p> : null}
          {reflogError ? <p className="error">{reflogError}</p> : null}
          <div className="stack">
            <select value={selectedReflogHash} onChange={(e) => setSelectedReflogHash(e.target.value)}>
              {reflog.map((entry) => (
                <option key={`${entry.hash}-${entry.selector}`} value={entry.hash}>
                  {entry.selector} {entry.hash.slice(0, 7)} {entry.subject}
                </option>
              ))}
            </select>
            <select value={reflogMode} onChange={(e) => setReflogMode(e.target.value as 'soft' | 'mixed' | 'hard')}>
              <option value="soft">soft</option>
              <option value="mixed">mixed</option>
              <option value="hard">hard</option>
            </select>
            <button onClick={() => void runAction('restore_reflog', { targetHash: selectedReflogHash, mode: reflogMode }, `Restored ${reflogMode} to ${selectedReflogHash.slice(0, 7)}`)} disabled={operationLoading || !selectedReflogHash}>Restore</button>
          </div>

          {operationMessage ? <p className="ok">{operationMessage}</p> : null}
          {operationError ? <p className="error">{operationError}</p> : null}
        </aside>

        <section className="panel center-pane">
          <h2>Commit Graph</h2>
          {graphLoading && commits.length === 0 ? <p>Loading commit graph...</p> : null}
          {graphError ? <p className="error">{graphError}</p> : null}
          {!graphError && commits.length > 0 ? (
            <div className="graph-list" ref={graphListRef} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
              <div className="graph-canvas" style={{ height: totalGraphHeight }}>
                {visibleRows.map((commit, localIndex) => {
                  const absoluteIndex = startIndex + localIndex
                  const x = commit.lane * LANE_GAP + 18
                  const top = absoluteIndex * ROW_HEIGHT
                  const isSelected = selectedHash === commit.hash

                  return (
                    <button
                      type="button"
                      key={commit.hash}
                      className={`commit-row ${isSelected ? 'selected' : ''}`}
                      style={{ top }}
                      draggable
                      onDragStart={(event) => handleDragStart(event, commit.hash)}
                      onClick={() => void onSelectCommit(commit.hash)}
                    >
                      <svg className="graph-svg" width={laneCount * LANE_GAP + 18} height={ROW_HEIGHT}>
                        {commit.parents.map((parentHash) => {
                          const parentIndex = commitIndex.get(parentHash)
                          if (parentIndex === undefined) return null
                          const parent = commits[parentIndex]
                          const x2 = parent.lane * LANE_GAP + 18
                          const y1 = ROW_HEIGHT / 2
                          const y2 = (parentIndex - absoluteIndex) * ROW_HEIGHT + ROW_HEIGHT / 2
                          const bend = Math.max(18, Math.abs(y2 - y1) * 0.22)
                          const d = `M ${x} ${y1} C ${x} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`
                          return <path key={`${commit.hash}-${parentHash}`} d={d} stroke={laneColorForKey(parent.laneKey)} strokeWidth="2" fill="none" strokeLinecap="round" />
                        })}
                        <circle cx={x} cy={ROW_HEIGHT / 2} r={NODE_RADIUS} fill={laneColorForKey(commit.laneKey)} />
                      </svg>

                      <div className="commit-content">
                        <div className="commit-top">
                          <span className="commit-subject">{commit.subject || '(no subject)'}</span>
                          {(commit.branches.length > 0 || commit.tags.length > 0) && (
                            <span className="badges">
                              {commit.branches.map((branch) => <span className="badge badge-branch" key={`${commit.hash}-branch-${branch}`}>{branch}</span>)}
                              {commit.tags.map((tag) => <span className="badge badge-tag" key={`${commit.hash}-tag-${tag}`}>{tag}</span>)}
                            </span>
                          )}
                        </div>
                        <span className="commit-meta">{commit.shortHash} • {commit.author}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </section>

        <aside className="panel right-pane">
          <h2>Details</h2>
          {detailsLoading ? <p>Loading commit details...</p> : null}
          {detailsError ? <p className="error">{detailsError}</p> : null}
          {!detailsError && selectedCommit ? (
            <div className="details-wrap">
              <p><strong>{selectedCommit.subject}</strong></p>
              <p>{selectedCommit.shortHash} • {selectedCommit.author}</p>
              <p>{selectedCommit.date}</p>
              {selectedCommit.body ? <pre className="commit-body">{selectedCommit.body}</pre> : null}
              <h3>Files</h3>
              {selectedCommit.filesTruncated ? (
                <p className="warn">
                  Showing {selectedCommit.files.length} of {selectedCommit.filesTotal} files for performance.
                </p>
              ) : null}
              {selectedCommit.files.length > 0 ? (
                <>
                  <ul className="changes">
                  {selectedCommit.files.slice(0, filesRenderLimit).map((file) => (
                    <li key={`${selectedCommit.hash}-${file.path}`}>
                      <span className="change-path">{file.path}</span>
                      <span className="change-state">+{file.added} / -{file.deleted}</span>
                    </li>
                  ))}
                  </ul>
                  {selectedCommit.files.length > filesRenderLimit ? (
                    <div className="mini-actions">
                      <button onClick={() => setFilesRenderLimit((v) => Math.min(v + 100, selectedCommit.files.length))}>
                        Load {Math.min(100, selectedCommit.files.length - filesRenderLimit)} more
                      </button>
                    </div>
                  ) : null}
                </>
              ) : <p>No file stats available.</p>}
              <h3>Diff Preview</h3>
              <div className="mini-actions">
                <button
                  onClick={() =>
                    status && selectedHash
                      ? void loadDiffPreview(status.repoPath, selectedHash, false)
                      : undefined
                  }
                  disabled={diffLoading || !status || !selectedHash}
                >
                  {diffLoading ? 'Loading Diff...' : 'Load Diff'}
                </button>
              </div>
              {diffError ? <p className="error">{diffError}</p> : null}
              <pre className="diff-preview">{diffPreview ?? 'Diff is loading in background. Click "Load Diff" if needed.'}</pre>
            </div>
          ) : null}
        </aside>
      </section>
      <footer className="footer">Clean-room Git client scaffold initialized.</footer>
    </main>
  )
}

export default App
