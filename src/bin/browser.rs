// Native messaging uses stdout for length-prefixed frames only.
#[cfg(windows)]
#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if let [option] = args.as_slice()
        && matches!(option.as_str(), "--register" | "--unregister")
    {
        if let Err(error) = redloop::desktop::configure_browser(option == "--register") {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    let result = redloop::desktop::relay().await;
    // An outstanding OS stdin read cannot be cancelled by dropping the runtime.
    std::process::exit(if result.is_ok() { 0 } else { 1 })
}

#[cfg(not(windows))]
fn main() {}
