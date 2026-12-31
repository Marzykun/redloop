#![cfg_attr(windows, windows_subsystem = "windows")]
#[cfg(windows)]
fn main() {
    redloop::desktop::run();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Redloop Desktop requires Windows and WebView2.");
}
