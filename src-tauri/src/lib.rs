use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoChange {
  path: String,
  staged: String,
  unstaged: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoStatus {
  repo_path: String,
  branch: String,
  upstream: Option<String>,
  ahead: i32,
  behind: i32,
  changes: Vec<RepoChange>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphCommit {
  hash: String,
  short_hash: String,
  parents: Vec<String>,
  author: String,
  date: String,
  subject: String,
  lane: usize,
  lane_key: String,
  branches: Vec<String>,
  tags: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitFileStat {
  path: String,
  added: String,
  deleted: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitDetails {
  hash: String,
  short_hash: String,
  author: String,
  date: String,
  subject: String,
  body: String,
  files: Vec<CommitFileStat>,
  files_total: usize,
  files_truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConflictFile {
  path: String,
  state: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReflogEntry {
  hash: String,
  selector: String,
  subject: String,
  date: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteInfo {
  name: String,
  fetch_url: String,
  push_url: String,
}

fn ensure_repo_path(repo_path: &str) -> Result<(), String> {
  if repo_path.trim().is_empty() {
    return Err("Repository path is required.".to_string());
  }
  if !Path::new(repo_path).exists() {
    return Err(format!("Path does not exist: {repo_path}"));
  }
  Ok(())
}

fn parse_decorations(value: &str) -> (Vec<String>, Vec<String>) {
  let mut branches: Vec<String> = Vec::new();
  let mut tags: Vec<String> = Vec::new();

  for raw in value.split(',') {
    let item = raw.trim();
    if item.is_empty() {
      continue;
    }

    if let Some(tag) = item.strip_prefix("tag: ") {
      tags.push(tag.trim().to_string());
      continue;
    }

    if let Some((_, right)) = item.split_once("->") {
      branches.push(right.trim().to_string());
      continue;
    }

    branches.push(item.to_string());
  }

  (branches, tags)
}

fn run_git(repo_path: &str, args: &[&str], context: &str) -> Result<String, String> {
  let output = Command::new("git")
    .args(["-C", repo_path])
    .args(args)
    .output()
    .map_err(|err| format!("Failed to run git ({context}): {err}"))?;

  if !output.status.success() {
    let stderr = String::from_utf8_lossy(&output.stderr);
    return Err(format!("git {context} failed: {}", stderr.trim()));
  }

  Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[tauri::command]
fn get_repo_status(repo_path: String) -> Result<RepoStatus, String> {
  ensure_repo_path(&repo_path)?;

  let output = Command::new("git")
    .args(["-C", &repo_path, "status", "--porcelain=2", "--branch"])
    .output()
    .map_err(|err| format!("Failed to run git: {err}"))?;

  if !output.status.success() {
    let stderr = String::from_utf8_lossy(&output.stderr);
    return Err(format!("git status failed: {}", stderr.trim()));
  }

  let stdout = String::from_utf8_lossy(&output.stdout);

  let mut branch = "HEAD".to_string();
  let mut upstream: Option<String> = None;
  let mut ahead = 0;
  let mut behind = 0;
  let mut changes: Vec<RepoChange> = Vec::new();

  for line in stdout.lines() {
    if let Some(value) = line.strip_prefix("# branch.head ") {
      branch = value.to_string();
      continue;
    }

    if let Some(value) = line.strip_prefix("# branch.upstream ") {
      upstream = Some(value.to_string());
      continue;
    }

    if let Some(value) = line.strip_prefix("# branch.ab ") {
      for token in value.split_whitespace() {
        if let Some(v) = token.strip_prefix('+') {
          ahead = v.parse::<i32>().unwrap_or(0);
        }
        if let Some(v) = token.strip_prefix('-') {
          behind = v.parse::<i32>().unwrap_or(0);
        }
      }
      continue;
    }

    if line.starts_with("1 ") || line.starts_with("2 ") {
      let fields: Vec<&str> = line.split_whitespace().collect();
      if fields.len() >= 9 {
        let xy = fields[1];
        let path = fields.last().unwrap_or(&"").to_string();
        let staged = xy.chars().next().unwrap_or('.').to_string();
        let unstaged = xy.chars().nth(1).unwrap_or('.').to_string();

        changes.push(RepoChange {
          path,
          staged,
          unstaged,
        });
      }
    } else if let Some(rest) = line.strip_prefix("? ") {
      changes.push(RepoChange {
        path: rest.to_string(),
        staged: ".".to_string(),
        unstaged: "?".to_string(),
      });
    }
  }

  Ok(RepoStatus {
    repo_path,
    branch,
    upstream,
    ahead,
    behind,
    changes,
  })
}

#[tauri::command]
fn get_commit_graph(repo_path: String, limit: Option<u32>) -> Result<Vec<GraphCommit>, String> {
  ensure_repo_path(&repo_path)?;
  let max = limit.unwrap_or(160).min(500).to_string();

  let output = Command::new("git")
    .args([
      "-C",
      &repo_path,
      "log",
      "--all",
      "--date=iso-strict",
      "--decorate=short",
      "--pretty=format:%H%x1f%P%x1f%an%x1f%ad%x1f%s%x1f%D%x1e",
      "-n",
      &max,
    ])
    .output()
    .map_err(|err| format!("Failed to run git log: {err}"))?;

  if !output.status.success() {
    let stderr = String::from_utf8_lossy(&output.stderr);
    return Err(format!("git log failed: {}", stderr.trim()));
  }

  let raw = String::from_utf8_lossy(&output.stdout);
  let mut commits: Vec<GraphCommit> = Vec::new();
  let mut lane_by_hash: HashMap<String, (usize, String)> = HashMap::new();
  let mut next_lane: usize = 0;

  for record in raw.split('\u{1e}') {
    if record.trim().is_empty() {
      continue;
    }
    let parts: Vec<&str> = record.split('\u{1f}').collect();
    if parts.len() < 6 {
      continue;
    }

    let hash = parts[0].trim().to_string();
    let parents: Vec<String> = parts[1]
      .split_whitespace()
      .filter(|s| !s.trim().is_empty())
      .map(|s| s.trim().to_string())
      .collect();
    let author = parts[2].trim().to_string();
    let date = parts[3].trim().to_string();
    let subject = parts[4].trim().to_string();
    let (branches, tags) = parse_decorations(parts[5].trim());

    let (lane, lane_key) = if let Some(existing) = lane_by_hash.remove(&hash) {
      existing
    } else {
      let value = next_lane;
      next_lane += 1;
      (value, hash.clone())
    };

    if let Some(first_parent) = parents.first() {
      lane_by_hash
        .entry(first_parent.clone())
        .or_insert((lane, lane_key.clone()));
    }
    for parent in parents.iter().skip(1) {
      if !lane_by_hash.contains_key(parent) {
        lane_by_hash.insert(parent.clone(), (next_lane, parent.clone()));
        next_lane += 1;
      }
    }

    commits.push(GraphCommit {
      short_hash: hash.chars().take(7).collect(),
      hash,
      parents,
      author,
      date,
      subject,
      lane,
      lane_key,
      branches,
      tags,
    });
  }

  Ok(commits)
}

fn get_commit_details_inner(repo_path: String, commit_hash: String) -> Result<CommitDetails, String> {
  ensure_repo_path(&repo_path)?;
  let hash = commit_hash.trim();
  if hash.is_empty() {
    return Err("Commit hash is required.".to_string());
  }

  let meta_output = Command::new("git")
    .args([
      "-C",
      &repo_path,
      "show",
      "-s",
      "--date=iso-strict",
      "--format=%H%x1f%an%x1f%ad%x1f%s%x1f%b",
      hash,
    ])
    .output()
    .map_err(|err| format!("Failed to run git show (meta): {err}"))?;

  if !meta_output.status.success() {
    let stderr = String::from_utf8_lossy(&meta_output.stderr);
    return Err(format!("git show failed: {}", stderr.trim()));
  }

  let meta_raw = String::from_utf8_lossy(&meta_output.stdout);
  let meta_parts: Vec<&str> = meta_raw.split('\u{1f}').collect();
  if meta_parts.len() < 5 {
    return Err("Unable to parse commit metadata.".to_string());
  }

  let files_output = Command::new("git")
    .args(["-C", &repo_path, "show", "--numstat", "--format=", "-n", "1", hash])
    .output()
    .map_err(|err| format!("Failed to run git show (numstat): {err}"))?;

  if !files_output.status.success() {
    let stderr = String::from_utf8_lossy(&files_output.stderr);
    return Err(format!("git show --numstat failed: {}", stderr.trim()));
  }

  let mut files: Vec<CommitFileStat> = Vec::new();
  let mut files_total: usize = 0;
  let max_files: usize = 250;
  for line in String::from_utf8_lossy(&files_output.stdout).lines() {
    let fields: Vec<&str> = line.split('\t').collect();
    if fields.len() < 3 {
      continue;
    }
    files_total += 1;
    if files.len() < max_files {
      files.push(CommitFileStat {
        added: fields[0].to_string(),
        deleted: fields[1].to_string(),
        path: fields[2].to_string(),
      });
    }
  }

  let full_hash = meta_parts[0].trim().to_string();

  Ok(CommitDetails {
    short_hash: full_hash.chars().take(7).collect(),
    hash: full_hash,
    author: meta_parts[1].trim().to_string(),
    date: meta_parts[2].trim().to_string(),
    subject: meta_parts[3].trim().to_string(),
    body: meta_parts[4].trim().to_string(),
    files,
    files_total,
    files_truncated: files_total > max_files,
  })
}

#[tauri::command]
async fn get_commit_details(repo_path: String, commit_hash: String) -> Result<CommitDetails, String> {
  tauri::async_runtime::spawn_blocking(move || get_commit_details_inner(repo_path, commit_hash))
    .await
    .map_err(|err| format!("Failed to join get_commit_details task: {err}"))?
}

fn get_commit_diff_preview_inner(
  repo_path: String,
  commit_hash: String,
  max_chars: Option<usize>,
) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  let hash = commit_hash.trim();
  if hash.is_empty() {
    return Err("Commit hash is required.".to_string());
  }

  let output = Command::new("git")
    .args([
      "-C",
      &repo_path,
      "show",
      "--no-color",
      "--patch",
      "--format=",
      "-n",
      "1",
      hash,
    ])
    .output()
    .map_err(|err| format!("Failed to run git show (patch): {err}"))?;

  if !output.status.success() {
    let stderr = String::from_utf8_lossy(&output.stderr);
    return Err(format!("git show --patch failed: {}", stderr.trim()));
  }

  let mut diff_preview = String::from_utf8_lossy(&output.stdout).to_string();
  let cap = max_chars.unwrap_or(16000);
  if diff_preview.chars().count() > cap {
    diff_preview = diff_preview.chars().take(cap).collect::<String>() + "\n\n...diff truncated...";
  }
  Ok(diff_preview)
}

#[tauri::command]
async fn get_commit_diff_preview(
  repo_path: String,
  commit_hash: String,
  max_chars: Option<usize>,
) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    get_commit_diff_preview_inner(repo_path, commit_hash, max_chars)
  })
  .await
  .map_err(|err| format!("Failed to join get_commit_diff_preview task: {err}"))?
}

#[tauri::command]
fn list_conflicts(repo_path: String) -> Result<Vec<ConflictFile>, String> {
  ensure_repo_path(&repo_path)?;
  let stdout = run_git(&repo_path, &["status", "--porcelain"], "status --porcelain")?;
  let mut results: Vec<ConflictFile> = Vec::new();

  for line in stdout.lines() {
    if line.len() < 4 {
      continue;
    }
    let state = line[0..2].to_string();
    let path = line[3..].to_string();
    let is_conflict = matches!(
      state.as_str(),
      "UU" | "AA" | "DD" | "AU" | "UA" | "DU" | "UD"
    );
    if is_conflict {
      results.push(ConflictFile { path, state });
    }
  }

  Ok(results)
}

#[tauri::command]
fn resolve_conflict(repo_path: String, file_path: String, strategy: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if file_path.trim().is_empty() {
    return Err("File path is required.".to_string());
  }

  match strategy.trim() {
    "ours" => {
      run_git(
        &repo_path,
        &["checkout", "--ours", "--", file_path.trim()],
        "checkout --ours",
      )?;
      run_git(&repo_path, &["add", "--", file_path.trim()], "add")?;
      Ok(format!("Resolved with ours: {}", file_path.trim()))
    }
    "theirs" => {
      run_git(
        &repo_path,
        &["checkout", "--theirs", "--", file_path.trim()],
        "checkout --theirs",
      )?;
      run_git(&repo_path, &["add", "--", file_path.trim()], "add")?;
      Ok(format!("Resolved with theirs: {}", file_path.trim()))
    }
    "manual" => Ok("Manual resolution mode: edit file then mark resolved.".to_string()),
    _ => Err("Unknown strategy. Use ours|theirs|manual.".to_string()),
  }
}

#[tauri::command]
fn mark_resolved(repo_path: String, file_path: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  run_git(&repo_path, &["add", "--", file_path.trim()], "add")?;
  Ok(format!("Marked resolved: {}", file_path.trim()))
}

#[tauri::command]
fn stage_file(repo_path: String, file_path: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  run_git(&repo_path, &["add", "--", file_path.trim()], "add")?;
  Ok(format!("Staged: {}", file_path.trim()))
}

#[tauri::command]
fn unstage_file(repo_path: String, file_path: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  match run_git(
    &repo_path,
    &["restore", "--staged", "--", file_path.trim()],
    "restore --staged",
  ) {
    Ok(_) => Ok(format!("Unstaged: {}", file_path.trim())),
    Err(_) => {
      run_git(&repo_path, &["reset", "HEAD", "--", file_path.trim()], "reset HEAD")?;
      Ok(format!("Unstaged: {}", file_path.trim()))
    }
  }
}

#[tauri::command]
fn discard_file(repo_path: String, file_path: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  match run_git(
    &repo_path,
    &["restore", "--worktree", "--", file_path.trim()],
    "restore --worktree",
  ) {
    Ok(_) => Ok(format!("Discarded working tree changes: {}", file_path.trim())),
    Err(_) => {
      run_git(&repo_path, &["checkout", "--", file_path.trim()], "checkout --")?;
      Ok(format!("Discarded working tree changes: {}", file_path.trim()))
    }
  }
}

#[tauri::command]
fn create_commit(repo_path: String, message: String, amend: bool) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if message.trim().is_empty() {
    return Err("Commit message is required.".to_string());
  }
  if amend {
    run_git(
      &repo_path,
      &["commit", "--amend", "-m", message.trim()],
      "commit --amend",
    )?;
    Ok("Amended commit.".to_string())
  } else {
    run_git(&repo_path, &["commit", "-m", message.trim()], "commit")?;
    Ok("Created commit.".to_string())
  }
}

#[tauri::command]
fn create_branch(repo_path: String, branch_name: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if branch_name.trim().is_empty() {
    return Err("Branch name is required.".to_string());
  }
  run_git(
    &repo_path,
    &["checkout", "-b", branch_name.trim()],
    "checkout -b",
  )?;
  Ok(format!("Created and switched to {}", branch_name.trim()))
}

#[tauri::command]
fn switch_branch(repo_path: String, branch_name: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if branch_name.trim().is_empty() {
    return Err("Branch name is required.".to_string());
  }
  run_git(&repo_path, &["checkout", branch_name.trim()], "checkout")?;
  Ok(format!("Switched to {}", branch_name.trim()))
}

#[tauri::command]
fn delete_branch(repo_path: String, branch_name: String, force: bool) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if branch_name.trim().is_empty() {
    return Err("Branch name is required.".to_string());
  }
  let flag = if force { "-D" } else { "-d" };
  run_git(&repo_path, &["branch", flag, branch_name.trim()], "branch delete")?;
  Ok(format!("Deleted branch {}", branch_name.trim()))
}

#[tauri::command]
fn merge_branch(repo_path: String, branch_name: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if branch_name.trim().is_empty() {
    return Err("Branch name is required.".to_string());
  }
  run_git(&repo_path, &["merge", branch_name.trim()], "merge")?;
  Ok(format!("Merged branch {}", branch_name.trim()))
}

#[tauri::command]
fn rebase_onto(repo_path: String, target: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if target.trim().is_empty() {
    return Err("Rebase target is required.".to_string());
  }
  run_git(&repo_path, &["rebase", target.trim()], "rebase")?;
  Ok(format!("Rebased onto {}", target.trim()))
}

#[tauri::command]
fn cherry_pick_commit(repo_path: String, commit_hash: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if commit_hash.trim().is_empty() {
    return Err("Commit hash is required.".to_string());
  }
  run_git(&repo_path, &["cherry-pick", commit_hash.trim()], "cherry-pick")?;
  Ok(format!("Cherry-picked {}", commit_hash.trim()))
}

#[tauri::command]
fn abort_operation(repo_path: String, operation: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  let op = operation.trim();
  let args: Vec<&str> = match op {
    "merge" => vec!["merge", "--abort"],
    "rebase" => vec!["rebase", "--abort"],
    "cherry-pick" => vec!["cherry-pick", "--abort"],
    _ => return Err("Unknown operation. Use merge|rebase|cherry-pick.".to_string()),
  };
  run_git(&repo_path, &args, "abort")?;
  Ok(format!("Aborted {}", op))
}

#[tauri::command]
fn list_reflog(repo_path: String, limit: Option<u32>) -> Result<Vec<ReflogEntry>, String> {
  ensure_repo_path(&repo_path)?;
  let max = limit.unwrap_or(30).min(200).to_string();
  let stdout = run_git(
    &repo_path,
    &[
      "reflog",
      "--date=iso-strict",
      "--pretty=format:%H%x1f%gd%x1f%gs%x1f%ad%x1e",
      "-n",
      &max,
    ],
    "reflog",
  )?;

  let mut rows: Vec<ReflogEntry> = Vec::new();
  for record in stdout.split('\u{1e}') {
    if record.trim().is_empty() {
      continue;
    }
    let parts: Vec<&str> = record.split('\u{1f}').collect();
    if parts.len() < 4 {
      continue;
    }
    rows.push(ReflogEntry {
      hash: parts[0].trim().to_string(),
      selector: parts[1].trim().to_string(),
      subject: parts[2].trim().to_string(),
      date: parts[3].trim().to_string(),
    });
  }
  Ok(rows)
}

#[tauri::command]
fn list_remotes(repo_path: String) -> Result<Vec<RemoteInfo>, String> {
  ensure_repo_path(&repo_path)?;
  let output = run_git(&repo_path, &["remote", "-v"], "remote -v")?;
  let mut by_name: HashMap<String, RemoteInfo> = HashMap::new();

  for line in output.lines() {
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() < 3 {
      continue;
    }
    let name = parts[0].trim().to_string();
    let url = parts[1].trim().to_string();
    let kind = parts[2].trim();
    let entry = by_name.entry(name.clone()).or_insert(RemoteInfo {
      name,
      fetch_url: String::new(),
      push_url: String::new(),
    });
    if kind.contains("(fetch)") {
      entry.fetch_url = url;
    } else if kind.contains("(push)") {
      entry.push_url = url;
    }
  }

  let mut remotes: Vec<RemoteInfo> = by_name.into_values().collect();
  remotes.sort_by(|a, b| a.name.cmp(&b.name));
  Ok(remotes)
}

#[tauri::command]
fn configure_remote_and_reconcile(
  repo_path: String,
  remote_name: String,
  remote_url: String,
) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  let name = remote_name.trim();
  let url = remote_url.trim();
  if name.is_empty() {
    return Err("Remote name is required.".to_string());
  }
  if url.is_empty() {
    return Err("Remote URL is required.".to_string());
  }

  let remote_exists = run_git(&repo_path, &["remote", "get-url", name], "remote get-url").is_ok();
  if remote_exists {
    run_git(&repo_path, &["remote", "set-url", name, url], "remote set-url")?;
    let _ = run_git(
      &repo_path,
      &["remote", "set-url", "--push", name, url],
      "remote set-url --push",
    );
  } else {
    run_git(&repo_path, &["remote", "add", name, url], "remote add")?;
  }

  run_git(&repo_path, &["fetch", "--prune", name], "fetch --prune")?;

  if let Ok(branch) = run_git(&repo_path, &["rev-parse", "--abbrev-ref", "HEAD"], "rev-parse") {
    let current = branch.trim();
    if !current.is_empty() && current != "HEAD" {
      let upstream = format!("{name}/{current}");
      let _ = run_git(
        &repo_path,
        &["branch", "--set-upstream-to", &upstream, current],
        "branch --set-upstream-to",
      );
    }
  }

  Ok(format!("Remote {name} configured and reconciled."))
}

#[tauri::command]
fn pull_remote(repo_path: String, remote_name: String, branch: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  let remote = remote_name.trim();
  let local_branch = branch.trim();
  if remote.is_empty() {
    return Err("Remote name is required.".to_string());
  }
  if local_branch.is_empty() || local_branch == "HEAD" {
    return Err("A checked-out branch is required for pull.".to_string());
  }

  run_git(&repo_path, &["fetch", "--prune", remote], "fetch --prune")?;
  run_git(
    &repo_path,
    &["pull", "--ff-only", remote, local_branch],
    "pull --ff-only",
  )?;
  Ok(format!("Pulled {remote}/{local_branch}"))
}

#[tauri::command]
fn push_remote(repo_path: String, remote_name: String, branch: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  let remote = remote_name.trim();
  let local_branch = branch.trim();
  if remote.is_empty() {
    return Err("Remote name is required.".to_string());
  }
  if local_branch.is_empty() || local_branch == "HEAD" {
    return Err("A checked-out branch is required for push.".to_string());
  }

  run_git(&repo_path, &["push", remote, local_branch], "push")?;
  Ok(format!("Pushed {local_branch} to {remote}"))
}

#[tauri::command]
fn pick_repo_folder() -> Option<String> {
  rfd::FileDialog::new()
    .pick_folder()
    .map(|path| path.display().to_string())
}

#[cfg(test)]
mod tests {
  use super::parse_decorations;

  #[test]
  fn parse_decorations_handles_branches_and_tags() {
    let input = "HEAD, master, tag: v1.0, origin/main";
    let (branches, tags) = parse_decorations(input);
    assert!(branches.contains(&"HEAD".to_string()));
    assert!(branches.contains(&"master".to_string()));
    assert!(branches.contains(&"origin/main".to_string()));
    assert_eq!(tags, vec!["v1.0"]);
  }
}

#[tauri::command]
fn restore_reflog(repo_path: String, target_hash: String, mode: String) -> Result<String, String> {
  ensure_repo_path(&repo_path)?;
  if target_hash.trim().is_empty() {
    return Err("Target hash is required.".to_string());
  }
  let reset_mode = match mode.trim() {
    "soft" => "--soft",
    "mixed" => "--mixed",
    "hard" => "--hard",
    _ => return Err("Unknown mode. Use soft|mixed|hard.".to_string()),
  };
  run_git(
    &repo_path,
    &["reset", reset_mode, target_hash.trim()],
    "reset",
  )?;
  Ok(format!("Reset {} to {}", mode.trim(), target_hash.trim()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_repo_status,
        get_commit_graph,
        get_commit_details,
        get_commit_diff_preview,
        list_conflicts,
        resolve_conflict,
        mark_resolved,
        stage_file,
        unstage_file,
        discard_file,
        create_commit,
        create_branch,
        switch_branch,
        delete_branch,
        merge_branch,
        rebase_onto,
        abort_operation,
        cherry_pick_commit,
        list_reflog,
        list_remotes,
        configure_remote_and_reconcile,
        pull_remote,
        push_remote,
        restore_reflog,
        pick_repo_folder
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
