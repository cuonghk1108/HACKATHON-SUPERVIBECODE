"""Run the project-managed Python interpreter and fail clearly before initialization."""
import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
if os.name == "nt":
    interpreter = ROOT / ".venv" / "Scripts" / "python.exe"
else:
    interpreter = ROOT / ".venv" / "bin" / "python"

if not interpreter.is_file():
    raise SystemExit("Python environment is missing. Run `npm run init` first.")
if len(sys.argv) < 2:
    raise SystemExit("Usage: python scripts/run_python.py <module/script> [arguments]")

environment = os.environ.copy()
existing_pythonpath = environment.get("PYTHONPATH")
environment["PYTHONPATH"] = (
    str(ROOT) if not existing_pythonpath else str(ROOT) + os.pathsep + existing_pythonpath
)
try:
    return_code = subprocess.call(
        [str(interpreter), *sys.argv[1:]], cwd=ROOT, env=environment
    )
except KeyboardInterrupt:
    raise SystemExit(130) from None

raise SystemExit(return_code)
