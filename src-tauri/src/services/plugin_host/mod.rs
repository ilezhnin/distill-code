//! The plugin host. No name, number or shape in here is a frozen contract
//! yet.
//!
//! A backend is a separate process that speaks JSON-RPC 2.0 over its stdio,
//! one message per line. What it may do is decided in this order:
//!
//! 1. [`manifest`] reads the package's `plugin.json` and refuses what this
//!    build cannot run. [`descriptors`] does so for what a contribution says
//!    about itself.
//! 2. [`permissions`] holds what the plugin may do at this moment and gives
//!    each started process its [`permissions::Pipe`], the only proof of who is
//!    calling.
//! 3. [`rpc`] cuts the pipe's bytes into bounded lines and reads each as one
//!    message.
//! 4. [`broker`] joins them for one pipe: a request reaches the app only after
//!    every check, and its effect or answer only while those checks still hold.
//!
//! 5. [`package`] unpacks a `.flockplugin` file and holds an installed package
//!    to its approved hashes; [`registry`] and [`data`] keep what is installed,
//!    approved and switched on, and the plugin's own state across upgrades.
//! 6. [`supervisor`] starts the backend in a job it cannot leave, with a short
//!    environment of its own, and ends it.
//!
//! 7. [`manager`] owns every installed plugin for the app: it starts, serves,
//!    restarts and ends the backends and carries out what they call.
//!    [`chat_feed`] hands a chat's text to the plugins that subscribed to it,
//!    without the annotation [`markers`] reads at the start of a reply.
//!    [`context`] holds which plugin keeps a chat's history and the context
//!    it supplies for the chat's turns. [`drafts`] holds which capture may
//!    write into a chat's message box.
//!
//! Everything is refused unless a rule allows it. A method that no table row
//! names, or that the owner of the broker did not declare ready, stays closed
//! whatever the plugin was granted.

mod broker;
pub mod chat_feed;
pub mod context;
mod data;
pub(crate) use manager::decoration;
mod decoration_pack;
mod descriptors;
pub mod drafts;
pub mod manager;
mod manifest;
mod markers;
mod package;
mod permissions;
mod registry;
mod rpc;
pub(crate) mod sidebar_chats;
pub(crate) mod sidebar_visibility;
mod supervisor;
mod types;
