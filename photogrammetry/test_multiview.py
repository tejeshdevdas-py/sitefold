"""Calibrated depth checks and an unposed, CPU-only camera recovery test."""

import tempfile
import unittest
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image

if __package__:
    from .multiview import _consensus, _stereo, depth_maps, reconstruct
else:
    from multiview import _consensus, _stereo, depth_maps, reconstruct


def _scene():
    """Project two textured surfaces with distinct depths into several cameras."""
    rng = np.random.default_rng(42)
    k = np.array([[520, 0, 319.5], [0, 520, 239.5], [0, 0, 1.0]])
    planes, tracks = [], []
    for size, z in ((8, 6), (2, 4)):
        corners = np.array([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]) * size / 2
        corners[:, 2] = z
        edge = 110 * size
        texture = rng.integers(0, 256, (edge, edge, 3), dtype=np.uint8)
        texture = cv.GaussianBlur(texture, (3, 3), 0.6)
        for _ in range(edge // 2):
            xy = tuple(rng.integers(0, edge, size=2).tolist())
            cv.circle(texture, xy, int(rng.integers(3, 10)), rng.integers(0, 256, 3).tolist(), -1)
        planes.append((texture, corners))
        xyz = rng.uniform(-0.3 * size, 0.3 * size, (100, 3))
        xyz[:, 2] = z
        tracks.extend(xyz)
    centres = [(0, 0), (0.55, 0), (0, 0.5), (-0.6, 0.3), (-1, 0), (1, 0.15), (-0.4, -0.5)]
    views = []
    for i, (x, y) in enumerate(centres):
        centre = np.array([x, y, (x**2 + y**2) / 5])
        r = cv.Rodrigues(np.array([-y / 5, x / 5, 0.1 * y]))[0]
        image = np.zeros((480, 640, 3), dtype=np.uint8)
        for texture, corners in planes:
            projected = (corners - centre) @ r.T @ k.T
            edge = len(texture) - 1
            warp = cv.getPerspectiveTransform(
                np.float32([[0, 0], [edge, 0], [edge, edge], [0, edge]]),
                np.float32(projected[:, :2] / projected[:, 2:]),
            )
            cv.warpPerspective(texture, warp, (640, 480), dst=image, borderMode=cv.BORDER_TRANSPARENT)
        views.append(dict(
            rgb=image, K=k, R=r, t=-r @ centre, tracks=np.arange(len(tracks)),
            mask=np.ones((480, 640), bool), name=f"{i}.jpg",
        ))
    return np.asarray(tracks), views


class MultiViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.points, cls.views = _scene()

    def test_unposed_photos_recover_lens_and_cameras(self):
        with tempfile.TemporaryDirectory() as temp:
            paths = []
            for view in self.views:
                path = Path(temp) / view["name"]
                exif = Image.Exif()
                exif[41989] = 28
                Image.fromarray(view["rgb"]).save(path, quality=97, exif=exif)
                paths.append(path)
            xyz, views = reconstruct(paths[::-1], Path(temp) / "job", log=lambda _: None)
        self.assertEqual(len(views), len(paths))
        self.assertGreater(len(xyz), 300)
        self.assertEqual(views[0]["name"], paths[-1].name)
        self.assertAlmostEqual(views[0]["K"][0, 0], 520, delta=20)
        self.assertGreater(len(views[0]["tracks"]), 50)
        self.assertTrue(np.isfinite(xyz).all())
        self.assertEqual(views[0]["t"].shape, (3,))
        self.assertTrue(np.allclose(views[0]["R"].T @ views[0]["R"], np.eye(3)))

    def test_camera_z_survives_horizontal_vertical_and_rotated_stereo(self):
        for i in [1, 2, 3]:
            with self.subTest(camera=i):
                depth, reverse = _stereo(self.views[0], self.views[i], self.points)
                self.assertEqual(depth.dtype, np.float32)
                self.assertGreater(np.count_nonzero(reverse), 0.5 * reverse.size)
                for patch, z in ((depth[150:320, 220:420], 4), (depth[100:390, 40:130], 6)):
                    self.assertGreater(np.mean(np.abs(patch - z) < 0.06), 0.8)

    def test_occlusion_and_missing_measurements_are_not_averaged(self):
        candidates = np.float32([[4, 4, 4, 0], [4.02, 6, 0, 0], [6, 0, 0, 0]])
        regions = [np.repeat(np.tile(row, (7, 1)), 7, axis=1) for row in candidates]
        fused = _consensus(regions)
        np.testing.assert_allclose(fused[3, 3::7], [4.01, 0, 4, 0], atol=0.0001)

    def test_duplicate_positions_produce_no_invented_depth(self):
        same = [self.views[0]] * 3
        with self.assertRaisesRegex(ValueError, "overlap"):
            list(depth_maps(self.points, same, log=lambda _: None))

    def test_photo_count_and_invalid_input(self):
        with tempfile.TemporaryDirectory() as temp:
            invalid = Path(temp) / "empty.jpg"
            invalid.touch()
            with self.assertRaisesRegex(ValueError, "three"):
                reconstruct([invalid], temp, log=lambda _: None)
            with self.assertRaisesRegex(ValueError, "photo 1"):
                reconstruct([invalid] * 4, temp, log=lambda _: None)
