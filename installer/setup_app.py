"""Email Outreach Ultimator - Setup / Uninstall (per-user, no admin rights needed).

  EmailOutreachUltimator-Setup.exe              GUI installer
  EmailOutreachUltimator-Setup.exe /S [/D=dir]  silent install
  uninstall.exe --uninstall [/S]                uninstall (registered in Apps & features)
"""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import winreg
import zipfile
from pathlib import Path

APP_NAME = "Email Outreach Ultimator"
APP_AUTHOR = "Afzal"
APP_VERSION = "1.1.0"
APP_ID = "EmailOutreachUltimator"
EXE_NAME = "EmailOutreachUltimator.exe"
UNINST_KEY = rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_ID}"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
DEFAULT_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "Programs" / APP_NAME
DATA_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / APP_NAME
RED, BLACK, INK, WHITE, MUTED = "#e10e20", "#0b0b0d", "#16161a", "#ffffff", "#9b9ba5"
CREATE_NO_WINDOW = 0x08000000


def res(name):
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base / name


def special_folder(name):
    ps = f"[Environment]::GetFolderPath('{name}')"
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, creationflags=CREATE_NO_WINDOW)
    return Path(out.stdout.strip())


def start_menu_dir():
    return Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs"


def make_shortcut(lnk: Path, target: Path, icon: Path, args="", desc=APP_NAME):
    lnk.parent.mkdir(parents=True, exist_ok=True)
    ps = ("$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:EOU_LNK);"
          "$s.TargetPath=$env:EOU_TGT;$s.Arguments=$env:EOU_ARGS;$s.WorkingDirectory=$env:EOU_WD;"
          "$s.IconLocation=$env:EOU_ICON+',0';$s.Description=$env:EOU_DESC;$s.Save()")
    env = dict(os.environ, EOU_LNK=str(lnk), EOU_TGT=str(target), EOU_ARGS=args, EOU_WD=str(target.parent),
               EOU_ICON=str(icon), EOU_DESC=desc)
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], env=env, check=True, creationflags=CREATE_NO_WINDOW,
                   capture_output=True)


def running_app_pid():
    try:
        info = json.loads((DATA_DIR / "instance.json").read_text())
        pid = int(info["pid"])
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], capture_output=True, text=True,
                             creationflags=CREATE_NO_WINDOW)
        if EXE_NAME.lower() in out.stdout.lower():
            return pid
    except Exception:
        pass
    return None


def stop_app():
    subprocess.run(["taskkill", "/IM", EXE_NAME, "/F"], capture_output=True, creationflags=CREATE_NO_WINDOW)
    time.sleep(1.0)


def dir_size_kb(p: Path):
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) // 1024


def is_our_folder(p: Path) -> bool:
    return (p / EXE_NAME).exists() or (p / "uninstall.exe").exists() and (p / "app.ico").exists()


def resolve_target(target: Path) -> Path:
    """Never wipe a folder that isn't ours: an existing non-empty folder that doesn't hold this app gets a subfolder."""
    target = Path(target)
    if not target.exists() or is_our_folder(target) or not any(target.iterdir()):
        return target
    sub = target / APP_NAME
    if not sub.exists() or is_our_folder(sub) or not any(sub.iterdir()):
        return sub
    raise RuntimeError(f"The folder {target} already contains other files. Please choose an empty folder.")


def install(target: Path, desktop=True, startmenu=True, autostart=False, progress=lambda pct, msg: None):
    target = resolve_target(target)
    progress(3, "Checking for a running copy…")
    if running_app_pid():
        stop_app()
    payload = res("payload.zip")
    if not payload.exists():
        raise RuntimeError("Installer payload is missing.")
    progress(8, "Removing previous version…")
    if target.exists() and is_our_folder(target):  # only ever clears a previous install of this app
        for child in target.iterdir():
            try:
                shutil.rmtree(child) if child.is_dir() else child.unlink()
            except OSError:
                pass
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(payload) as z:
        names = z.namelist()
        for i, n in enumerate(names):
            z.extract(n, target)
            if i % 25 == 0:
                progress(10 + int(70 * i / max(1, len(names))), f"Copying files… ({i}/{len(names)})")
    exe = target / EXE_NAME
    icon = target / "app.ico"
    shutil.copy2(res("app.ico"), icon)
    progress(82, "Creating uninstaller…")
    shutil.copy2(sys.executable, target / "uninstall.exe")
    progress(86, "Creating shortcuts…")
    if startmenu:
        make_shortcut(start_menu_dir() / f"{APP_NAME}.lnk", exe, icon)
    if desktop:
        make_shortcut(special_folder("Desktop") / f"{APP_NAME}.lnk", exe, icon)
    progress(92, "Registering with Windows…")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, UNINST_KEY) as k:
        vals = {
            "DisplayName": APP_NAME, "DisplayVersion": APP_VERSION, "Publisher": APP_AUTHOR,
            "DisplayIcon": str(icon), "InstallLocation": str(target),
            "UninstallString": f'"{target / "uninstall.exe"}" --uninstall',
            "QuietUninstallString": f'"{target / "uninstall.exe"}" --uninstall /S',
            "InstallDate": time.strftime("%Y%m%d"), "Comments": "Multi-mailbox cold email outreach platform",
        }
        for name, v in vals.items():
            winreg.SetValueEx(k, name, 0, winreg.REG_SZ, v)
        winreg.SetValueEx(k, "EstimatedSize", 0, winreg.REG_DWORD, dir_size_kb(target))
        winreg.SetValueEx(k, "NoModify", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(k, "NoRepair", 0, winreg.REG_DWORD, 1)
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
        if autostart:
            winreg.SetValueEx(k, APP_ID, 0, winreg.REG_SZ, f'"{exe}" --minimized')
        else:
            try:
                winreg.DeleteValue(k, APP_ID)
            except OSError:
                pass
    progress(100, "Installation complete.")
    return exe


def uninstall(remove_data=False):
    """Removes shortcuts + registration now; returns a function that schedules deleting the files.
    Call it as the very last thing: uninstall.exe lives in the install folder and stays locked until we exit."""
    stop_app()
    target = Path(sys.executable).resolve().parent
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, UNINST_KEY) as k:
            target = Path(winreg.QueryValueEx(k, "InstallLocation")[0])
    except OSError:
        pass
    for lnk in (start_menu_dir() / f"{APP_NAME}.lnk", special_folder("Desktop") / f"{APP_NAME}.lnk"):
        try:
            lnk.unlink()
        except OSError:
            pass
    for key, val in ((UNINST_KEY, None), (RUN_KEY, APP_ID)):
        try:
            if val:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key, 0, winreg.KEY_SET_VALUE) as k:
                    winreg.DeleteValue(k, val)
            else:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key)
        except OSError:
            pass
    dirs = ([str(target)] if is_our_folder(target) else []) + ([str(DATA_DIR)] if remove_data and DATA_DIR.exists() else [])

    def schedule_delete():
        if not dirs:
            return
        # Retry for ~60 s: the folder can't be removed until this uninstaller process has exited.
        rm = " & ".join(f'(if exist "{d}" rmdir /s /q "{d}")' for d in dirs)
        cmd = f"for /l %i in (1,1,30) do (ping 127.0.0.1 -n 3 > nul & {rm})"
        # Pass a raw command line: list-form Popen would escape the quotes as \" which cmd.exe doesn't understand.
        subprocess.Popen(f'cmd.exe /d /s /c "{cmd}"', creationflags=CREATE_NO_WINDOW, cwd=os.environ.get("TEMP", "C:\\"))
    return schedule_delete


# ------------------------------------------------------------------ GUI
def gui_install():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    root = tk.Tk()
    root.title(f"{APP_NAME} Setup")
    root.geometry("620x470")
    root.resizable(False, False)
    root.configure(bg=WHITE)
    try:
        root.iconbitmap(str(res("app.ico")))
    except Exception:
        pass
    style = ttk.Style(root)
    style.theme_use("clam")
    style.configure("Red.Horizontal.TProgressbar", troughcolor="#eeeeee", background=RED, bordercolor="#eeeeee",
                    lightcolor=RED, darkcolor=RED)

    header = tk.Frame(root, bg=BLACK, height=110)
    header.pack(fill="x")
    try:
        logo = tk.PhotoImage(file=str(res("logo.png"))).subsample(6, 6)
        tk.Label(header, image=logo, bg=BLACK).place(x=22, y=18)
        root._logo = logo
    except Exception:
        pass
    tk.Label(header, text="Email Outreach", fg=WHITE, bg=BLACK, font=("Segoe UI Semibold", 18)).place(x=120, y=22)
    tk.Label(header, text="Ultimator", fg=RED, bg=BLACK, font=("Segoe UI Black", 18)).place(x=300, y=22)
    tk.Label(header, text=f"by {APP_AUTHOR}  ·  version {APP_VERSION}", fg=MUTED, bg=BLACK, font=("Segoe UI", 10)).place(x=122, y=62)
    tk.Frame(root, bg=RED, height=4).pack(fill="x")

    body = tk.Frame(root, bg=WHITE, padx=28, pady=18)
    body.pack(fill="both", expand=True)
    page1 = tk.Frame(body, bg=WHITE)
    page2 = tk.Frame(body, bg=WHITE)
    page1.pack(fill="both", expand=True)

    tk.Label(page1, text="Welcome! This will install Email Outreach Ultimator on your computer.", bg=WHITE,
             font=("Segoe UI Semibold", 11), anchor="w").pack(fill="x")
    tk.Label(page1, text="No administrator rights are needed. Your campaigns and data stay on this PC.", bg=WHITE,
             fg="#555", font=("Segoe UI", 9), anchor="w").pack(fill="x", pady=(2, 14))
    tk.Label(page1, text="Install location", bg=WHITE, font=("Segoe UI Semibold", 9), anchor="w").pack(fill="x")
    row = tk.Frame(page1, bg=WHITE)
    row.pack(fill="x", pady=(4, 12))
    dir_var = tk.StringVar(value=str(DEFAULT_DIR))
    tk.Entry(row, textvariable=dir_var, font=("Segoe UI", 9), relief="solid", bd=1).pack(side="left", fill="x", expand=True, ipady=4)

    def browse():
        d = filedialog.askdirectory(initialdir=str(DEFAULT_DIR.parent))
        if d:
            dir_var.set(str(Path(d) / APP_NAME))
    tk.Button(row, text="Browse…", command=browse, relief="flat", bg="#eeeeee", padx=10).pack(side="left", padx=(8, 0))

    v_desk, v_start, v_auto, v_launch = tk.BooleanVar(value=True), tk.BooleanVar(value=True), tk.BooleanVar(value=False), tk.BooleanVar(value=True)
    for text, var in (("Create a desktop shortcut", v_desk), ("Add to the Start menu", v_start),
                      ("Start automatically when I sign in to Windows (keeps campaigns sending)", v_auto),
                      ("Launch Email Outreach Ultimator when setup finishes", v_launch)):
        tk.Checkbutton(page1, text=text, variable=var, bg=WHITE, activebackground=WHITE, font=("Segoe UI", 9),
                       anchor="w", selectcolor=WHITE).pack(fill="x")

    status = tk.StringVar(value="Ready to install.")
    tk.Label(page2, textvariable=status, bg=WHITE, font=("Segoe UI Semibold", 10), anchor="w").pack(fill="x", pady=(30, 8))
    bar = ttk.Progressbar(page2, style="Red.Horizontal.TProgressbar", length=560, mode="determinate", maximum=100)
    bar.pack(fill="x")
    done_lbl = tk.Label(page2, text="", bg=WHITE, fg="#555", font=("Segoe UI", 9), justify="left", anchor="w")
    done_lbl.pack(fill="x", pady=(16, 0))

    foot = tk.Frame(root, bg="#f4f4f6", height=58)
    foot.pack(fill="x", side="bottom")
    btn = tk.Button(foot, text="Install", bg=RED, fg=WHITE, activebackground="#c40c1c", activeforeground=WHITE,
                    relief="flat", font=("Segoe UI Semibold", 10), padx=26, pady=6)
    btn.pack(side="right", padx=18, pady=12)
    cancel = tk.Button(foot, text="Cancel", command=root.destroy, relief="flat", bg="#e4e4e7", font=("Segoe UI", 10), padx=16, pady=6)
    cancel.pack(side="right", pady=12)
    state = {"exe": None}

    def progress(pct, msg):
        root.after(0, lambda: (bar.configure(value=pct), status.set(msg)))

    def finished(err=None):
        if err:
            status.set("Installation failed.")
            messagebox.showerror(f"{APP_NAME} Setup", f"Installation failed:\n\n{err}")
            btn.configure(text="Close", state="normal", command=root.destroy)
            return
        where = Path(state["exe"]).parent if state["exe"] else dir_var.get()
        done_lbl.configure(text=f"Installed to:\n{where}\n\nYou can uninstall it any time from Windows Settings > Apps.")
        btn.configure(text="Finish", state="normal", command=finish_click)
        cancel.pack_forget()

    def finish_click():
        if v_launch.get() and state["exe"]:
            subprocess.Popen([str(state["exe"])], cwd=str(Path(state["exe"]).parent))
        root.destroy()

    def work():
        try:
            state["exe"] = install(Path(dir_var.get()), v_desk.get(), v_start.get(), v_auto.get(), progress)
            root.after(0, finished)
        except Exception as e:
            root.after(0, lambda: finished(e))

    def start():
        if running_app_pid() and not messagebox.askyesno(f"{APP_NAME} Setup",
                                                         f"{APP_NAME} is running. Close it and continue?"):
            return
        page1.pack_forget()
        page2.pack(fill="both", expand=True)
        btn.configure(state="disabled")
        cancel.configure(state="disabled")
        threading.Thread(target=work, daemon=True).start()

    btn.configure(command=start)
    root.mainloop()


def gui_uninstall():
    import tkinter as tk
    from tkinter import messagebox
    root = tk.Tk()
    root.withdraw()
    if not messagebox.askyesno(f"Uninstall {APP_NAME}", f"Remove {APP_NAME} from this computer?"):
        return
    remove_data = messagebox.askyesno(f"Uninstall {APP_NAME}",
                                      "Also delete your campaigns, leads and settings?\n\n"
                                      f"Choose No to keep them in:\n{DATA_DIR}")
    finish = uninstall(remove_data)
    messagebox.showinfo(f"Uninstall {APP_NAME}", f"{APP_NAME} has been removed.")
    root.destroy()
    finish()


def main():
    args = [a.lower() for a in sys.argv[1:]]
    silent = "/s" in args or "--silent" in args
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID + ".Setup")
    except Exception:
        pass
    if "--uninstall" in args:
        if silent:
            uninstall("--remove-data" in args)()
        else:
            gui_uninstall()
        return
    if silent:
        target = DEFAULT_DIR
        for a in sys.argv[1:]:
            if a.upper().startswith("/D="):
                target = Path(a[3:])
        install(target, desktop="--no-desktop" not in args, startmenu=True, autostart="--autostart" in args)
        return
    gui_install()


if __name__ == "__main__":
    main()
