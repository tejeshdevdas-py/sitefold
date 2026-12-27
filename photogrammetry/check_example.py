"""Verify an unmodified Rowan House output against withheld surfaces.

    python photogrammetry/check_example.py /path/to/Rowan.sfmesh

The check never fits or resizes the result. A 180° flip still matches the
rectangular walls but fails the checks for features on the front elevation.
"""

import argparse
import base64
import json
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree


def probes():
    """Regular grids on exposed areas, kept away from occluding edges."""
    walls, roof, gable, dormer, balcony = [], [], [], [], []
    for y in np.arange(0.35, 5.2, 0.2):
        for x in np.arange(0.3, 12.6, 0.2):
            walls.append((x, y, 0))
            if not (8.1 < x < 12.3 and 2.45 < y < 4):
                walls.append((x, y, 8))
        for z in np.arange(0.3, 7.8, 0.2):
            walls.extend([(0, y, z), (12.8, y, z)])
    for x in np.arange(0.2, 12.8, 0.2):
        for z in np.arange(0.2, 4, 0.2):
            y = 5.6 + 0.7 * z
            roof.append((x, y, z))
            if x > 8.15 or 5.5 < x < 5.75:
                roof.append((x, y, 8 - z))
    for x in np.arange(0.35, 5, 0.1):
        y = 8.15 - abs(x - 2.62) * 2.725 / 2.8
        gable.extend((x, h, 8) for h in np.arange(5.85, y - 0.1, 0.1))
        # Probe only where the cross pitch stands above the main roof.
        for z in np.arange(5.0, 7.95, 0.1):
            if y > 5.6 + 0.7 * (8 - z) + 0.35:
                gable.append((x, y, z))
    for x in np.arange(6.05, 7.8, 0.1):
        y = 7.97 - abs(x - 6.9) * 0.84 / 1.09
        dormer.extend((x, h, 7.45) for h in np.arange(6.3, y - 0.1, 0.1))
        dormer.extend((x, y, z) for z in np.arange(6.4, 7.55, 0.1))
    for x in np.arange(8.35, 12.05, 0.1):
        for h in np.arange(2.62, 3.46, 0.1):
            balcony.append((x, h, 9.745))
    return {"walls": walls, "main roof": roof, "cross gable": gable,
            "dormer": dormer, "balcony": balcony}


def squared_distances(points, triangles):
    """Exact point-to-triangle distance for each pair, including edges."""
    dot = lambda a, b: np.einsum("ij,ij->i", a, b)
    a, b, c = triangles.transpose(1, 0, 2)
    normal = np.cross(b - a, c - a)
    norm2 = dot(normal, normal)
    inside = norm2 > 0
    best = np.full(len(points), np.inf)
    for v, w in [(a, b), (b, c), (c, a)]:
        edge, delta = w - v, points - v
        inside &= dot(normal, np.cross(edge, delta)) >= 0
        along = np.clip(dot(delta, edge) / np.maximum(dot(edge, edge), 1e-30), 0, 1)
        residual = delta - along[:, None] * edge
        best = np.minimum(best, dot(residual, residual))
    return np.where(inside, dot(points - a, normal)**2 / np.maximum(norm2, 1e-30), best)


def near_surface(points, triangles, limit=0.2):
    """Use a conservative sphere bound to avoid scanning every triangle."""
    centers = triangles.mean(axis=1)
    radii = np.linalg.norm(triangles - centers[:, None], axis=2).max(axis=1)
    best = np.full(len(points), np.inf)
    # Bucket by triangle size so a few long triangles cannot inflate all queries.
    bucket = np.ceil(np.log2(np.maximum(0.05, radii)))
    tree = cKDTree(points)
    for scale in np.unique(bucket):
        ids = np.where(bucket == scale)[0]
        for start in range(0, len(ids), 1024):
            batch = ids[start:start + 1024]
            hits = tree.query_ball_point(centers[batch], limit + radii[batch])
            faces = np.repeat(batch, [len(row) for row in hits])
            if len(faces):
                samples = np.concatenate([row for row in hits if row])
                dist = squared_distances(points[samples], triangles[faces])
                np.minimum.at(best, samples, dist)
    return np.sqrt(best)


def read_mesh(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    positions = np.frombuffer(base64.b64decode(data["positions"], validate=True), "<f4")
    indices = np.frombuffer(base64.b64decode(data["indices"], validate=True), "<u4")
    if not len(indices) or not np.isfinite(positions).all():
        raise ValueError("Expected finite positions and non-empty triangles.")
    matrix = np.asarray(data["matrix"], float).reshape(4,4)
    xyz = positions.astype(float).reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
    return xyz[indices.reshape(-1, 3)]


def check(triangles):
    grids = probes()
    errors = near_surface(np.concatenate(list(grids.values())), triangles)
    print("Surface       Probes   <=10 cm   <=20 cm")
    failed = []
    for name, grid in grids.items():
        group, errors = errors[:len(grid)], errors[len(grid):]
        close = np.mean(group <= 0.1)
        covered = np.mean(group <= 0.2)
        print(f"{name:12}  {len(grid):6d}  {close:8.1%}  {covered:8.1%}")
        # Coarse regression checks for missing geometry, not an accuracy claim.
        minimum = 0.55 if name in ("walls", "main roof") else 0.25
        if covered < minimum:
            failed.append(name)
    if failed:
        raise SystemExit("Insufficient reconstructed coverage of " + ", ".join(failed))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mesh", type=Path)
    check(read_mesh(parser.parse_args().mesh))
