"""Convert the synthetic Rowan capture to a calibrated Sitefold training set.

Run from the repository root with the photogrammetry dependencies installed.
    python photogrammetry/rowan_training.py Rowan-Capture.zip /path/to/Rowan.sftrain
"""

import argparse
import base64
import json
from pathlib import Path
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from example import cameras, house


HOLDOUT = (3, 11, 18, 24, 31, 37)
BACKGROUND_BGR = np.array([0.086, 0.083, 0.055]) * 255


def points(surfaces, budget):
    """Uniform geometry samples with one mean RGB color per surface."""
    rng = np.random.default_rng(864)
    areas = np.array([
        np.linalg.norm(np.cross(axes[:, 0], axes[:, 1])) * (0.5 if len(vertices) == 3 else 1)
        for vertices, _, axes in surfaces
    ])
    desired = areas * budget / areas.sum()
    counts = np.floor(desired).astype(int)
    counts[np.argsort(-(desired - counts))[:budget - counts.sum()]] += 1
    seeds = []
    for (vertices, texture, axes), area, count in zip(surfaces, areas, counts):
        if not count:
            continue
        # A stratified grid limits the largest gaps between the initial samples.
        n = max(1, round(np.sqrt(count * np.linalg.norm(axes[:, 0]) / np.linalg.norm(axes[:, 1]))))
        m = int(np.ceil(count / n))
        grid = np.column_stack((np.tile(np.arange(n), m), np.repeat(np.arange(m), n)))
        grid = grid[rng.permutation(len(grid))[:count]]
        uv = (grid + rng.uniform(0.23, 0.77, (count, 2))) / [n, m]
        if len(vertices) == 3:
            uv[uv.sum(axis=1) > 1] = 1 - uv[uv.sum(axis=1) > 1]
        xyz = uv @ axes[:, :2].T + axes[:, 2]
        size = np.full((count, 1), max(0.014, 0.77 * np.sqrt(area / count)))
        mean = texture.reshape(-1, 3).mean(axis=0).round()
        seeds.extend(np.column_stack((xyz, size, np.tile(mean, (count, 1)))))
    return np.round(np.array(seeds)[rng.permutation(len(seeds))], 5).tolist()


def make_view(archive, surfaces, index, camera, edge):
    k, r, t, width, height = camera
    name = f"IMG_{index + 1:04d}.jpg"
    image = cv.imdecode(np.frombuffer(archive.read("photos/" + name), np.uint8), cv.IMREAD_COLOR)
    if image is None or image.shape[:2] != (height, width):
        raise ValueError(f"{name} must match the synthetic camera dimensions.")
    shape = np.zeros((height, width), np.uint8)
    for vertices, _, _ in surfaces:
        pix = (vertices @ r.T + t) @ k.T
        xy = pix[:, :2] / pix[:, 2, None]
        cv.fillConvexPoly(shape, np.rint(xy * 16).astype(np.int32), 255, cv.LINE_AA, shift=4)
    alpha = shape[:, :, None].astype(np.float32) / 255
    normalized = np.round(alpha * image + (1 - alpha) * BACKGROUND_BGR).astype(np.uint8)
    w, h = round(width * edge / max(width, height)), round(height * edge / max(width, height))
    resized = cv.resize(normalized, (w, h), interpolation=cv.INTER_AREA)
    ok, jpeg = cv.imencode(".jpg", resized, [cv.IMWRITE_JPEG_QUALITY, 96])
    if not ok:
        raise ValueError(f"{name} could not be encoded.")
    origin = -r.T @ t
    pose = [
        k[0, 0] * w / width, k[1, 1] * h / height,
        (k[0, 2] + 0.5) * w / width - 0.5, (k[1, 2] + 0.5) * h / height - 0.5,
        *origin, *r.flatten(),
    ]
    return {
        "name": name, "pose": pose, "width": w, "height": h,
        "src": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii"),
    }


def main(source, destination, budget, edge):
    if not 100 <= budget <= 60000 or not 192 <= edge <= 1152:
        raise ValueError("Use 100–60,000 seed points and a photo edge between 192 and 1,152 pixels.")
    surfaces = house(np.random.default_rng(42))
    poses = list(cameras(surfaces))
    ordered = [i for i in range(len(poses)) if i not in HOLDOUT] + list(HOLDOUT)
    with ZipFile(source) as archive:
        views = [make_view(archive, surfaces, index, poses[index], edge) for index in ordered]
    value = {"format": "sitefold-training", "version": 1, "views": views, "points": points(surfaces, budget)}
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(value, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(f"{destination}: {len(views)} calibrated JPEGs, {len(value['points'])} seeds, {len(HOLDOUT)} held-out views")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--points", type=int, default=12000)
    parser.add_argument("--edge", type=int, default=640)
    args = parser.parse_args()
    main(args.archive, args.output, args.points, args.edge)
