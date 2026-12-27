//! The agent host replaces the `goose serve` sidecar: it exposes one local ACP
//! WebSocket to the renderer, spawns the external agent bridges
//! (claude-agent-acp, codex-acp, ...) on demand, and keeps sessions, history,
//! defaults, MCP configuration, and skill/agent/project files itself.

mod app_sign_in;
pub(crate) use self::app_sign_in::{app_sign_in_wait, Asker as SignInAsker};
pub(crate) mod antigravity;
mod background;
pub mod bridge;
mod context_meter;
pub mod execution;
#[cfg(feature = "app-test-driver")]
pub(crate) mod execution_fixture;
pub mod executor_receipts;
mod ext;
pub mod harness;
mod harness_agents;
pub(crate) mod harness_env;
pub(crate) mod kimi;
mod kimi_relay;
mod kimi_steering;
mod legacy_import;
#[cfg(windows)]
mod managed_scratch;
pub mod protocol;
pub(crate) mod replay;
pub(crate) mod repository_execution;
pub mod router;
mod sandbox_sign_in;
mod session_title;
pub mod sources;
pub mod store;
pub(crate) mod text_execution;
mod transcript_import;
mod zai;

pub use router::AgentHost;
