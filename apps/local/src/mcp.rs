//! What `firecrawl-local mcp` hands to the `firecrawl-mcp` child process.
//!
//! The child is a package npx downloads and runs, so it gets a known version
//! and only the environment npx and Node need, not the whole shell. That also
//! keeps settings meant for other tools from changing how the server runs:
//! `CLOUD_SERVICE`, `HTTP_STREAMABLE_SERVER` or `SSE_LOCAL` would move it off
//! stdio, and `FIRECRAWL_OAUTH_TOKEN` would take precedence over the key this
//! process passes on.

use std::ffi::{OsStr, OsString};

/// The `firecrawl-mcp` release `mcp` runs unless `FIRECRAWL_MCP_PACKAGE` says
/// otherwise. Bump it after checking a new release against Firecrawl Local.
pub const DEFAULT_PACKAGE: &str = "firecrawl-mcp@3.42.0";

/// Variables passed through by exact name, compared without case so the
/// lowercase proxy spellings and Windows' case-insensitive names match.
const PASSED: &[&str] = &[
  // Finding programs, home, user and locale.
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LANGUAGE",
  "TERM",
  "TZ",
  // Temporary and per-user folders npm uses for its cache.
  "TMPDIR",
  "TMP",
  "TEMP",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  // Reaching the npm registry and Firecrawl Cloud from behind a proxy.
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "N_PREFIX",
  // Windows needs these to start processes and find the user's folders.
  "SYSTEMROOT",
  "WINDIR",
  "SYSTEMDRIVE",
  "COMSPEC",
  "PATHEXT",
  "USERPROFILE",
  "USERNAME",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  // The MCP server's own opt-outs from sending result feedback.
  "FIRECRAWL_NO_SEARCH_FEEDBACK",
  "FIRECRAWL_DISABLE_SEARCH_FEEDBACK",
  "FIRECRAWL_NO_ENDPOINT_FEEDBACK",
  "FIRECRAWL_DISABLE_ENDPOINT_FEEDBACK",
];

/// Variables passed through by prefix: npm configuration, locale categories,
/// and the Node version managers whose shims put `npx` on the path.
const PASSED_PREFIXES: &[&str] = &[
  "NPM_CONFIG_",
  "LC_",
  "NVM_",
  "VOLTA_",
  "FNM_",
  "ASDF_",
  "MISE_",
  "NODENV_",
];

/// npm settings left out although their prefix is passed: npm hands
/// `node-options` to the package it runs as `NODE_OPTIONS`, which can load
/// arbitrary code into it.
const BLOCKED: &[&str] = &["NPM_CONFIG_NODE_OPTIONS", "NPM_CONFIG_NODE-OPTIONS"];

/// Whether a variable of this name reaches the MCP server.
pub fn is_passed(name: &OsStr) -> bool {
  let Some(name) = name.to_str() else {
    return false;
  };
  let name = name.to_ascii_uppercase();
  if BLOCKED.contains(&name.as_str()) {
    return false;
  }
  PASSED.contains(&name.as_str()) || PASSED_PREFIXES.iter().any(|p| name.starts_with(p))
}

/// The part of `vars` the MCP server inherits. `FIRECRAWL_API_URL` and
/// `FIRECRAWL_API_KEY` are not among them: the caller sets those itself.
pub fn child_env(
  vars: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
  vars
    .into_iter()
    .filter(|(name, _)| is_passed(name))
    .collect()
}

#[cfg(test)]
mod tests {
  use super::*;

  fn names(vars: &[(&str, &str)]) -> Vec<String> {
    child_env(
      vars
        .iter()
        .map(|(k, v)| (OsString::from(k), OsString::from(v))),
    )
    .into_iter()
    .map(|(k, _)| k.into_string().unwrap())
    .collect()
  }

  #[test]
  fn default_package_is_pinned_to_a_version() {
    let (name, version) = DEFAULT_PACKAGE.rsplit_once('@').unwrap();
    assert_eq!(name, "firecrawl-mcp");
    assert!(version.split('.').count() == 3);
    assert!(version.split('.').all(|part| part.parse::<u32>().is_ok()));
  }

  #[test]
  fn keeps_what_npx_and_node_need() {
    let kept = names(&[
      ("PATH", "/usr/bin"),
      ("HOME", "/home/me"),
      ("https_proxy", "http://proxy:8080"),
      ("NODE_EXTRA_CA_CERTS", "/etc/ca.pem"),
      ("npm_config_registry", "https://registry.example"),
      ("NVM_DIR", "/home/me/.nvm"),
      ("VOLTA_HOME", "/home/me/.volta"),
      ("LC_ALL", "C.UTF-8"),
      ("Path", "C:\\Windows"),
      ("SystemRoot", "C:\\Windows"),
      ("APPDATA", "C:\\Users\\me\\AppData\\Roaming"),
      ("FIRECRAWL_NO_SEARCH_FEEDBACK", "1"),
    ]);
    assert_eq!(kept.len(), 12, "{kept:?}");
  }

  #[test]
  fn drops_secrets_and_settings_meant_for_other_tools() {
    let kept = names(&[
      ("AWS_SECRET_ACCESS_KEY", "secret"),
      ("GITHUB_TOKEN", "ghp_x"),
      ("OPENAI_API_KEY", "sk-x"),
      ("DATABASE_URL", "postgres://x"),
      ("NODE_OPTIONS", "--require ./hook.js"),
      ("npm_config_node_options", "--require ./hook.js"),
      ("NPM_CONFIG_NODE-OPTIONS", "--require ./hook.js"),
      // Would move the server off stdio.
      ("CLOUD_SERVICE", "true"),
      ("HTTP_STREAMABLE_SERVER", "true"),
      ("SSE_LOCAL", "true"),
      ("PORT", "3000"),
      ("HOST", "0.0.0.0"),
      // Would override the URL and key this process passes on.
      ("FIRECRAWL_API_URL", "https://api.firecrawl.dev"),
      ("FIRECRAWL_API_KEY", "fc-x"),
      ("FIRECRAWL_OAUTH_TOKEN", "token"),
    ]);
    assert!(kept.is_empty(), "{kept:?}");
  }

  #[test]
  fn a_prefix_must_match_from_the_start() {
    assert!(!is_passed(OsStr::new("MY_NVM_DIR")));
    assert!(!is_passed(OsStr::new("PATH_EXTRA")));
  }
}
