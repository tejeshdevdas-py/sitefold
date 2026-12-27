"""Exercise upload framing and loopback request boundaries without real scans."""
import io
import json
import struct
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

from photogrammetry.server import upload, make_server


def batch():
    photos = [{"size": 3, "side": "../invalid"}] * 6
    header = json.dumps(dict(photos=photos, floors=[], quality="draft")).encode()
    return struct.pack("<I", len(header)) + header + b"img" * 6


class ServiceTests(unittest.TestCase):
    def test_sizes_and_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            packet = batch()
            with self.assertRaises(ValueError):
                upload(io.BytesIO(packet), len(packet) - 1, Path(tmp))
            quality = upload(io.BytesIO(packet), len(packet), Path(tmp))
            self.assertEqual(quality, "draft")
            self.assertEqual(len(list(Path(tmp).glob("????-image.jpg"))), 6)

    def test_only_same_origin_session_can_submit(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp) / "dist"
            dist.mkdir()
            (dist / "Sitefold.html").write_text("<html><head></head></html>")
            with patch("photogrammetry.server.ROOT", Path(tmp)):
                server = make_server(0)
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                def post(headers):
                    conn = HTTPConnection(server.host, timeout=5)
                    conn.request("POST", "/reconstruct", b"", headers)
                    response = conn.getresponse()
                    response.read()
                    conn.close()
                    return response.status
                safe = {"Origin": "http://" + server.host, "X-Sitefold-Session": server.token}
                self.assertEqual(post({}), 403)
                self.assertEqual(post({**safe, "Origin": "https://example.org"}), 403)
                self.assertEqual(post({**safe, "Host": "example.org"}), 403)
                with server.busy:
                    self.assertEqual(post(safe), 409)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()

    def test_heic_metadata_and_orientation(self):
        from PIL import Image
        from photogrammetry.multiview import _prepare
        with tempfile.TemporaryDirectory() as tmp:
            temp = Path(tmp)
            photo = temp / "input.heic"
            Image.new("RGB", (192, 256), "teal").save(photo, format="HEIF")
            names, _ = _prepare([photo], temp, 1280)
            with Image.open(temp / next(iter(names))) as prepared:
                self.assertEqual(prepared.size, (192, 256))
                self.assertFalse(prepared.getexif())
