"""Single-job, loopback-only desktop companion. No CORS or filesystem API."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import multiprocessing
import secrets
import struct
import tempfile
from threading import Event, Lock
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 1536 * 1024**2


def upload(stream, length, folder):
    if not 4 < length <= LIMIT:
        raise ValueError("Select up to 1.5 GB per photo set.")
    header, = struct.unpack("<I", stream.read(4))
    if not 0 < header <= min(length - 4, 4_000_000):
        raise ValueError("Invalid photo manifest.")
    info = json.loads(stream.read(header))
    sizes = info["photos"]
    quality = info["quality"]
    if quality not in ("draft", "standard", "fine") or not 6 <= len(sizes) <= 120:
        raise ValueError("Choose between 6 and 120 overlapping photos.")
    if any(type(p["size"]) is not int or not 0 < p["size"] <= 48 * 1024**2 for p in sizes):
        raise ValueError("Use images under 48 MB each.")
    if 4 + header + sum(p["size"] for p in sizes) != length:
        raise ValueError("Photo sizes do not match the manifest.")
    (folder / "measurements.json").write_text(json.dumps({
        "sitefold": 1, "project": {"floors": info["floors"]}
    }), encoding="utf-8")
    for index, photo in enumerate(sizes):
        # Input paths and filenames never determine the destination.
        hint = photo.get("side")
        if hint not in ("front", "right", "rear", "back", "left"):
            hint = "image"
        with (folder / f"{index:04}-{hint}.jpg").open("xb") as file:
            remaining = photo["size"]
            while remaining:
                data = stream.read(min(remaining, 1024**2))
                if not data:
                    raise ValueError("Photo transfer interrupted.")
                file.write(data)
                remaining -= len(data)
    return quality


def _worker(directory, quality, messages):
    # All temporary files live under the supervisor's job directory, including
    # native caches. Interrupting a reconstruction cannot strand the input set.
    import os
    from .pipeline import run

    folder = Path(directory)
    cache = folder / "work"
    cache.mkdir()
    tempfile.tempdir = str(cache)
    for name in ("TMP", "TEMP", "TMPDIR"):
        os.environ[name] = str(cache)
    try:
        floors = json.loads((folder / "measurements.json").read_text(encoding="utf-8"))["project"]["floors"]
        mesh = run(sorted(folder.glob("*.jpg")), cache, floors, quality,
                   lambda message: messages.send_bytes(json.dumps({"progress": message}).encode()))
        (folder / "result.sfmesh").write_text(json.dumps(mesh, allow_nan=False), encoding="utf-8")
    except Exception as exc:
        messages.send_bytes(json.dumps({"error": str(exc)}).encode())
    finally:
        messages.close()


def process(folder, quality, send, stopping):
    # Spawn a separate process for the native libraries, including on POSIX.
    # A heartbeat detects a closed browser even during long matching steps.
    context = multiprocessing.get_context("spawn")
    reader, writer = context.Pipe(duplex=False)
    worker = context.Process(target=_worker, args=(folder, quality, writer))
    worker.start()
    writer.close()
    try:
        while not stopping.is_set():
            if not reader.poll(1):
                send({})
                continue
            try:
                event = json.loads(reader.recv_bytes(65536))
            except EOFError:
                break
            if "error" in event:
                raise ValueError(event["error"])
            send(event)
        if stopping.is_set():
            raise ValueError("The desktop engine was stopped.")
        worker.join(timeout=10)
        output = folder / "result.sfmesh"
        if worker.exitcode != 0 or not output.is_file():
            raise ValueError("Reconstruction failed. Check dependencies, overlap and available memory.")
        return output
    finally:
        reader.close()
        if worker.is_alive():
            worker.kill()
        worker.join()
        worker.close()


class Handler(BaseHTTPRequestHandler):
    timeout = 20

    def authorized(self):
        return self.headers.get("Host") == self.server.host

    def do_GET(self):
        if self.authorized() and self.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if not self.authorized() or self.path != "/":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", str(len(self.server.html)))
        self.end_headers()
        self.wfile.write(self.server.html)

    def send_line(self, message):
        self.wfile.write(json.dumps(message).encode() + b"\n")
        self.wfile.flush()

    def do_POST(self):
        if (not self.authorized() or self.path != "/reconstruct"
                or self.headers.get("Origin") != "http://" + self.server.host
                or self.headers.get("X-Sitefold-Session") != self.server.token
                or self.headers.get("Transfer-Encoding")):
            self.send_error(403)
            return
        if not self.server.busy.acquire(blocking=False):
            self.send_error(409)
            return
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with tempfile.TemporaryDirectory(prefix="sitefold-input-") as directory:
                folder = Path(directory)
                try:
                    quality = upload(self.rfile, int(self.headers["Content-Length"]), folder)
                    output = process(folder, quality, self.send_line, self.server.stopping)
                    self.wfile.write(b'{"mesh":' + output.read_bytes() + b"}\n")
                except (KeyError, ValueError, struct.error, TypeError, OSError) as exc:
                    self.send_line({"error": str(exc)})
        except ConnectionError:
            pass
        finally:
            self.server.busy.release()


def make_server(port):
    file = ROOT / "dist" / "Sitefold.html"
    if not file.is_file():
        raise ValueError("Use the desktop release or build the editor with npm ci and npm run build.")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = False
    server.stopping = Event()
    server.host = "127.0.0.1:" + str(server.server_port)
    server.busy = Lock()
    server.token = secrets.token_urlsafe(32)
    meta = f'<meta name="sitefold-engine" content="{server.token}">'
    server.html = file.read_bytes().replace(b"<head>", b"<head>" + meta.encode(), 1)
    return server


def serve(port, launch):
    with make_server(port) as server:
        url = f"http://{server.host}/"
        print(f"Open {url} and choose Photogrammetry. Press Ctrl+C to stop.", flush=True)
        if launch:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            server.stopping.set()
