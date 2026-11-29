// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// The system allocator, recording a request it cannot satisfy before Rust
// ends the process over it (see `services::allocation_failure`).
#[global_allocator]
static ALLOCATOR: levocat_flock_lib::ReportingAllocator = levocat_flock_lib::ReportingAllocator;

fn main() {
    if let Some(code) = levocat_flock_lib::run_helper_if_requested() {
        std::process::exit(code);
    }
    levocat_flock_lib::run()
}
