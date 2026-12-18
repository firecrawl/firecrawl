//! Select the package runner used to start the Firecrawl MCP server.

use std::ffi::{OsStr, OsString};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpRunner {
  Npx,
  Bunx,
}

impl McpRunner {
  pub fn command(self) -> &'static str {
    match (self, cfg!(windows)) {
      (Self::Npx, true) => "npx.cmd",
      (Self::Bunx, true) => "bunx.cmd",
      (Self::Npx, false) => "npx",
      (Self::Bunx, false) => "bunx",
    }
  }

  pub fn label(self) -> &'static str {
    match self {
      Self::Npx => "npx",
      Self::Bunx => "bunx",
    }
  }
}

/// Select an explicitly requested runner, or prefer npx and fall back to bunx.
pub fn select(configured: Option<&str>, path: Option<&OsStr>) -> Result<McpRunner, String> {
  if let Some(configured) = configured.map(str::trim).filter(|value| !value.is_empty()) {
    let runner = match configured.to_ascii_lowercase().as_str() {
      "npx" => Ok(McpRunner::Npx),
      "bunx" => Ok(McpRunner::Bunx),
      _ => Err(format!(
        "unsupported FIRECRAWL_MCP_RUNNER `{configured}`; use `npx` or `bunx`"
      )),
    }?;
    if let Some(path) = path {
      if !on_path(path, runner) {
        return Err(format!(
          "FIRECRAWL_MCP_RUNNER is set to `{}`, but it was not found on PATH",
          runner.label()
        ));
      }
    }
    return Ok(runner);
  }

  let path = path.unwrap_or_default();
  if on_path(path, McpRunner::Npx) {
    Ok(McpRunner::Npx)
  } else if on_path(path, McpRunner::Bunx) {
    Ok(McpRunner::Bunx)
  } else {
    Err("the MCP server needs `npx` (Node.js 22+) or `bunx` (Bun), but neither was found on PATH. Install Node.js from https://nodejs.org or Bun from https://bun.sh and try again.".to_string())
  }
}

fn on_path(path: &OsStr, runner: McpRunner) -> bool {
  let executable = runner.command();
  std::env::split_paths(path).any(|dir| dir.join(executable).is_file())
}

pub fn args(runner: McpRunner, package: &str) -> [OsString; 2] {
  let install_flag = match runner {
    McpRunner::Npx | McpRunner::Bunx => "-y",
  };
  [install_flag.into(), package.into()]
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
  };

  static NEXT_TEMP_DIR: AtomicU64 = AtomicU64::new(0);

  fn fake_path(runners: &[McpRunner]) -> (PathBuf, OsString) {
    let dir = std::env::temp_dir().join(format!(
      "firecrawl-mcp-runner-{}-{}",
      std::process::id(),
      NEXT_TEMP_DIR.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    for runner in runners {
      fs::write(dir.join(runner.command()), "").unwrap();
    }
    let path = std::env::join_paths([&dir]).unwrap();
    (dir, path)
  }

  #[test]
  fn defaults_to_npx_when_both_runners_are_available() {
    let (dir, path) = fake_path(&[McpRunner::Npx, McpRunner::Bunx]);
    assert_eq!(select(None, Some(&path)).unwrap(), McpRunner::Npx);
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn falls_back_to_bunx_when_npx_is_missing() {
    let (dir, path) = fake_path(&[McpRunner::Bunx]);
    assert_eq!(select(None, Some(&path)).unwrap(), McpRunner::Bunx);
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn explicit_runner_does_not_depend_on_path_detection() {
    assert_eq!(select(Some("bunx"), None).unwrap(), McpRunner::Bunx);
    assert_eq!(select(Some("NPX"), None).unwrap(), McpRunner::Npx);
  }

  #[test]
  fn explicit_runner_reports_when_missing_from_path() {
    let (dir, path) = fake_path(&[]);
    assert!(select(Some("bunx"), Some(&path))
      .unwrap_err()
      .contains("not found on PATH"));
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn rejects_unknown_runner_names() {
    assert!(select(Some("pnpm"), None)
      .unwrap_err()
      .contains("use `npx` or `bunx`"));
  }

  #[test]
  fn reports_when_neither_runner_is_available() {
    let (dir, path) = fake_path(&[]);
    assert!(select(None, Some(&path))
      .unwrap_err()
      .contains("neither was found"));
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn runners_receive_the_package_install_arguments() {
    assert_eq!(
      args(McpRunner::Bunx, "firecrawl-mcp"),
      [OsString::from("-y"), OsString::from("firecrawl-mcp")]
    );
  }
}
