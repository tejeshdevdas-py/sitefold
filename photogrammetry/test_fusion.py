"""Small analytic camera, depth-fusion and atlas tests. No input files required."""

import base64
import unittest

import cv2 as cv
import numpy as np

if __package__:
    from .fusion import Volume, metric_camera, wall_clearance
    from .texture import bake
else:
    from fusion import Volume, metric_camera, wall_clearance
    from texture import bake


FLOORS = [{"rooms": [{"height": 3.0, "points": [
    {"x": x, "y": z} for x, z in [(-2, -3), (2, -3), (2, 0), (-2, 0)]
]}]}]
K = np.float32([[100, 0, 64], [0, 100, 48], [0, 0, 1]])


def camera(x=0.0):
    # The metric frame is Y up. The camera looks towards negative Z, image Y down.
    rotation = np.diag(np.float32([1, -1, -1]))
    return K, rotation, -rotation @ np.float32([x, 1.5, 6]), 1.0


def scene(x, outlier=False):
    """Render a wall at Z=0 and a projecting balcony face at Z=1."""
    v, u = np.indices((96, 128))
    depth = np.zeros_like(u, dtype=np.float32)
    for distance, width, height in [(6, 4, 2.6), (5, 1.4, 1.2)]:
        hit_x = x + (u - K[0, 2]) * distance / K[0, 0]
        hit_y = (v - K[1, 2]) * distance / K[1, 1]
        depth[(abs(hit_x) < width / 2) & (abs(hit_y) < height / 2)] = distance
    if outlier:
        depth[21:44, 18:46] = 4
    return depth


class DepthFusionTests(unittest.TestCase):
    def test_similarity_preserves_pixel_and_converts_camera_depth(self):
        rotation = cv.Rodrigues(np.array([0.3, -0.5, 0.1]))[0]
        view = dict(K=K, R=rotation, t=np.array([0.5, -0.4, 4.2]))
        source = np.array([0.6, 0.2, 1.3])
        matrix = np.eye(4)
        matrix[:3, :3] = 2.7 * cv.Rodrigues(np.array([0.7, 0.2, -0.4]))[0]
        matrix[:3, 3] = [3.7, -1.6, 4.8]
        metric = matrix[:3, :3] @ source + matrix[:3, 3]
        k, r, t, scale = metric_camera(view, matrix)
        self.assertAlmostEqual(scale, 2.7)
        before = K @ (rotation @ source + view["t"])
        after = k @ (r @ metric + t)
        np.testing.assert_allclose(after / after[2], before / before[2], atol=1e-5)
        self.assertAlmostEqual(after[2], 2.7 * before[2], places=5)

    def test_invalid_depth_and_one_camera_cannot_supply_consensus(self):
        volume = Volume(FLOORS, 0.09)
        volume.integrate(np.float32([[np.nan, np.inf, -1, 0, 1000]]), camera())
        self.assertEqual(volume.frames, 0)
        volume.integrate(scene(0), camera())
        # Many pixels hit the same voxel, but one frame has just one vote.
        self.assertEqual(volume.weight.max(), 1)
        with self.assertRaisesRegex(ValueError, "overlap"):
            volume.extract()

    def test_two_depth_layers_survive_and_single_view_outlier_is_rejected(self):
        volume = Volume(FLOORS, 0.09)
        for i, x in enumerate((-0.3, 0, 0.3)):
            # Use non-metric camera depths to exercise the scale conversion.
            k, r, t, _ = camera(x)
            volume.integrate(scene(x, outlier=i == 0) / 2, (k, r, t, 2.0))
        vertices, faces = volume.extract()
        self.assertGreater(len(faces), 200)
        self.assertGreaterEqual(faces.min(), 0)
        self.assertLess(faces.max(), len(vertices))
        self.assertTrue(np.isfinite(vertices).all())
        z = vertices[:, 2]
        self.assertGreater(np.count_nonzero(abs(z) < 0.05), 250)
        self.assertGreater(np.count_nonzero(abs(z - 1) < 0.05), 70)
        self.assertLess(z.max(), 1.1)
        self.assertLess(np.count_nonzero((z > 0.2) & (z < 0.8)), len(z) * 0.01)

    def test_wall_clearance_keeps_balcony_and_roof_geometry(self):
        xyz = np.float32([[0, 1, 0], [0.5, 1.5, 1], [1, 4, 0], [0, 1.5, -1]])
        shell = wall_clearance(xyz, FLOORS, 0.055)
        self.assertGreater(shell[0, 2], 0.06)
        self.assertLess(shell[0, 2], 0.13)
        np.testing.assert_array_equal(shell[1:], xyz[1:])
        self.assertEqual(xyz[0, 2], 0)


class AtlasTests(unittest.TestCase):
    def test_triangle_uvs_sample_only_the_visible_cameras(self):
        # Left and right triangles are visible in different undistorted regions.
        # The third is outside both images and must retain the neutral material.
        vertices = np.float32([
            [x + dx, 1.5 + dy, 0] for x in (-1.5, 1.5, 7)
            for dx, dy in [(-0.75, -0.65), (0.75, -0.65), (0, 0.65)]
        ])
        faces = np.arange(9, dtype=np.int32).reshape(3, 3)
        left = np.indices((96, 128))[1] < 64
        colors = [(208, 64, 18), (13, 63, 209)]
        views = [dict(rgb=np.full((96, 128, 3), color, np.uint8), mask=mask)
                 for color, mask in zip(colors, (left, ~left))]
        uv, encoded = bake(vertices, faces, views, [camera(), camera()], 0.055, atlas_size=256)
        self.assertEqual(uv.shape, (3, 3, 2))
        self.assertEqual(uv.dtype, np.uint16)
        self.assertTrue((np.ptp(uv[:2], axis=1) > 0).all())
        prefix, payload = encoded.split(",", 1)
        self.assertEqual(prefix, "data:image/jpeg;base64")
        data = np.frombuffer(base64.b64decode(payload, validate=True), np.uint8)
        atlas = cv.imdecode(data, cv.IMREAD_COLOR)[:, :, ::-1]
        self.assertEqual(atlas.shape, (256, 256, 3))
        centers = uv.mean(axis=1) / 65535
        for (u, v), color in zip(centers, colors + [(190, 186, 178)]):
            texel = atlas[round((1 - v) * 255), round(u * 255)]
            np.testing.assert_allclose(texel, color, atol=6)

    def test_rejects_photos_without_visible_facets(self):
        vertices = np.float32([[-1, 1, 0], [1, 1, 0], [0, 2, 0]])
        faces = np.int32([[0, 1, 2]])
        view = dict(rgb=np.zeros((96, 128, 3), np.uint8), mask=np.zeros((96, 128), bool))
        with self.assertRaisesRegex(ValueError, "visible"):
            bake(vertices, faces, [view], [camera()], 0.055, atlas_size=128)
