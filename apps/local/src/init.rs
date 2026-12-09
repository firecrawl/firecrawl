//! `firecrawl-local init`: add Firecrawl to every AI coding tool on this
//! machine in one command.
//!
//! Each tool keeps its MCP servers in its own config file. This finds the
//! ones that exist, backs each up, and adds a `firecrawl` entry that runs
//! `firecrawl-local mcp`. Nothing else in the file is touched.

use std::{
  ffi::OsString,
  fs,
  path::{Path, PathBuf},
};

use serde_json::{json, Map, Value};

pub struct InitOptions {
  /// Limit to these tools (names as in `targets()`); empty means every tool found.
  pub only: Vec<String>,
  /// Print what would change and write nothing.
  pub dry_run: bool,
  /// Home directory to look in. Tests point this at a temp directory.
  pub home: PathBuf,
  /// Path to this binary, written into each config.
  pub binary: PathBuf,
  /// Write `mcp --public-only` so the server refuses private-network targets.
  pub public_only: bool,
  /// Overwrite a `firecrawl` entry that points at something other than
  /// Firecrawl Local (for example the hosted Firecrawl MCP server).
  pub replace: bool,
}

/// The home directory to look for tool configs in: `HOME`, or `USERPROFILE`
/// on Windows, where `HOME` is usually not set. Empty values are ignored.
pub fn resolve_home(home: Option<OsString>, userprofile: Option<OsString>) -> Option<PathBuf> {
  [home, userprofile]
    .into_iter()
    .flatten()
    .find(|v| !v.is_empty())
    .map(PathBuf::from)
}

enum Kind {
  /// JSON file with a top-level object of servers under `key`.
  Json { key: &'static str },
  /// Codex's TOML file with `[mcp_servers.<name>]` tables.
  CodexToml,
}

struct Target {
  name: &'static str,
  label: &'static str,
  /// Path relative to the home directory.
  config: &'static str,
  /// Directory whose existence means the tool is installed.
  marker: &'static str,
  kind: Kind,
}

// Claude desktop keeps its config in the platform's app-data folder: the
// same places `cloud::cli_credentials_path` uses for the Firecrawl CLI.
#[cfg(target_os = "macos")]
const CLAUDE_DESKTOP_DIR: &str = "Library/Application Support/Claude";
#[cfg(target_os = "macos")]
const CLAUDE_DESKTOP_CONFIG: &str = "Library/Application Support/Claude/claude_desktop_config.json";
#[cfg(target_os = "windows")]
const CLAUDE_DESKTOP_DIR: &str = "AppData/Roaming/Claude";
#[cfg(target_os = "windows")]
const CLAUDE_DESKTOP_CONFIG: &str = "AppData/Roaming/Claude/claude_desktop_config.json";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const CLAUDE_DESKTOP_DIR: &str = ".config/Claude";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const CLAUDE_DESKTOP_CONFIG: &str = ".config/Claude/claude_desktop_config.json";

fn targets() -> Vec<Target> {
  vec![
    Target {
      name: "claude-code",
      label: "Claude Code",
      config: ".claude.json",
      marker: ".claude",
      kind: Kind::Json { key: "mcpServers" },
    },
    Target {
      name: "claude-desktop",
      label: "Claude desktop",
      config: CLAUDE_DESKTOP_CONFIG,
      marker: CLAUDE_DESKTOP_DIR,
      kind: Kind::Json { key: "mcpServers" },
    },
    Target {
      name: "cursor",
      label: "Cursor",
      config: ".cursor/mcp.json",
      marker: ".cursor",
      kind: Kind::Json { key: "mcpServers" },
    },
    Target {
      name: "windsurf",
      label: "Windsurf",
      config: ".codeium/windsurf/mcp_config.json",
      marker: ".codeium/windsurf",
      kind: Kind::Json { key: "mcpServers" },
    },
    Target {
      name: "gemini",
      label: "Gemini CLI",
      config: ".gemini/settings.json",
      marker: ".gemini",
      kind: Kind::Json { key: "mcpServers" },
    },
    Target {
      name: "codex",
      label: "Codex",
      config: ".codex/config.toml",
      marker: ".codex",
      kind: Kind::CodexToml,
    },
  ]
}

pub fn target_names() -> Vec<&'static str> {
  targets().iter().map(|t| t.name).collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
  Added,
  /// An older Firecrawl Local entry was rewritten. Holds a description of it.
  Updated(String),
  AlreadySet,
  /// A `firecrawl` entry for some other server exists and was replaced
  /// because `replace` was set. Holds a description of it.
  Replaced(String),
  /// A `firecrawl` entry for some other server exists and was left alone.
  /// Holds a description of it.
  Conflict(String),
}

/// Decide what to do with an existing `firecrawl` entry that differs from
/// the one we would write.
fn outcome_for_existing(ours: bool, previous: String, replace: bool) -> Outcome {
  if ours {
    Outcome::Updated(previous)
  } else if replace {
    Outcome::Replaced(previous)
  } else {
    Outcome::Conflict(previous)
  }
}

/// Whether `command` runs this tool: its file name is `firecrawl-local`
/// (with or without `.exe`). Both `/` and `\` count as separators so a
/// Windows path is recognised on any platform.
fn is_local_command(command: &str) -> bool {
  let name = command.rsplit(['/', '\\']).next().unwrap_or(command);
  let name = name.to_ascii_lowercase();
  name == "firecrawl-local" || name == "firecrawl-local.exe"
}

fn server_args(public_only: bool) -> Vec<&'static str> {
  if public_only {
    vec!["mcp", "--public-only"]
  } else {
    vec!["mcp"]
  }
}

fn backup(path: &Path) -> Result<(), String> {
  if path.exists() {
    let mut bak = path.as_os_str().to_owned();
    bak.push(".firecrawl-bak");
    fs::copy(path, PathBuf::from(bak))
      .map_err(|e| format!("could not back up {}: {e}", path.display()))?;
  }
  Ok(())
}

fn server_entry(binary: &Path, public_only: bool) -> Value {
  json!({ "command": binary.to_string_lossy(), "args": server_args(public_only) })
}

const REDACTED: &str = "***";

/// Whether a flag name looks like it carries a secret.
fn is_secret_name(name: &str) -> bool {
  let name = name.to_ascii_lowercase();
  ["key", "token", "secret", "password", "auth"]
    .iter()
    .any(|w| name.contains(w))
}

/// Only the scheme and host of a URL: hosted MCP URLs can carry the API key
/// in their path or query.
fn redact_url(raw: &str) -> String {
  match url::Url::parse(raw) {
    Ok(u) if u.host_str().is_some() => {
      let host = u.host_str().unwrap_or_default();
      let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
      let rest = if u.path().len() > 1 || u.query().is_some() {
        "/..."
      } else {
        ""
      };
      format!("{}://{host}{port}{rest}", u.scheme())
    }
    _ => REDACTED.to_string(),
  }
}

/// Whether `arg` names the Firecrawl MCP package, optionally with a version
/// (`firecrawl-mcp`, `@mendable/firecrawl-mcp@3.2.1`). These are fixed names,
/// so printing them can never reveal a secret.
fn is_firecrawl_package(arg: &str) -> bool {
  ["firecrawl-mcp", "@mendable/firecrawl-mcp"]
    .iter()
    .any(|name| {
      arg
        .strip_prefix(name)
        .is_some_and(|rest| match rest.strip_prefix('@') {
          None => rest.is_empty(),
          Some(version) => {
            matches!(version, "latest" | "next")
              || (!version.is_empty()
                && version
                  .chars()
                  .all(|c| c.is_ascii_digit() || ".^~".contains(c)))
          }
        })
    })
}

/// Whether a flag name is safe to print: a plain `-x` / `--some-flag`.
fn is_plain_flag(flag: &str) -> bool {
  flag.starts_with('-')
    && flag.len() <= 40
    && flag
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A command line that is safe to print. Argument values are never shown,
/// because no rule can tell a token from an ordinary value: only the command,
/// plain flag names (`--header`, `--port=***`), the Firecrawl MCP package name
/// and the `mcp` subcommand of Firecrawl Local itself. Everything else, and
/// anything right after a secret-looking flag, becomes `***`.
fn describe_command(command: &str, args: &[&str]) -> String {
  let local = is_local_command(command);
  let mut prev_secret_flag = false;
  let mut parts = vec![command.to_string()];
  for arg in args {
    let shown = if prev_secret_flag {
      REDACTED.to_string()
    } else if arg.starts_with('-') {
      match arg.split_once('=') {
        Some((name, _)) if is_plain_flag(name) => format!("{name}={REDACTED}"),
        None if is_plain_flag(arg) => arg.to_string(),
        _ => REDACTED.to_string(),
      }
    } else if is_firecrawl_package(arg) || (local && *arg == "mcp") {
      arg.to_string()
    } else {
      REDACTED.to_string()
    };
    prev_secret_flag = arg.starts_with('-') && !arg.contains('=') && is_secret_name(arg);
    parts.push(shown);
  }
  parts.join(" ")
}

/// A short description of an existing JSON server entry that is safe to
/// print: never its `env` or `headers`, and no secrets from its arguments.
fn describe_json_entry(entry: &Value) -> String {
  if let Some(command) = entry.get("command").and_then(Value::as_str) {
    let args: Vec<&str> = entry
      .get("args")
      .and_then(Value::as_array)
      .map(|a| a.iter().filter_map(Value::as_str).collect())
      .unwrap_or_default();
    describe_command(command, &args)
  } else if let Some(url) = ["url", "serverUrl", "httpUrl"]
    .iter()
    .find_map(|k| entry.get(*k).and_then(Value::as_str))
  {
    redact_url(url)
  } else {
    "an entry without a command".to_string()
  }
}

/// Merge the server entry into a JSON config, keeping every other key and
/// the file's key order.
fn merge_json(
  existing: Option<&str>,
  key: &str,
  binary: &Path,
  public_only: bool,
  replace: bool,
) -> Result<(String, Outcome), String> {
  let mut root: Value = match existing {
    Some(text) if !text.trim().is_empty() => serde_json::from_str(text)
      .map_err(|e| format!("the file is not valid JSON ({e}); left untouched"))?,
    _ => Value::Object(Map::new()),
  };
  let obj = root
    .as_object_mut()
    .ok_or_else(|| "the file's top level is not a JSON object; left untouched".to_string())?;
  let servers = obj
    .entry(key.to_string())
    .or_insert_with(|| Value::Object(Map::new()));
  let servers = servers
    .as_object_mut()
    .ok_or_else(|| format!("'{key}' is not an object; left untouched"))?;
  let entry = server_entry(binary, public_only);
  let outcome = match servers.get("firecrawl") {
    Some(current) if *current == entry => Outcome::AlreadySet,
    Some(current) => {
      let ours = current
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(is_local_command);
      outcome_for_existing(ours, describe_json_entry(current), replace)
    }
    None => Outcome::Added,
  };
  if matches!(outcome, Outcome::Conflict(_)) {
    return Ok((existing.unwrap_or_default().to_string(), outcome));
  }
  servers.insert("firecrawl".to_string(), entry);
  let mut text = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
  text.push('\n');
  Ok((text, outcome))
}

fn toml_string(s: &str) -> String {
  format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Parse a single-line TOML basic (`"..."`) or literal (`'...'`) string at
/// the start of `value`, ignoring whatever follows it (such as a `# comment`).
/// Multi-line strings and other value types give `None`.
fn parse_toml_string(value: &str) -> Option<String> {
  let value = value.trim_start();
  if value.starts_with("\"\"\"") || value.starts_with("'''") {
    return None;
  }
  if let Some(rest) = value.strip_prefix('\'') {
    return rest.split_once('\'').map(|(s, _)| s.to_string());
  }
  let rest = value.strip_prefix('"')?;
  let mut out = String::new();
  let mut chars = rest.chars();
  while let Some(c) = chars.next() {
    match c {
      '"' => return Some(out),
      '\\' => match chars.next()? {
        'n' => out.push('\n'),
        't' => out.push('\t'),
        'r' => out.push('\r'),
        other => out.push(other),
      },
      c => out.push(c),
    }
  }
  None
}

/// The string value of `key = ...` in a Codex server table.
fn codex_value(table: &str, key: &str) -> Option<String> {
  table.lines().find_map(|line| {
    let (k, value) = line.split_once('=')?;
    if k.trim() != key {
      return None;
    }
    parse_toml_string(value)
  })
}

/// Whether a TOML line is the header of a sub-table of the Firecrawl server,
/// such as `[mcp_servers.firecrawl.env]`.
fn is_firecrawl_subtable_header(line: &str) -> bool {
  let line = line.trim_start();
  line
    .strip_prefix("[[")
    .or_else(|| line.strip_prefix('['))
    .is_some_and(|rest| rest.trim_start().starts_with("mcp_servers.firecrawl."))
}

/// Drop every `[mcp_servers.firecrawl.*]` sub-table, for example the `env`
/// table of a hosted entry, which holds its API key.
fn remove_firecrawl_subtables(text: &str) -> String {
  let mut out = String::with_capacity(text.len());
  let mut skipping = false;
  for line in text.split_inclusive('\n') {
    if line.trim_start().starts_with('[') {
      skipping = is_firecrawl_subtable_header(line);
    }
    if !skipping {
      out.push_str(line);
    }
  }
  out
}

/// Add or replace the `[mcp_servers.firecrawl]` table in Codex's config,
/// leaving the rest of the file byte-for-byte as it was.
fn merge_codex_toml(
  existing: Option<&str>,
  binary: &Path,
  public_only: bool,
  replace: bool,
) -> (String, Outcome) {
  let args = server_args(public_only)
    .iter()
    .map(|a| toml_string(a))
    .collect::<Vec<_>>()
    .join(", ");
  let block = format!(
    "[mcp_servers.firecrawl]\ncommand = {}\nargs = [{args}]\n",
    toml_string(&binary.to_string_lossy())
  );
  let text = existing.unwrap_or("");
  let header = "[mcp_servers.firecrawl]";
  match text.find(header) {
    Some(start) => {
      // The table runs until the next table header or the end of the file.
      let after = &text[start + header.len()..];
      let end = after
        .match_indices("\n[")
        .next()
        .map(|(i, _)| start + header.len() + i + 1)
        .unwrap_or(text.len());
      let current = &text[start..end];
      if current.trim_end() == block.trim_end() {
        return (text.to_string(), Outcome::AlreadySet);
      }
      let command = codex_value(current, "command");
      let ours = command.as_deref().is_some_and(is_local_command);
      let previous = match (&command, codex_value(current, "url")) {
        (Some(c), _) => describe_command(c, &[]),
        (None, Some(u)) => redact_url(&u),
        (None, None) => "an entry without a command".to_string(),
      };
      let outcome = outcome_for_existing(ours, previous, replace);
      if matches!(outcome, Outcome::Conflict(_)) {
        return (text.to_string(), outcome);
      }
      let mut out = String::with_capacity(text.len() + block.len());
      out.push_str(&text[..start]);
      out.push_str(&block);
      if end < text.len() {
        out.push('\n');
      }
      out.push_str(&text[end..]);
      // A replaced server's sub-tables (its `env`, with the hosted API key)
      // would otherwise carry over to the local server.
      if matches!(outcome, Outcome::Replaced(_)) {
        out = remove_firecrawl_subtables(&out);
      }
      (out, outcome)
    }
    None => {
      let mut out = text.to_string();
      if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
      }
      if !out.is_empty() {
        out.push('\n');
      }
      out.push_str(&block);
      (out, Outcome::Added)
    }
  }
}

pub struct Report {
  pub lines: Vec<String>,
  pub configured: usize,
}

pub fn run(opts: &InitOptions) -> Report {
  let mut lines = Vec::new();
  let mut configured = 0usize;
  for target in targets() {
    if !opts.only.is_empty() && !opts.only.iter().any(|o| o == target.name) {
      continue;
    }
    let explicitly_asked = opts.only.iter().any(|o| o == target.name);
    if !explicitly_asked && !opts.home.join(target.marker).exists() {
      continue;
    }
    let path = opts.home.join(target.config);
    let existing = fs::read_to_string(&path).ok();
    let merged = match &target.kind {
      Kind::Json { key } => merge_json(
        existing.as_deref(),
        key,
        &opts.binary,
        opts.public_only,
        opts.replace,
      ),
      Kind::CodexToml => Ok(merge_codex_toml(
        existing.as_deref(),
        &opts.binary,
        opts.public_only,
        opts.replace,
      )),
    };
    match merged {
      Err(e) => lines.push(format!(
        "  {}: skipped, {e} ({})",
        target.label,
        path.display()
      )),
      Ok((_, Outcome::AlreadySet)) => {
        configured += 1;
        lines.push(format!("  {}: already set up", target.label));
      }
      Ok((_, Outcome::Conflict(previous))) => lines.push(format!(
        "  {}: skipped, a different 'firecrawl' server is already set up ({previous}); \
         rerun with --replace to overwrite it ({})",
        target.label,
        path.display()
      )),
      Ok((text, outcome)) => {
        let (verb, previous) = match &outcome {
          Outcome::Updated(p) => ("updated", Some(p)),
          Outcome::Replaced(p) => ("replaced", Some(p)),
          _ => ("added", None),
        };
        let was = previous.map(|p| format!(", was: {p}")).unwrap_or_default();
        if opts.dry_run {
          lines.push(format!(
            "  {}: would be {verb} in {}{was}",
            target.label,
            path.display()
          ));
          continue;
        }
        let write = || -> Result<(), String> {
          if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
          }
          backup(&path)?;
          fs::write(&path, &text).map_err(|e| e.to_string())
        };
        match write() {
          Ok(()) => {
            configured += 1;
            lines.push(format!(
              "  {}: {verb} ({}){was}",
              target.label,
              path.display()
            ));
          }
          Err(e) => lines.push(format!(
            "  {}: could not write {} ({e})",
            target.label,
            path.display()
          )),
        }
      }
    }
  }
  Report { lines, configured }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn bin() -> PathBuf {
    PathBuf::from("/usr/local/bin/firecrawl-local")
  }

  #[test]
  fn json_merge_keeps_other_servers_and_keys() {
    let existing = r#"{"theme":"dark","mcpServers":{"other":{"command":"x"}}}"#;
    let (text, outcome) = merge_json(Some(existing), "mcpServers", &bin(), false, false).unwrap();
    assert_eq!(outcome, Outcome::Added);
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(v["theme"], "dark");
    assert_eq!(v["mcpServers"]["other"]["command"], "x");
    assert_eq!(v["mcpServers"]["firecrawl"]["args"][0], "mcp");
    // Key order is preserved: theme still comes first.
    assert!(text.find("theme").unwrap() < text.find("mcpServers").unwrap());

    let (_, again) = merge_json(Some(&text), "mcpServers", &bin(), false, false).unwrap();
    assert_eq!(again, Outcome::AlreadySet);
  }

  #[test]
  fn json_merge_refuses_broken_files() {
    assert!(merge_json(Some("{not json"), "mcpServers", &bin(), false, false).is_err());
    assert!(merge_json(Some("[]"), "mcpServers", &bin(), false, false).is_err());
  }

  #[test]
  fn codex_toml_append_and_replace() {
    let existing = "model = \"gpt\"\n\n[mcp_servers.other]\ncommand = \"x\"\n";
    let (text, outcome) = merge_codex_toml(Some(existing), &bin(), false, false);
    assert_eq!(outcome, Outcome::Added);
    assert!(text.starts_with(existing));
    assert!(text.contains(
      "[mcp_servers.firecrawl]\ncommand = \"/usr/local/bin/firecrawl-local\"\nargs = [\"mcp\"]"
    ));

    let (again, outcome) = merge_codex_toml(Some(&text), &bin(), false, false);
    assert_eq!(outcome, Outcome::AlreadySet);
    assert_eq!(again, text);

    let old = "[mcp_servers.firecrawl]\ncommand = \"/old/path/firecrawl-local\"\n\n[mcp_servers.other]\ncommand = \"x\"\n";
    let (replaced, outcome) = merge_codex_toml(Some(old), &bin(), false, false);
    assert_eq!(
      outcome,
      Outcome::Updated("/old/path/firecrawl-local".to_string())
    );
    assert!(replaced.contains("/usr/local/bin/firecrawl-local"));
    assert!(!replaced.contains("/old/path"));
    assert!(replaced.contains("[mcp_servers.other]\ncommand = \"x\""));
  }

  #[test]
  fn run_only_touches_installed_tools_and_backs_up() {
    let home = std::env::temp_dir().join(format!("fc-init-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(home.join(".cursor")).unwrap();
    fs::write(
      home.join(".cursor/mcp.json"),
      r#"{"mcpServers":{"a":{"command":"b"}}}"#,
    )
    .unwrap();

    let opts = InitOptions {
      only: Vec::new(),
      dry_run: false,
      home: home.clone(),
      binary: bin(),
      public_only: false,
      replace: false,
    };
    let report = run(&opts);
    assert_eq!(report.configured, 1, "{:?}", report.lines);
    let written: Value =
      serde_json::from_str(&fs::read_to_string(home.join(".cursor/mcp.json")).unwrap()).unwrap();
    assert_eq!(written["mcpServers"]["a"]["command"], "b");
    assert_eq!(
      written["mcpServers"]["firecrawl"]["command"],
      "/usr/local/bin/firecrawl-local"
    );
    assert!(home.join(".cursor/mcp.json.firecrawl-bak").exists());
    // Tools that are not installed get no config file.
    assert!(!home.join(".codex/config.toml").exists());
    assert!(!home.join(".claude.json").exists());
    let _ = fs::remove_dir_all(&home);
  }

  #[test]
  fn resolve_home_falls_back_to_userprofile() {
    let os = |s: &str| Some(OsString::from(s));
    assert_eq!(
      resolve_home(os("/home/me"), os(r"C:\Users\me")),
      Some(PathBuf::from("/home/me"))
    );
    // Windows: HOME is not set, USERPROFILE is.
    assert_eq!(
      resolve_home(None, os(r"C:\Users\me")),
      Some(PathBuf::from(r"C:\Users\me"))
    );
    // An empty HOME is treated as unset.
    assert_eq!(
      resolve_home(os(""), os(r"C:\Users\me")),
      Some(PathBuf::from(r"C:\Users\me"))
    );
    assert_eq!(resolve_home(None, None), None);
    assert_eq!(resolve_home(os(""), os("")), None);
  }

  #[test]
  fn recognises_local_binary_paths() {
    assert!(is_local_command("/usr/local/bin/firecrawl-local"));
    assert!(is_local_command("firecrawl-local"));
    assert!(is_local_command(
      r"C:\Users\me\.cargo\bin\firecrawl-local.exe"
    ));
    assert!(is_local_command(r"C:\Tools\FIRECRAWL-LOCAL.EXE"));
    assert!(!is_local_command("npx"));
    assert!(!is_local_command("/usr/bin/firecrawl-mcp"));
    assert!(!is_local_command("/opt/firecrawl-local-old/run"));
  }

  #[test]
  fn json_merge_leaves_a_foreign_firecrawl_server_alone() {
    let hosted = r#"{"mcpServers":{"firecrawl":{"command":"npx","args":["-y","firecrawl-mcp"],"env":{"FIRECRAWL_API_KEY":"fc-x"}}}}"#;
    let (text, outcome) = merge_json(Some(hosted), "mcpServers", &bin(), false, false).unwrap();
    assert_eq!(
      outcome,
      Outcome::Conflict("npx -y firecrawl-mcp".to_string())
    );
    assert_eq!(text, hosted);

    let (text, outcome) = merge_json(Some(hosted), "mcpServers", &bin(), false, true).unwrap();
    assert_eq!(
      outcome,
      Outcome::Replaced("npx -y firecrawl-mcp".to_string())
    );
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
      v["mcpServers"]["firecrawl"]["command"],
      "/usr/local/bin/firecrawl-local"
    );

    // A remote (url) entry is described by its URL.
    let remote = r#"{"mcpServers":{"firecrawl":{"url":"https://mcp.firecrawl.dev/sse"}}}"#;
    let (_, outcome) = merge_json(Some(remote), "mcpServers", &bin(), false, false).unwrap();
    assert_eq!(
      outcome,
      Outcome::Conflict("https://mcp.firecrawl.dev/...".to_string())
    );
  }

  #[test]
  fn json_merge_updates_an_older_local_entry() {
    let old = r#"{"mcpServers":{"firecrawl":{"command":"/old/firecrawl-local","args":["mcp"]}}}"#;
    let (text, outcome) = merge_json(Some(old), "mcpServers", &bin(), false, false).unwrap();
    assert_eq!(
      outcome,
      Outcome::Updated("/old/firecrawl-local mcp".to_string())
    );
    assert!(text.contains("/usr/local/bin/firecrawl-local"));
  }

  #[test]
  fn public_only_is_written_and_toggles_cleanly() {
    let (text, outcome) = merge_json(None, "mcpServers", &bin(), true, false).unwrap();
    assert_eq!(outcome, Outcome::Added);
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
      v["mcpServers"]["firecrawl"]["args"],
      json!(["mcp", "--public-only"])
    );
    let (_, again) = merge_json(Some(&text), "mcpServers", &bin(), true, false).unwrap();
    assert_eq!(again, Outcome::AlreadySet);
    // Dropping the flag later counts as an update of our own entry.
    let (_, off) = merge_json(Some(&text), "mcpServers", &bin(), false, false).unwrap();
    assert!(matches!(off, Outcome::Updated(_)), "{off:?}");

    let (toml, _) = merge_codex_toml(None, &bin(), true, false);
    assert!(
      toml.contains("args = [\"mcp\", \"--public-only\"]"),
      "{toml}"
    );
    let (_, again) = merge_codex_toml(Some(&toml), &bin(), true, false);
    assert_eq!(again, Outcome::AlreadySet);
  }

  #[test]
  fn codex_toml_leaves_a_foreign_firecrawl_server_alone() {
    let hosted = "[mcp_servers.firecrawl]\ncommand = \"npx\"\nargs = [\"-y\", \"firecrawl-mcp\"]\n\n[mcp_servers.other]\ncommand = \"x\"\n";
    let (text, outcome) = merge_codex_toml(Some(hosted), &bin(), false, false);
    assert_eq!(outcome, Outcome::Conflict("npx".to_string()));
    assert_eq!(text, hosted);

    let (text, outcome) = merge_codex_toml(Some(hosted), &bin(), false, true);
    assert_eq!(outcome, Outcome::Replaced("npx".to_string()));
    assert!(text.contains("/usr/local/bin/firecrawl-local"));
    assert!(!text.contains("firecrawl-mcp"));
    assert!(text.contains("[mcp_servers.other]\ncommand = \"x\""));

    // A Windows path in a literal string is still recognised as ours.
    let win = "[mcp_servers.firecrawl]\ncommand = 'C:\\Users\\me\\.cargo\\bin\\firecrawl-local.exe'\nargs = [\"mcp\"]\n";
    let (_, outcome) = merge_codex_toml(Some(win), &bin(), false, false);
    assert!(matches!(outcome, Outcome::Updated(_)), "{outcome:?}");
  }

  #[test]
  fn run_dry_run_reports_conflicts_and_writes_nothing() {
    let home = std::env::temp_dir().join(format!("fc-init-conflict-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(home.join(".cursor")).unwrap();
    let hosted = r#"{"mcpServers":{"firecrawl":{"command":"npx","args":["-y","firecrawl-mcp"]}}}"#;
    fs::write(home.join(".cursor/mcp.json"), hosted).unwrap();

    let mut opts = InitOptions {
      only: Vec::new(),
      dry_run: true,
      home: home.clone(),
      binary: bin(),
      public_only: false,
      replace: false,
    };
    let report = run(&opts);
    assert_eq!(report.configured, 0);
    assert_eq!(report.lines.len(), 1, "{:?}", report.lines);
    assert!(
      report.lines[0].contains("npx -y firecrawl-mcp"),
      "{:?}",
      report.lines
    );
    assert!(report.lines[0].contains("--replace"), "{:?}", report.lines);

    opts.replace = true;
    let report = run(&opts);
    assert!(
      report.lines[0].contains("would be replaced")
        && report.lines[0].contains("was: npx -y firecrawl-mcp"),
      "{:?}",
      report.lines
    );
    assert_eq!(
      fs::read_to_string(home.join(".cursor/mcp.json")).unwrap(),
      hosted
    );

    // Without --dry-run and without --replace the file is not touched.
    opts.dry_run = false;
    opts.replace = false;
    run(&opts);
    assert_eq!(
      fs::read_to_string(home.join(".cursor/mcp.json")).unwrap(),
      hosted
    );
    assert!(!home.join(".cursor/mcp.json.firecrawl-bak").exists());
    let _ = fs::remove_dir_all(&home);
  }

  #[test]
  fn descriptions_never_print_secrets() {
    // Hosted MCP URLs carry the API key in the path.
    let remote = json!({ "url": "https://mcp.firecrawl.dev/fc-secret123/v2/mcp" });
    assert_eq!(
      describe_json_entry(&remote),
      "https://mcp.firecrawl.dev/..."
    );
    let with_query = json!({ "serverUrl": "https://example.com/mcp?apiKey=fc-secret123" });
    assert_eq!(describe_json_entry(&with_query), "https://example.com/...");

    let args = json!({
      "command": "npx",
      "args": ["-y", "firecrawl-mcp", "--api-key", "abc123", "FIRECRAWL_API_KEY=fc-1", "fc-raw", "--token=t0k"],
      "env": { "FIRECRAWL_API_KEY": "fc-env" }
    });
    let shown = describe_json_entry(&args);
    assert_eq!(
      shown,
      "npx -y firecrawl-mcp --api-key *** *** *** --token=***"
    );
    for secret in ["abc123", "fc-1", "fc-raw", "t0k", "fc-env"] {
      assert!(!shown.contains(secret), "{shown}");
    }

    // Argument values are never printed, whatever they look like: headers,
    // cookies, `--flag=Name:value`, bearer tokens with odd whitespace, short
    // tokens and JWTs. Only flag names and the runner's package survive.
    let tricky = json!({
      "command": "npx",
      "args": [
        "mcp-remote",
        "--header",
        "Authorization: Bearer fc-hdr1",
        "--header=X-Api-Key:hdr2secret",
        "Cookie: session=cookie1",
        "Authorization:\tBearer  tab-token",
        "abc",
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
        "--port=3000",
        "--transport",
        "stdio",
      ]
    });
    let shown = describe_json_entry(&tricky);
    assert_eq!(
      shown,
      "npx *** --header *** --header=*** *** *** *** *** --port=*** --transport ***"
    );
    for secret in [
      "fc-hdr1",
      "hdr2secret",
      "cookie1",
      "tab-token",
      "abc",
      "eyJ",
    ] {
      assert!(!shown.contains(secret), "{shown}");
    }

    // Positional values other than the Firecrawl package are never shown.
    let direct = json!({ "command": "/opt/server", "args": ["shorttok", "--verbose"] });
    assert_eq!(describe_json_entry(&direct), "/opt/server *** --verbose");

    // Everything after a secret flag is masked, even a value starting with `-`.
    let dash = json!({ "command": "npx", "args": ["--api-key", "-s3cret", "firecrawl-mcp"] });
    assert_eq!(
      describe_json_entry(&dash),
      "npx --api-key *** firecrawl-mcp"
    );
    let flag_first = json!({ "command": "npx", "args": ["--api-key", "firecrawl-mcp"] });
    assert_eq!(describe_json_entry(&flag_first), "npx --api-key ***");

    // Runner options that take a value do not leak it, and the real package
    // is still shown, wherever it sits and whichever runner is used.
    let prefix = json!({
      "command": "npx",
      "args": ["--prefix", "/home/alice/private", "@mendable/firecrawl-mcp@3.2.1"]
    });
    assert_eq!(
      describe_json_entry(&prefix),
      "npx --prefix *** @mendable/firecrawl-mcp@3.2.1"
    );
    let pipx = json!({ "command": "pipx", "args": ["run", "firecrawl-mcp"] });
    assert_eq!(describe_json_entry(&pipx), "pipx *** firecrawl-mcp");
    assert!(!is_firecrawl_package("firecrawl-mcp-evil"));
    assert!(!is_firecrawl_package("firecrawl-mcpfc-key"));
    assert!(!is_firecrawl_package("firecrawl-mcp@fc-secret"));
    assert!(!is_firecrawl_package("firecrawl-mcp@"));
    assert!(is_firecrawl_package("firecrawl-mcp@latest"));
    assert!(is_firecrawl_package("firecrawl-mcp@^3.2"));

    // Unknown shapes are not dumped.
    let odd = json!({ "transport": "custom", "headers": { "Authorization": "Bearer x" } });
    assert_eq!(describe_json_entry(&odd), "an entry without a command");

    // Codex: a table without `command` is not printed either.
    let toml = "[mcp_servers.firecrawl]\nurl = \"https://mcp.firecrawl.dev/fc-secret/v2/mcp\"\nbearer_token = \"fc-secret\"\n";
    let (_, outcome) = merge_codex_toml(Some(toml), &bin(), false, false);
    assert_eq!(
      outcome,
      Outcome::Conflict("https://mcp.firecrawl.dev/...".to_string())
    );
  }

  #[test]
  fn parses_toml_strings_with_trailing_comments() {
    assert_eq!(
      parse_toml_string(" \"/a/firecrawl-local\" # moved here"),
      Some("/a/firecrawl-local".to_string())
    );
    assert_eq!(
      parse_toml_string(" 'C:\\bin\\firecrawl-local.exe' # win"),
      Some("C:\\bin\\firecrawl-local.exe".to_string())
    );
    assert_eq!(
      parse_toml_string(r#""C:\\bin\\x \"q\"""#),
      Some(r#"C:\bin\x "q""#.to_string())
    );
    assert_eq!(parse_toml_string(" npx"), None);
    assert_eq!(parse_toml_string(" \"\"\"multi"), None);

    // Our own entry with a comment is still updated without --replace.
    let old = "[mcp_servers.firecrawl]\ncommand = \"/old/firecrawl-local\" # installed by init\nargs = [\"mcp\"]\n";
    let (text, outcome) = merge_codex_toml(Some(old), &bin(), false, false);
    assert_eq!(
      outcome,
      Outcome::Updated("/old/firecrawl-local".to_string())
    );
    assert!(text.contains("/usr/local/bin/firecrawl-local"));
  }

  #[test]
  fn codex_replace_drops_the_old_servers_sub_tables() {
    let hosted = "model = \"gpt\"\n\n[mcp_servers.firecrawl]\ncommand = \"npx\"\nargs = [\"-y\", \"firecrawl-mcp\"]\n\n[mcp_servers.firecrawl.env]\nFIRECRAWL_API_KEY = \"fc-secret\"\n\n[mcp_servers.other]\ncommand = \"x\"\n\n[mcp_servers.other.env]\nKEEP = \"1\"\n";
    let (text, outcome) = merge_codex_toml(Some(hosted), &bin(), false, true);
    assert_eq!(outcome, Outcome::Replaced("npx".to_string()));
    assert!(!text.contains("fc-secret"), "{text}");
    assert!(!text.contains("[mcp_servers.firecrawl.env]"), "{text}");
    assert!(text.starts_with("model = \"gpt\"\n"), "{text}");
    assert!(
      text.contains("[mcp_servers.other]\ncommand = \"x\""),
      "{text}"
    );
    assert!(
      text.contains("[mcp_servers.other.env]\nKEEP = \"1\""),
      "{text}"
    );

    // Updating our own entry keeps the user's sub-tables.
    let ours = "[mcp_servers.firecrawl]\ncommand = \"/old/firecrawl-local\"\nargs = [\"mcp\"]\n\n[mcp_servers.firecrawl.env]\nRUST_LOG = \"debug\"\n";
    let (text, outcome) = merge_codex_toml(Some(ours), &bin(), false, false);
    assert!(matches!(outcome, Outcome::Updated(_)), "{outcome:?}");
    assert!(
      text.contains("[mcp_servers.firecrawl.env]\nRUST_LOG = \"debug\""),
      "{text}"
    );
  }

  #[test]
  fn claude_desktop_uses_the_platform_app_data_folder() {
    let desktop = targets()
      .into_iter()
      .find(|t| t.name == "claude-desktop")
      .unwrap();
    let expected = if cfg!(target_os = "macos") {
      "Library/Application Support/Claude"
    } else if cfg!(target_os = "windows") {
      "AppData/Roaming/Claude"
    } else {
      ".config/Claude"
    };
    assert_eq!(desktop.marker, expected);
    assert_eq!(
      desktop.config,
      format!("{expected}/claude_desktop_config.json")
    );
  }
}
