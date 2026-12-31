fn main() {
    println!("cargo:rerun-if-changed=desktop/dist/redloop.ico");
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_none()
        || std::env::var("TARGET").as_deref() != Ok("x86_64-pc-windows-gnu")
    {
        return;
    }
    let dir = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let icon = std::path::Path::new("desktop/dist/redloop.ico")
        .canonicalize()
        .expect("Run npm --prefix desktop run build first");
    let source = dir.join("app.rc");
    let object = dir.join("icon.o");
    std::fs::write(
        &source,
        format!(
            "1 ICON \"{}\"\n",
            icon.display()
                .to_string()
                .trim_start_matches(r"\\?\")
                .replace('\\', "/")
        ),
    )
    .unwrap();
    let status = std::process::Command::new("windres")
        .arg(&source)
        .arg("-O")
        .arg("coff")
        .arg("-o")
        .arg(&object)
        .status()
        .expect("windres is required for the desktop icon");
    assert!(status.success());
    println!(
        "cargo:rustc-link-arg-bin=redloop-desktop={}",
        object.display()
    );
}
