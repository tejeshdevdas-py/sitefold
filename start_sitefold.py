"""Set up a private Python environment once, then start Sitefold on loopback."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser(description="Start the Sitefold desktop engine")
    parser.add_argument("--setup-only", action="store_true")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    os.chdir(root)
    if not (root / "dist/Sitefold.html").is_file():
        sys.exit("Download Sitefold-Desktop.zip or run npm ci and npm run build first.")
    folder = root / ".venv"
    python = folder / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    requirements = root / "photogrammetry/requirements.txt"
    marker = folder / "sitefold-installed.txt"
    if not python.is_file():
        if marker.is_file():
            sys.exit("The installation is incomplete. Extract a fresh copy of the desktop release.")
        print("Creating an isolated environment in the Sitefold folder…", flush=True)
        venv.create(folder, with_pip=True)
    if not marker.is_file() or marker.read_bytes() != requirements.read_bytes():
        print("Installing the photogrammetry dependencies. Internet access is needed for setup.", flush=True)
        subprocess.run([str(python), "-m", "pip", "install", "--only-binary=:all:",
                        "-r", str(requirements)], check=True)
        marker.write_bytes(requirements.read_bytes())
    if not args.setup_only:
        command = [str(python), "-m", "photogrammetry", "serve", "--port", str(args.port)]
        if not args.no_browser:
            command.append("--open")
        return subprocess.call(command)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
    except subprocess.CalledProcessError:
        sys.exit("Setup failed. Check your Python version, network and wheel availability. See photogrammetry/README.md.")
