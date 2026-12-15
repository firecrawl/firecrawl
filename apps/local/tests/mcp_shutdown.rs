#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::time::timeout;

struct TestDir(PathBuf);

impl Drop for TestDir {
  fn drop(&mut self) {
    let _ = fs::remove_dir_all(&self.0);
  }
}

async fn signal(flag: &str, pid: &str) -> bool {
  Command::new("kill")
    .args([flag, pid])
    .stderr(Stdio::null())
    .status()
    .await
    .unwrap()
    .success()
}

#[tokio::test]
async fn sigterm_stops_the_mcp_child() {
  let dir = TestDir(std::env::temp_dir().join(format!("fc-local-mcp-{}", uuid::Uuid::new_v4())));
  fs::create_dir(&dir.0).unwrap();
  let npx = dir.0.join("npx");
  fs::write(&npx, "#!/bin/sh\necho $$\nexec /bin/sleep 30\n").unwrap();
  fs::set_permissions(&npx, fs::Permissions::from_mode(0o700)).unwrap();

  let mut mcp = Command::new(env!("CARGO_BIN_EXE_firecrawl-local"))
    .args(["mcp", "--browser", "never"])
    .env("PATH", &dir.0)
    .env("HOME", &dir.0)
    .env("FIRECRAWL_CLOUD", "off")
    .env_remove("FIRECRAWL_API_KEY")
    .env_remove("FIRECRAWL_CLI_CREDENTIALS")
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .kill_on_drop(true)
    .spawn()
    .unwrap();
  let mut stdout = BufReader::new(mcp.stdout.take().unwrap());
  let mut child_pid = String::new();
  let bytes = timeout(Duration::from_secs(5), stdout.read_line(&mut child_pid))
    .await
    .expect("the MCP child did not start")
    .unwrap();
  assert!(bytes > 0, "the MCP child did not report its PID");
  let child_pid = child_pid.trim();

  let sent = signal("-TERM", &mcp.id().unwrap().to_string()).await;
  let status = timeout(Duration::from_secs(5), mcp.wait()).await;
  let child_alive = signal("-0", child_pid).await;
  if child_alive {
    signal("-KILL", child_pid).await;
  }

  assert!(sent, "could not send SIGTERM to Firecrawl Local");
  let status = status.expect("Firecrawl Local did not stop").unwrap();
  assert!(status.success(), "Firecrawl Local exited with {status}");
  assert!(!child_alive, "the MCP child was still running");
}
