// 把 assets/app.ico 编成 exe 资源，任务管理器 / 资源管理器显示的图标来自这里
fn main() {
    println!("cargo:rerun-if-changed=assets/app.ico");
    println!("cargo:rerun-if-changed=app.rc");
    let out = std::env::var("OUT_DIR").unwrap_or_default();
    let res = format!("{out}\\app.res");
    let mut rc: Option<std::path::PathBuf> = None;
    let pf = std::env::var("ProgramFiles(x86)")
        .unwrap_or_else(|_| "C:\\Program Files (x86)".to_string());
    let kits = std::path::Path::new(&pf)
        .join("Windows Kits")
        .join("10")
        .join("bin");
    if let Ok(rd) = std::fs::read_dir(&kits) {
        let mut vers: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        vers.sort();
        vers.reverse();
        'outer: for v in vers {
            for arch in ["x64", "x86", "arm64"] {
                let c = v.join(arch).join("rc.exe");
                if c.is_file() {
                    rc = Some(c);
                    break 'outer;
                }
            }
        }
    }
    if let Some(rc) = rc {
        let status = std::process::Command::new(&rc)
            .args(["/nologo", "/fo", &res, "app.rc"])
            .status();
        if let Ok(s) = status {
            if s.success() {
                println!("cargo:rustc-link-arg={res}");
            } else {
                println!("cargo:warning=rc.exe 编译 app.rc 失败，exe 将不带图标");
            }
        }
    } else {
        println!("cargo:warning=未找到 Windows SDK 的 rc.exe，跳过 exe 图标嵌入");
    }
}
