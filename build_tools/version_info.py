"""Writes PyInstaller version-info files for the app and the installer."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.paths import APP_AUTHOR, APP_NAME, APP_VERSION  # noqa: E402

TEMPLATE = """VSVersionInfo(
  ffi=FixedFileInfo(filevers=({v}, 0), prodvers=({v}, 0), mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040904B0', [
      StringStruct('CompanyName', '{author}'),
      StringStruct('FileDescription', '{desc}'),
      StringStruct('FileVersion', '{ver}'),
      StringStruct('InternalName', '{internal}'),
      StringStruct('LegalCopyright', 'Copyright (c) 2026 {author}'),
      StringStruct('OriginalFilename', '{internal}.exe'),
      StringStruct('ProductName', '{name}'),
      StringStruct('ProductVersion', '{ver}')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""


def write(out_dir):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    v = ", ".join(APP_VERSION.split("."))
    for fname, desc, internal in [("version_app.txt", APP_NAME, "EmailOutreachUltimator"),
                                  ("version_setup.txt", f"{APP_NAME} Setup", "EmailOutreachUltimator-Setup")]:
        (out / fname).write_text(TEMPLATE.format(v=v, author=APP_AUTHOR, desc=desc, ver=APP_VERSION, internal=internal, name=APP_NAME),
                                 encoding="utf-8")


if __name__ == "__main__":
    write(sys.argv[1] if len(sys.argv) > 1 else "build")
