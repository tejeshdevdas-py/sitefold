"""Run with python -m photogrammetry serve or python -m photogrammetry build."""
import argparse
import json
from pathlib import Path
import tempfile
import sys


def build(args):
    from .pipeline import run

    def progress(line):
        print("progress " + json.dumps(str(line)), flush=True)

    backup = json.loads(args.project.read_text(encoding="utf-8-sig"))
    if backup.get("sitefold") != 1 or not backup.get("project", {}).get("floors"):
        raise ValueError("Provide a Sitefold project backup with aligned floors.")
    if args.output.suffix.lower() not in (".sfmesh", ".sitefold"):
        raise ValueError("Choose .sfmesh for review or .sitefold for a merged copy.")
    if args.output.exists():
        raise ValueError("Output already exists. Choose a new file to keep the original.")
    paths = sorted(p for p in args.photos.iterdir()
                   if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".heic", ".heif", ".png", ".webp", ".tif", ".tiff"})
    with tempfile.TemporaryDirectory(prefix="sitefold-") as directory:
        mesh = run(paths, Path(directory), backup["project"]["floors"], args.quality, progress)
    progress("Preparing the registered model")
    payload = mesh
    if args.output.suffix.lower() == ".sitefold":
        backup["project"]["exterior"] = mesh
        payload = backup
    for message in mesh["warnings"]:
        progress(message)
    encoded = json.dumps(payload, allow_nan=False, separators=(",", ":"))
    with args.output.open("x", encoding="utf-8") as file:
        file.write(encoded)


def main():
    parser = argparse.ArgumentParser(description="Sitefold local photogrammetry")
    commands = parser.add_subparsers(dest="command", required=True)
    job = commands.add_parser("build", help="Reconstruct photos relative to a measured project")
    job.add_argument("--photos", type=Path, required=True)
    job.add_argument("--project", type=Path, required=True)
    job.add_argument("--output", type=Path, required=True)
    job.add_argument("--quality", choices=["draft", "standard", "fine"], default="standard")
    server = commands.add_parser("serve", help="Run the local editor and reconstruction service")
    server.add_argument("--port", type=int, default=8765)
    server.add_argument("--open", action="store_true", help="Open the local editor in your browser")
    args = parser.parse_args()
    if args.command == "build":
        build(args)
    else:
        from .server import serve
        serve(args.port, args.open)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, ImportError, KeyError, TypeError) as error:
        print("error " + json.dumps(str(error)), file=sys.stderr, flush=True)
        sys.exit(1)
