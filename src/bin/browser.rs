// Launched only by a browser's native messaging service.
#[cfg(windows)]
#[tokio::main(flavor = "current_thread")]
async fn main() {
    let result = redloop::desktop::relay().await;
    // An outstanding OS stdin read cannot be cancelled by dropping the runtime.
    std::process::exit(if result.is_ok() { 0 } else { 1 })
}

#[cfg(not(windows))]
fn main() {}
