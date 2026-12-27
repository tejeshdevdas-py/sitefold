"""Generate a known, unposed multi-view test scene. Run from the repository root.

    python photogrammetry/example.py /path/to/empty/example

Requires Node, NumPy and OpenCV. Pass only photos/ and floors.json to the
reconstructor. truth.json contains withheld camera poses and surface bounds.
The images are procedurally rendered, not observations of a real property.
"""

import argparse
import json
import subprocess
from pathlib import Path

import cv2 as cv
import numpy as np


def interior():
    # Use the same furnished two-storey plan, with glazed doors to the balcony.
    code = """
        import { alderHouse } from './src/exteriorExample.js'
        import { readProject } from './src/model.js'
        const plan = alderHouse()
        plan.name = 'Rowan House'
        plan.estimate.issued = '2026-12-27'
        plan.floors[1].rooms[3].openings[0].type = 'door'
        let next = 0
        const stable = JSON.parse(JSON.stringify(plan, (k,v) =>
          k === 'id' ? 'rowan-' + ++next : v))
        readProject(stable)
        console.log(JSON.stringify({sitefold: 1, project: stable}))
    """
    return json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", code],
        cwd=Path(__file__).resolve().parents[1],
    ))


def grain(rng, image, amount):
    h, w = image.shape[:2]
    light = np.zeros((h, w), np.float32)
    for cell, strength in [(1, 0.6), (4, 0.65), (13, 0.6), (34, 0.4)]:
        noise = rng.normal(0, strength * amount, (h // cell + 1, w // cell + 1))
        light += cv.resize(noise, (w, h), interpolation=cv.INTER_CUBIC)
    return np.clip(image + light[:, :, None], 0, 255).astype(np.uint8)


def masonry(rng, w, h, tile=False):
    # Weathering at several spatial frequencies gives each stone a distinct
    # appearance while preserving repeatable features in neighbouring views.
    w, h = round(w * 144), round(h * 144)
    image = np.full((h, w, 3), (35, 40, 42) if tile else (203, 191, 170), np.uint8)
    base = np.array([69, 84, 94] if tile else [175, 102, 69])
    step = 37 if tile else 17
    for row, y in enumerate(range(0, h, step)):
        x = -(row % 2) * 22
        while x < w:
            length = int(rng.integers(30, 75 if tile else 55))
            tone = base + rng.normal(0, 19) + rng.normal(0, 6, 3)
            shade = np.clip(tone, 5, 245).astype(int).tolist()
            cv.rectangle(image, (x, y), (x + length - 3, y + step - 3), shade, -1)
            if tile:
                cv.line(image, (x, y), (x + length - 3, y), (114, 132, 143), 2)
            x += length
    return grain(rng, image, 16)


def joinery(rng, width, door=False):
    h, w = (324 if door else 206), int(150 * width)
    img = np.full((h, w, 3), (227, 222, 203), np.uint8)
    cv.rectangle(img, (7, 7), (w - 7, h - 7), (36, 45, 50), -1)
    if door:
        for x in range(14, w - 20, 20):
            wood = (148 + int(rng.integers(-15, 15)), 88, 47)
            cv.rectangle(img, (x, 14), (min(x + 17, w - 14), h - 11), wood, -1)
        cv.rectangle(img, (32, 30), (w - 32, 110), (33, 54, 66), -1)
        cv.circle(img, (w - 35, h // 2), 8, (239, 211, 131), -1)
    else:
        glass = grain(rng, np.full_like(img, (65, 87, 100)), 15)
        glass[: h // 4] = np.clip(glass[: h // 4].astype(float) + 35, 0, 255)
        img[16:-16, 16:-16] = glass[16:-16, 16:-16]
        for x in np.linspace(0, w, max(3, round(width * 2)))[1:-1]:
            cv.line(img, (int(x), 11), (int(x), h - 11), (35, 42, 44), 9)
        cv.line(img, (11, h // 3), (w - 11, h // 3), (37, 45, 46), 7)
    return grain(rng, img, 7)


def house(rng):
    surfaces = []

    def patch(a, b, d, texture=None, *, tile=False, triangle=False):
        a = np.array(a, dtype=float)
        u, v = b - a, d - a
        if texture is None:
            texture = masonry(rng, np.linalg.norm(u), np.linalg.norm(v), tile)
        elif isinstance(texture, tuple):
            texture = np.full((8, 8, 3), texture, np.uint8)
        corners = [a, a + u, a + v] if triangle else [a, a + u, a + u + v, a + v]
        surfaces.append((np.array(corners), texture, np.column_stack((u, v, a))))

    def box(a, b, tint):
        a, b = np.array(a), np.array(b)
        edges = np.diag(b - a)
        for i, factor in enumerate((0.82, 1.08, 1)):
            u, v = edges[(i + 1) % 3], edges[(i + 2) % 3]
            color = tuple(int(c * factor) for c in tint)
            patch(a, a + u, a + v, color)
            patch(b, b - u, b - v, color)

    cream = (219, 211, 189)
    slate = (50, 59, 66)
    for z, sign in ((0, -1), (8, 1)):
        patch([0, 5.6, z], [12.8, 5.6, z], [0, 0, z])
        for level in range(2):
            for x in [2.62, 6.4, 10.18]:
                door = z == 8 and ((level == 0 and x == 6.4) or (level == 1 and x == 10.18))
                half = 1.33 if z == 8 and not level else 0.765
                if door and not level:
                    half = 0.63
                h = 2.8 * level
                base, top, out = h + (0 if door else 0.81), h + 2.13, z + 0.025 * sign
                patch([x-half, top, out], [x+half, top, out], [x-half, base, out],
                      joinery(rng, 2 * half, door))
                box([x-half-0.09, base-0.065, z], [x+half+0.09, base, z+0.13*sign], cream)
        box([0, 0, z], [12.8, 0.18, z + sign * 0.04], slate)
        # Two main pitches, extended to the eaves with a 0.24 m overhang.
        patch([-0.25, 8.4, 4], [13.05, 8.4, 4], [-0.25, 5.432, z + sign * 0.24], tile=True)
        box([-0.25, 5.32, z+sign*0.24], [13.05, 5.44, z+sign*0.21], slate)

    for x, sign in [(0, -1), (12.8, 1)]:
        patch([x, 5.6, 0], [x, 5.6, 8], [x, 0, 0])
        patch([x, 5.6, 0], [x, 5.6, 8], [x, 8.4, 4], triangle=True)
        for h in [0, 2.8]:
            for z in [2.22, 5.78]:
                out = x + sign * 0.025
                patch([out, h+2.13, z-0.73], [out, h+2.13, z+0.73], [out, h+0.81, z-0.73],
                      joinery(rng, 1.46))
                box([x, h+0.745, z-0.83], [x+sign*0.13, h+0.81, z+0.83], cream)
        box([x, 0, 0], [x+sign*0.04, 0.18, 8], slate)

    # Intersecting pitches are deliberately allowed to cross. The depth
    # buffer resolves valleys in each view without a reference mesh.
    patch([0, 5.6, 8], [5.24, 5.6, 8], [2.62, 8.15, 8], triangle=True)
    patch([2.07, 6.99, 8.02], [3.17, 6.99, 8.02], [2.07, 5.98, 8.02], joinery(rng, 1.1))
    for x in [-0.18, 5.42]:
        patch([2.62, 8.15, 4.25], [2.62, 8.15, 8.39], [x, 5.425, 4.25], tile=True)

    # Gabled dormer on the front slope.
    patch([5.95, 7.24, 7.45], [7.85, 7.24, 7.45], [5.95, 5.94, 7.45])
    patch([5.95, 7.24, 7.45], [7.85, 7.24, 7.45], [6.9, 7.97, 7.45], triangle=True)
    patch([6.31, 7.12, 7.47], [7.49, 7.12, 7.47], [6.31, 6.18, 7.47], joinery(rng, 1.18))
    for x, edge in [(5.95, 5.81), (7.85, 7.99)]:
        patch([x, 7.24, 7.45], [x, 7.24, 5.59], [x, 5.94, 7.45])
        patch([6.9, 7.97, 4.54], [6.9, 7.97, 7.63], [edge, 7.13, 4.54], tile=True)

    # Solid cantilevered balcony with timber cladding and an open railing.
    box([8.25, 2.55, 8], [12.11, 2.8, 9.72], cream)
    box([8.25, 2.8, 9.6], [12.11, 3.46, 9.72], slate)
    for x in [8.25, 11.99]:
        box([x, 2.8, 8], [x+0.12, 3.46, 9.72], slate)
        box([x, 3.84, 8], [x+0.12, 3.93, 9.72], slate)
    for x in np.linspace(8.27, 12.02, 25):
        tint = (int(rng.integers(135, 195)), int(rng.integers(70, 127)), 53)
        box([x, 2.62, 9.72], [x+0.08, 3.45, 9.77], tint)
    for x in np.linspace(8.25, 12.02, 5):
        box([x, 3.46, 9.63], [x+0.09, 3.85, 9.72], slate)
    box([8.25, 3.84, 9.59], [12.11, 3.93, 9.73], slate)
    return surfaces


def cameras(surfaces):
    w, h = 1152, 900
    k = np.array([[1310, 0, w / 2], [0, 1310, h / 2], [0, 0, 1]])
    vertices = np.concatenate([corners for corners, _, _ in surfaces])
    target = np.array([6.4, 4.05, 4])
    for ring in range(2):
        for i in range(20):
            angle = 2 * np.pi * (i + 0.38 * ring) / 20
            pitch = np.deg2rad(1 + ring * 31 + 2 * np.sin(angle * 3))
            right = np.array([np.cos(angle), 0, -np.sin(angle)])
            forward = -np.array([np.sin(angle)*np.cos(pitch), np.sin(pitch),
                                 np.cos(angle)*np.cos(pitch)])
            r = np.stack((right, np.cross(forward, right), forward))
            local = (vertices - target) @ r.T
            bounds = np.abs(local[:, :2]) * 1310 / np.array([w * 0.44, h * 0.44])
            distance = np.max(bounds - local[:, 2, None])
            t = -r @ (target - forward * distance)
            yield k, r, t, w, h


def render(surfaces, k, r, t, w, h):
    depth = np.zeros((h, w), np.float32)
    image = np.full((h, w, 3), (196, 209, 218), np.uint8)
    horizon = int(k[1, 2] - k[1, 1] * r[2, 1] / r[1, 1])
    image[max(0, horizon):] = (148, 157, 125)
    for corners, texture, axes in surfaces:
        pix = (corners @ r.T + t) @ k.T
        xy = pix[:, :2] / pix[:, 2, None]
        lo = np.floor(xy.min(axis=0)).astype(int)
        x, y = lo
        width, height = np.ceil(xy.max(axis=0)).astype(int) - lo + 1
        mat = r @ axes
        mat[:, 2] += t
        proj = k @ mat
        proj[:2] -= lo[:, None] * proj[2]
        if abs(np.linalg.det(proj)) < 1e-5:
            continue
        # Inverse camera Z is affine on the image of a plane.
        a, b, c = np.linalg.inv(proj)[2]
        yp, xp = np.ogrid[:height, :width]
        inv_z = (a * xp + b * yp + c).astype(np.float32)
        mask = np.zeros((height, width), np.uint8)
        cv.fillConvexPoly(mask, np.rint((xy - lo) * 16).astype(np.int32), 1, shift=4)
        region = np.s_[y:y+height, x:x+width]
        visible = (mask > 0) & (inv_z > depth[region])
        if not visible.any():
            continue
        proj[:, 0] /= texture.shape[1] - 1
        proj[:, 1] /= texture.shape[0] - 1
        warped = cv.warpPerspective(texture, proj, (width, height), borderMode=cv.BORDER_REPLICATE)
        image[region][visible] = warped[visible]
        depth[region][visible] = inv_z[visible]
    return cv.GaussianBlur(image, (3, 3), 0.62)


def main(out):
    path = out / "photos"
    path.mkdir(parents=True, exist_ok=True)
    plan = interior()
    (out / "floors.json").write_text(json.dumps(plan["project"]["floors"]), encoding="utf-8")
    (out / "Rowan-House.sitefold").write_text(json.dumps(plan), encoding="utf-8")
    surfaces = house(np.random.default_rng(42))
    views = []
    for i, (k, r, t, w, h) in enumerate(cameras(surfaces)):
        name = f"IMG_{i+1:04d}.jpg"
        image = render(surfaces, k, r, t, w, h)
        ok, data = cv.imencode(".jpg", image[:, :, ::-1], [cv.IMWRITE_JPEG_QUALITY, 95])
        if not ok:
            raise RuntimeError(f"Could not encode {name}")
        (path / name).write_bytes(data.tobytes())
        views.append(dict(name=name, K=k.tolist(), R=r.tolist(), t=t.tolist(), width=w, height=h))
        print(name, flush=True)
    truth = {
        "convention": "metres, +Y up, +Z front, camera coordinates = R @ xyz + t, +Z forward",
        "bounds": {
            "walls": [[0, 0, 0], [12.8, 5.6, 8]],
            "ridge": [[-0.25, 8.4, 4], [13.05, 8.4, 4]],
            "cross_gable": [[-0.18, 5.425, 4.25], [5.42, 8.15, 8.39]],
            "dormer": [[5.81, 5.94, 4.54], [7.99, 7.97, 7.63]],
            "balcony": [[8.25, 2.55, 8], [12.11, 3.93, 9.77]],
        },
        "views": views,
    }
    (out / "truth.json").write_text(json.dumps(truth, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    main(parser.parse_args().out)
