"""Run local regression suites with short output. Use --verbose for full logs."""
import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()
    failed = False
    for suite in (["-m", "unittest", "discover", "-s", "tests"], ["tests/e2e.py"], ["tests/oauth_e2e.py"]):
        result = subprocess.run([sys.executable, "-X", "utf8", *suite], cwd=ROOT, encoding="utf8",
                                errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        print("FAIL" if result.returncode else "PASS", " ".join(suite))
        if args.verbose:
            print(result.stdout)
        elif result.returncode:
            lines = result.stdout.splitlines()
            print("\n".join([line for line in lines[:-20] if "FAIL" in line] + lines[-20:]))
        failed |= bool(result.returncode)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
