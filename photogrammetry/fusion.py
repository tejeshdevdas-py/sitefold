"""Fuse calibrated depth maps in metres, without imposing a roof template."""
import math

import cv2
import fast_simplification
import numpy as np
from scipy import ndimage, sparse
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes


def bounds(floors):
    pts = np.array([[p["x"], p["y"]] for f in floors for r in f["rooms"] for p in r["points"]], float)
    if len(pts) < 3 or not np.isfinite(pts).all():
        raise ValueError("The project needs a measured floor plan.")
    height = sum(max((r["height"] for r in f["rooms"]), default=2.7) for f in floors)
    x, z = pts.min(0)
    w, d = pts.max(0) - [x, z]
    if not (0.5 < min(w, d) <= max(w, d, height) <= 1000 and height > 0):
        raise ValueError("Check the measured floor dimensions and heights.")
    return [float(v) for v in (x, z, w, d, height)]


def metric_camera(view, matrix):
    # A similarity has a uniform scale. Preserve OpenCV's positive-forward Z.
    scale = np.linalg.norm(matrix[:3, 0])
    R = np.asarray(view["R"]) @ (matrix[:3, :3] / scale).T
    t = scale * np.ravel(view["t"]) - R @ matrix[:3, 3]
    return np.float32(view["K"]), np.float32(R), np.float32(t), scale


def _compact(vertices, faces):
    used, remap = np.unique(faces.ravel(), return_inverse=True)
    return vertices[used], remap.reshape(-1, 3).astype(np.int32)


def clean(vertices, faces, step):
    # Reject isolated speckles while keeping disconnected dormers, balcony
    # rails and chimneys. Do not fill unseen surfaces with a convex hull.
    pairs = faces[:, [0, 1, 1, 2]].reshape(-1, 2)
    adj = sparse.coo_matrix((np.ones(len(pairs), np.float32), pairs.T),
                            shape=(len(vertices), len(vertices))).tocsr()
    _, label = sparse.csgraph.connected_components(adj, directed=False)
    components = np.bincount(label)
    keep = components[label] >= max(45, int(0.16 / step**2))
    # Fine, detached details must be close to a well-supported surface.
    # Stereo near an occluding edge can produce a second silhouette in air.
    core = components[label] >= max(135, int(0.58 / step**2))
    fringe = keep & ~core
    if core.any() and fringe.any():
        gap = cKDTree(vertices[core]).query(vertices[fringe])[0]
        nearest = np.full(len(components), np.inf)
        np.minimum.at(nearest, label[fringe], gap)
        keep[fringe] = nearest[label[fringe]] < max(0.105, step * 1.8)
    faces = faces[keep[faces[:, 0]]]
    if len(faces) < 100:
        raise ValueError("Too little consistent surface. Capture closer views with more overlap.")
    # Taubin smoothing suppresses depth quantization with little shrinkage.
    adj = adj.maximum(adj.T)
    adj.data.fill(1)
    weights = np.maximum(1, adj.sum(axis=1).A)
    for blend in (0.53, -0.5, 0.53, -0.5, 0.53, -0.5):
        vertices += blend * (adj @ vertices / weights - vertices)
    vertices, faces = _compact(vertices, faces)
    if len(faces) > 160000:
        vertices, faces = fast_simplification.simplify(
            vertices.astype(np.float64), faces, target_count=160000, agg=5)
    if len(faces) > 350000:
        raise ValueError("Mesh exceeds the editor limit. Run again at standard resolution.")
    return np.float32(vertices), np.int32(faces)


class Volume:
    """Sparse updates to a bounded truncated signed distance field (TSDF)."""
    def __init__(self, floors, step):
        x, z, w, d, h = bounds(floors)
        pad = min(8.0, max(2.4, max(w, d) * 0.18))
        self.start = np.float32([x - pad, -0.16, z - pad])
        span = np.array([w + 2 * pad, h + max(4, min(max(w, d), 18)), d + 2 * pad])
        self.step = max(step, float(np.cbrt(span.prod() / 18000000)), span.max() / 700)
        self.shape = tuple((np.ceil(span / self.step) + 1).astype(int))
        self.total = np.zeros(self.shape, np.float32)
        self.weight = np.zeros(self.shape, np.uint8)
        self.frames = 0

    def integrate(self, depth, camera):
        K, R, t, scale = camera
        depth = depth.astype(np.float32, copy=False) * np.float32(scale)
        v, u = np.where(np.isfinite(depth) & (depth > 0))
        if not len(u):
            return
        # Find voxels around the observed surface. Project their exact centres
        # back to the depth map so a nearby view never gets extra votes.
        rays = np.column_stack((u, v, np.ones_like(u))).astype(np.float32) @ np.linalg.inv(K).T @ R
        hit = (rays * depth[v, u, None] - t @ R - self.start) / self.step
        valid = ((hit > -4) & (hit < np.asarray(self.shape) + 3)).all(1)
        if not valid.any():
            return
        hit, rays = hit[valid], rays[valid]
        candidates = np.zeros(self.shape, bool)
        for offset in range(-4, 5):
            ix = np.rint(hit + offset * rays).astype(np.int32).T
            np.clip(ix, 0, np.asarray(self.shape)[:, None] - 1, out=ix)
            candidates[tuple(ix)] = True
        grid = np.column_stack(np.where(candidates)).astype(np.int32)
        for i in range(0, len(grid), 250000):
            block = grid[i:i+250000]
            uvz = ((np.float32(block) * self.step + self.start) @ R.T + t) @ K.T
            z = uvz[:, 2]
            u, v = np.rint(uvz[:, :2] / np.maximum(z[:, None], 1e-5)).astype(np.int32).T
            ok = (z > 0) & (u >= 0) & (v >= 0) & (u < depth.shape[1]) & (v < depth.shape[0])
            sample = depth[v[ok], u[ok]]
            delta = (sample - z[ok]) / self.step
            good = (sample > 0) & (np.abs(delta) <= 3.5)
            index = tuple(block[ok][good].T)
            self.total[index] += delta[good]
            self.weight[index] += 1
        self.frames += 1

    def extract(self):
        if self.frames < 3 or np.count_nonzero(self.weight >= 2) < 500:
            raise ValueError("Insufficient depth overlap. Add an overlapping walk around the building.")
        # Smooth signed measurements and support separately. A mask prevents
        # empty space from becoming fictitious walls at the capture boundary.
        scalar = ndimage.gaussian_filter(self.total, 0.85, output=np.float32)
        support = ndimage.gaussian_filter(self.weight, 0.85, output=np.float32)
        scalar /= np.maximum(support, 1e-6)
        mask = support > 0.45
        if not np.any(scalar[mask] < 0) or not np.any(scalar[mask] > 0):
            raise ValueError("No surface crossing was found in the overlapping views.")
        verts, faces, _, _ = marching_cubes(scalar, 0, mask=mask, allow_degenerate=False)
        obs = ndimage.map_coordinates(support, verts.T, order=1)
        good = (obs[faces].min(1) > 0.68) & (obs[faces].mean(1) > 1.23)
        verts = verts * self.step + self.start
        # Exclude ground clutter. The measured plan already supplies the slab.
        good &= verts[faces, 1].mean(1) > max(0.055, self.step)
        if good.sum() < 100:
            raise ValueError("No connected exterior surface. Check registration and photo coverage.")
        return clean(*_compact(verts, faces[good]), self.step)


def wall_clearance(vertices, floors, step):
    """Keep the measured slab and 12 cm wall cores inside the recovered shell.

    Push only vertices very close to measured outer walls. Sample texture
    coordinates on the original positions, before applying this clearance.
    """
    x, z, w, d, _ = bounds(floors)
    pixel = max(0.012, step / 4, max(w, d) / 2400)
    origin = np.array([x - 1, z - 1])
    out = vertices.copy()
    base = 0.
    for floor in floors:
        height = max((r["height"] for r in floor["rooms"]), default=2.7)
        relevant = np.where((vertices[:, 1] >= base) & (vertices[:, 1] < base + height + 0.04))[0]
        base += height
        if not len(relevant) or not floor["rooms"]:
            continue
        footprint = np.zeros((math.ceil((d + 2) / pixel), math.ceil((w + 2) / pixel)), np.uint8)
        for r in floor["rooms"]:
            pts = np.array([[p["x"], p["y"]] for p in r["points"]])
            cv2.fillPoly(footprint, [np.rint((pts - origin) / pixel).astype(np.int32)], 1)
        dist = (cv2.distanceTransform(1 - footprint, cv2.DIST_L2, 5)
                - cv2.distanceTransform(footprint, cv2.DIST_L2, 5)) * pixel
        uv = ((vertices[relevant][:, [2, 0]] - origin[::-1]) / pixel).T
        delta = ndimage.map_coordinates(dist, uv, order=1, cval=10)
        select = (delta > -0.25) & (delta < 0.17)
        if not select.any():
            continue
        dz, dx = np.gradient(ndimage.gaussian_filter(dist, 2))
        normals = np.column_stack([ndimage.map_coordinates(a, uv[:, select], order=1)
                                   for a in (dx, dz)])
        normals /= np.maximum(1e-6, np.linalg.norm(normals, axis=1, keepdims=True))
        # A binary distance transform measures to the next pixel centre.
        signed = delta[select] - np.clip(delta[select], -pixel, pixel)
        adjust = np.maximum(0, 0.083 - signed)[:, None]
        out[np.ix_(relevant[select], [0, 2])] += normals * adjust
    return out
