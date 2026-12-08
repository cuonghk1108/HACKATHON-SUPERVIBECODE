"""Initialize Python dependencies, local PostgreSQL, schema/data, and frontend build."""
import argparse
import os
import shutil
import subprocess
import sys
import venv
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REQUIREMENTS = ROOT / "backend" / "requirements-test.txt"


def python_in_venv() -> Path:
    if os.name == "nt":
        return ROOT / ".venv" / "Scripts" / "python.exe"
    return ROOT / ".venv" / "bin" / "python"


def run(command, *, shell=False) -> None:
    try:
        subprocess.run(command, cwd=ROOT, check=True, shell=shell)
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"Setup command failed with exit code {error.returncode}.") from None


def install_backend_dependencies() -> Path:
    if sys.version_info < (3, 11):
        raise SystemExit("Python 3.11 or newer is required.")

    environment = ROOT / ".venv"
    if not environment.exists():
        venv.EnvBuilder(with_pip=True).create(environment)

    python = python_in_venv()
    run([str(python), "-m", "pip", "install", "-r", str(REQUIREMENTS)])
    return python


def require_docker_engine(docker: str) -> None:
    result = subprocess.run(
        [docker, "info", "--format", "{{.ServerVersion}}"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        detail = result.stderr.strip() or result.stdout.strip()
        message = (
            "Docker Desktop is installed, but its engine is not available. "
            "Open Docker Desktop, wait until it shows that the engine is running, "
            "then verify `docker info` and rerun `npm run init`."
        )
        if detail:
            message += f"\nDocker reported: {detail}"
        raise SystemExit(message)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend-only", action="store_true")
    args = parser.parse_args()

    python = install_backend_dependencies()
    if args.backend_only:
        print("Backend dependencies installed in .venv.")
        return

    for example, target in (
        (ROOT / "backend" / ".env.example", ROOT / "backend" / ".env"),
        (ROOT / "frontend" / ".env.example", ROOT / "frontend" / ".env.local"),
    ):
        if example.is_file() and not target.exists():
            shutil.copyfile(example, target)

    docker = shutil.which("docker")
    if not docker:
        raise SystemExit(
            "Docker is required. Install Docker Desktop from "
            "https://docs.docker.com/desktop/setup/install/, then start it and rerun `npm run init`."
        )
    require_docker_engine(docker)
    run([docker, "compose", "up", "-d", "--wait"])

    legacy_database = ROOT / "data" / "cashflow.sqlite3"
    if legacy_database.is_file():
        run([str(python), "scripts/migrate_sqlite_to_postgres.py"])
    else:
        run([str(python), "-m", "backend.app.database"])

    if not shutil.which("npm"):
        raise SystemExit("Node.js/npm is required to build the frontend.")
    run("npm run build", shell=True)
    print("Initialization complete. Start the API and frontend with `npm run backend:dev` and `npm run dev`.")


if __name__ == "__main__":
    main()
