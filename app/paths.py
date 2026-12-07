import os
import sys
from pathlib import Path

APP_NAME = "Email Outreach Ultimator"
APP_AUTHOR = "Afzal"
APP_VERSION = "1.1.0"
APP_ID = "EmailOutreachUltimator"


def resource_dir() -> Path:
    """Folder that holds the bundled web UI (works from source and from a PyInstaller build)."""
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return Path(base) / "app"
    return Path(__file__).resolve().parent


def web_dir() -> Path:
    return resource_dir() / "web"


def data_dir() -> Path:
    override = os.environ.get("EOU_DATA_DIR")
    if override:
        p = Path(override)
    else:
        root = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        p = Path(root) / APP_NAME
    p.mkdir(parents=True, exist_ok=True)
    return p


def downloads_dir() -> Path:
    p = Path.home() / "Downloads"
    if not p.exists():
        p = data_dir() / "exports"
    p.mkdir(parents=True, exist_ok=True)
    return p
