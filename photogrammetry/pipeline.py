"""Reconstruct in arbitrary SfM units, then fuse in the measured plan frame."""
from base64 import b64encode
import numpy as np

from . import multiview
from .fusion import Volume, bounds, metric_camera, wall_clearance
from .register import register
from .texture import bake


def pack(values, dtype):
    return b64encode(np.asarray(values, dtype=dtype).tobytes()).decode("ascii")


def result(vertices, faces, points, views, cameras, floors, registration, photos, step, log):
    log(f"Baking texture atlas for {len(faces):,} triangles")
    uv, atlas = bake(vertices, faces, views, cameras, step)
    vertices = wall_clearance(vertices, floors, step)
    inverse = np.linalg.inv(registration["matrix"])
    relative = [(m @ inverse).ravel().tolist() for m in registration["alternatives"]]
    return dict(
        version=2, bounds=bounds(floors), positions=pack(vertices, "<f4"),
        indices=pack(faces, "<u4"), uv=pack(uv, "<u2"), atlas=atlas,
        warnings=registration["warnings"], alternatives=relative,
        matrix=np.eye(4).ravel().tolist(),
        stats=dict(photos=photos, cameras=len(views), points=len(points),
                   voxel=float(step), residual=float(registration["residual"]),
                   confidence=float(registration["confidence"])),
    )


def fuse(points, views, floors, photos, depths, resolution="standard", log=print):
    registration = register(points, views, floors, log=log)
    cameras = [metric_camera(v, registration["matrix"]) for v in views]
    spacing = {"draft": 0.09, "standard": 0.055, "fine": 0.035}[resolution]
    volume = Volume(floors, spacing)
    if len(views) < photos:
        registration["warnings"].append(
            f"{photos - len(views)} photos could not be aligned. Check for missing surfaces.")
    sparse_depths = 0
    for i, depth in depths:
        if np.count_nonzero(depth) < 100:
            sparse_depths += 1
            continue
        volume.integrate(depth, cameras[i])
    if sparse_depths:
        registration["warnings"].append(
            f"{sparse_depths} registered views lacked reliable depth. Inspect coverage.")
    log(f"Extracting surface from {volume.frames} registered depth maps")
    vertices, faces = volume.extract()
    return result(vertices, faces, points, views, cameras, floors, registration,
                  photos, volume.step, log)


def run(paths, workdir, floors, resolution="standard", log=print):
    bounds(floors)
    if not 6 <= len(paths) <= 120:
        raise ValueError("Select 6 to 120 overlapping photos.")
    size = {"draft": 768, "standard": 1024, "fine": 1536}[resolution]
    points, views = multiview.reconstruct(paths, workdir, max_size=size, log=log)
    depths = multiview.depth_maps(points, views, log=log)
    return fuse(points, views, floors, len(paths), depths, resolution, log)
