"""Builds dist/EmailOutreachUltimator (the app) and installer_out/EmailOutreachUltimator-Setup-<ver>.exe.

usage: .venv\\Scripts\\python.exe build.py
"""
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from app.paths import APP_VERSION  # noqa: E402

PY = sys.executable
BUILD = ROOT / "build"
DIST = ROOT / "dist"
OUT = ROOT / "installer_out"
ASSETS = ROOT / "app" / "web" / "assets"


def run(*args):
    print(">", " ".join(str(a) for a in args))
    subprocess.run([str(a) for a in args], check=True, cwd=ROOT)


def main():
    run(PY, "build_tools/make_icon.py", ASSETS)
    run(PY, "build_tools/version_info.py", BUILD)
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.rmtree(BUILD / "work", ignore_errors=True)

    # 1) the app (one-folder, windowed)
    run(PY, "-m", "PyInstaller", "--noconfirm", "--clean", "--windowed", "--name", "EmailOutreachUltimator",
        "--icon", ASSETS / "icon.ico", "--version-file", BUILD / "version_app.txt",
        "--add-data", f"{ROOT / 'app' / 'web'};app/web",
        "--collect-data", "tzdata", "--collect-submodules", "dns", "--collect-submodules", "webview",
        "--hidden-import", "clr", "--collect-submodules", "anthropic", "--hidden-import", "pystray._win32",
        "--distpath", DIST, "--workpath", BUILD / "work", "--specpath", BUILD, ROOT / "launcher.py")
    app_dir = DIST / "EmailOutreachUltimator"
    assert (app_dir / "EmailOutreachUltimator.exe").exists(), "app build failed"

    # 2) payload zip
    payload = BUILD / "payload.zip"
    with zipfile.ZipFile(payload, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in app_dir.rglob("*"):
            if f.is_file():
                z.write(f, f.relative_to(app_dir))
    shutil.copy2(ASSETS / "icon.ico", BUILD / "app.ico")
    shutil.copy2(ASSETS / "icon.png", BUILD / "logo.png")

    # 3) the installer (one-file, windowed)
    OUT.mkdir(exist_ok=True)
    name = f"EmailOutreachUltimator-Setup-{APP_VERSION}"
    run(PY, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile", "--windowed", "--name", name,
        "--icon", ASSETS / "icon.ico", "--version-file", BUILD / "version_setup.txt",
        "--add-data", f"{payload};.", "--add-data", f"{BUILD / 'app.ico'};.", "--add-data", f"{BUILD / 'logo.png'};.",
        "--distpath", OUT, "--workpath", BUILD / "work-setup", "--specpath", BUILD, ROOT / "installer" / "setup_app.py")
    setup = OUT / f"{name}.exe"
    print(f"\nInstaller: {setup}  ({setup.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
