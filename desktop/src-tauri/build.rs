use std::{env, path::PathBuf, process::Command};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
        let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
            "arm64"
        } else {
            "x86_64"
        };
        println!("cargo:rerun-if-changed=src/Notifications.swift");
        let status = Command::new("xcrun")
            .args([
                "swiftc",
                "-swift-version",
                "5",
                "-O",
                "-parse-as-library",
                "-emit-library",
                "-static",
                "-module-name",
                "MeteorNotifications",
                "-target",
                &format!("{arch}-apple-macosx13.0"),
                "src/Notifications.swift",
                "-o",
            ])
            .arg(out.join("libMeteorNotifications.a"))
            .status()
            .expect("Swift compiler");
        assert!(status.success(), "desktop notifications failed to build");
        let swift = Command::new("xcrun")
            .args(["--find", "swiftc"])
            .output()
            .unwrap();
        let path = PathBuf::from(String::from_utf8(swift.stdout).unwrap().trim());
        println!("cargo:rustc-link-search=native={}", out.display());
        println!(
            "cargo:rustc-link-search=native={}/lib/swift/macosx",
            path.parent().unwrap().parent().unwrap().display()
        );
        println!("cargo:rustc-link-search=native=/usr/lib/swift");
        println!("cargo:rustc-link-lib=static=MeteorNotifications");
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        for framework in ["Foundation", "UserNotifications", "AppKit"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build();
}
