"""Exercise alignment against independent geometric measurements."""

import unittest
import cv2
import numpy as np
from scipy.spatial.transform import Rotation

if __package__:
    from .register import register
else:
    from register import register


def _scene(rectangle, outliers, ground, turn, scale, label, square=False):
    rng = np.random.default_rng(16)
    corners = [[0, 0], [9, 0], [9, 9 if square else 6]]
    if not rectangle:
        corners.extend([[5, 6], [5, 3]])
    corners.append([0, (9 if square else 6) if rectangle else 3])
    corners = np.array(corners, dtype=float)
    scan = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]])
    outline = corners @ scan.T + [-4.6, 2.2]
    floors = [{"rooms": [{"height": 3.2, "points": [dict(x=x, y=y) for x, y in outline]}]}]
    centre = (outline.max(0) + outline.min(0)) / 2
    pts = []
    for a, b in zip(outline, np.roll(outline, -1, axis=0)):
        count = int(60 * np.linalg.norm(b - a))
        edge = a + (b - a) * rng.uniform(size=(count, 1))
        pts.append(np.column_stack((edge[:, 0], rng.uniform(0, 3.2, count), edge[:, 1])))
    if ground:
        patch = rng.uniform(-9, 9, (2200, 3))
        patch[:, 1] = 0
        pts.append(patch)
    if outliers:
        pts.append(rng.uniform(-12, 12, (1250, 3)))
    pts = np.concatenate(pts)
    pts += rng.normal(0, 0.018, pts.shape)
    transform = np.eye(4)
    transform[:3, :3] = scale * Rotation.from_rotvec([0.63, -1.6, 0.8]).as_matrix()
    transform[:3, 3] = [5.1, -3.4, 1.0]
    world = (pts - transform[:3, 3]) @ transform[:3, :3] / scale**2
    views = []
    for i, t in enumerate(np.linspace(0, np.pi * 2, 15, endpoint=False)):
        centre_x, centre_z = centre
        camera = np.array([14 * np.sin(t + turn) + centre_x, 3 + i * 0.4,
                           14 * np.cos(t + turn) + centre_z])
        front = np.array([centre_x, 1.6, centre_z]) - camera
        front /= np.linalg.norm(front)
        right = np.cross(front, [0, 1, 0])
        right /= np.linalg.norm(right)
        rotation = np.array([right, np.cross(front, right), front])
        views.append(dict(R=rotation @ transform[:3, :3] / scale,
                          t=rotation @ (transform[:3, 3] - camera) / scale,
                          name="front.jpg" if label and i == 0 else f"{i}.jpg"))
    return world, views, floors, transform


class RegistrationTests(unittest.TestCase):
    def assert_transform(self, computed, expected):
        self.assertGreater(np.linalg.det(computed[:3, :3]), 0)
        delta = computed @ np.linalg.inv(expected)
        np.testing.assert_allclose(delta[:3, :3], np.eye(3), atol=0.012)
        np.testing.assert_allclose(delta[:3, 3], 0, atol=0.08)

    def test_setback_footprint_identifies_orientation(self):
        for turn, scale in [(0.23, 3.9), (-0.5, 0.04), (0.92, 14)]:
            with self.subTest(turn=turn, scale=scale):
                points, views, floors, expected = _scene(False, True, True, turn, scale, False)
                result = register(points, views, floors, log=lambda _: None)
                self.assert_transform(result["matrix"], expected)
                self.assertLess(result["residual"], 0.04)
                self.assertFalse(result["alternatives"])

    def test_rectangle_requires_review(self):
        points, views, floors, expected = _scene(True, True, True, 0.45, 0.2, False)
        result = register(points, views, floors, log=lambda _: None)
        self.assertEqual(len(result["alternatives"]), 1)
        self.assertTrue(result["warnings"])
        poses = [result["matrix"], *result["alternatives"]]
        self.assert_transform(min(poses, key=lambda pose: np.linalg.norm(pose - expected)), expected)

    def test_square_all_bearings_and_no_ground(self):
        points, views, floors, _ = _scene(True, False, False, -0.3, 3, False, square=True)
        result = register(points, views, floors, log=lambda _: None)
        self.assertEqual(len(result["alternatives"]), 3)
        self.assertTrue(any("Ground" in text for text in result["warnings"]))

    def test_named_view_resolves_ambiguous_shape(self):
        points, views, floors, expected = _scene(True, True, True, -0.18, 2, True)
        result = register(points, views, floors, log=lambda _: None)
        self.assertFalse(result["alternatives"])
        self.assert_transform(result["matrix"], expected)

    def test_projected_windows_recover_missing_lower_wall_and_entrance(self):
        points, views, floors, expected = _scene(True, False, False, 0, 0.6, False)
        room = floors[0]["rooms"][0]
        room["openings"] = []
        # Render the two different sets of apertures with an independent
        # pinhole projection. Leave the low 25 cm of wall out of the cloud.
        points = points[points @ expected[1, :3] + expected[1, 3] > 0.25]
        for v in views:
            v["K"] = np.array([[740., 0, 320], [0, 740., 240], [0, 0, 1]])
            v["rgb"] = np.zeros((480, 640, 3), np.uint8)
        for edge, offsets in [(0, [0.09, 0.45, 0.86]), (2, [0.28, 0.67])]:
            a, b = [room["points"][i]["x"] for i in [edge, edge + 1]]
            z = room["points"][edge]["y"]
            for t in offsets:
                room["openings"].append(dict(edge=edge, type="window", width=1.2, t=t))
                x = a + t * (b - a)
                polygon = np.array([[x - 0.6, 0.84, z], [x - 0.6, 2.04, z],
                                    [x + 0.6, 2.04, z], [x + 0.6, 0.84, z]])
                world = (polygon - expected[:3, 3]) @ np.linalg.inv(expected[:3, :3]).T
                for v in views:
                    position = -v["R"].T @ v["t"]
                    front = expected[2, :3] @ position + expected[2, 3] > z
                    if front != (edge == 2):
                        continue
                    p = (world @ v["R"].T + v["t"]) @ v["K"].T
                    uv = np.rint(p[:, :2] / p[:, 2:]).astype(np.int32)
                    cv2.fillConvexPoly(v["rgb"], uv, (200, 200, 200))
        result = register(points, views, floors, log=lambda _: None)
        self.assert_transform(result["matrix"], expected)
        self.assertFalse(result["alternatives"])
        self.assertTrue(any("window" in w for w in result["warnings"]))

    def test_single_plane_and_empty_input_stop_before_merge(self):
        pts, views, floors, _ = _scene(True, False, False, 0, 1, False)
        pts[:, 1] = 0
        with self.assertRaises(ValueError):
            register(pts, views, floors)
        with self.assertRaises(ValueError):
            register(pts[:20], views, floors)
        with self.assertRaises(ValueError):
            register(pts, views, [])

    def test_bad_opening_index_stops_before_projection(self):
        pts, views, floors, _ = _scene(True, False, False, 0, 1, False)
        floors[0]["rooms"][0]["openings"] = [dict(edge=-1, t=0.5, width=0.8, type="door")]
        with self.assertRaisesRegex(ValueError, "opening"):
            register(pts, views, floors)


if __name__ == "__main__":
    unittest.main()
