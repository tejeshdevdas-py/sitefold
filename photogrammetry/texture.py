"""Visibility-aware texture baking from the recovered pinhole cameras."""
from base64 import b64encode

import cv2
import numpy as np
from scipy import sparse


def _project(xyz, camera):
    K, R, t, _ = camera
    uvz = (xyz @ R.T + t) @ K.T
    z = uvz[:, 2]
    return uvz[:, :2] / np.maximum(z[:, None], 1e-4), z


def _scores(vertices, faces, cameras, views, step):
    points = vertices[faces]
    centers = points.mean(1)
    normals = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
    normals /= np.maximum(1e-9, np.linalg.norm(normals, axis=1, keepdims=True))
    # Pool over the one-ring, reducing texture changes between adjacent facets.
    ring = sparse.csr_matrix((np.ones(faces.size, np.float32),
                              (faces.ravel(), np.repeat(np.arange(len(faces)), 3))),
                             (len(vertices), len(faces)))
    adjacent = ring.T @ sparse.diags(1 / np.maximum(1, ring.sum(axis=1).A.ravel())) @ ring
    scores = np.zeros((len(faces), len(views)), np.float32)
    for i, (view, cam) in enumerate(zip(views, cameras)):
        K, R, t, _ = cam
        h, w = view["rgb"].shape[:2]
        uv, z = _project(centers, cam)
        puv, pz = _project(vertices, cam)
        ok = (pz > 0) & (puv > 1).all(1) & (puv < [w - 2, h - 2]).all(1)
        if "mask" in view:
            x, y = np.rint(puv[ok]).astype(int).T
            ok[ok] = np.asarray(view["mask"][y, x], bool)
        valid = ok[faces].all(1) & (z > 0)
        if not valid.any():
            continue
        # A conservative z buffer at half resolution rejects rear-facing and
        # hidden facets, especially under overhangs and behind balconies.
        buffer = np.full((h // 2 + 1, w // 2 + 1), np.inf, np.float32)
        x, y = (uv[valid] / 2).astype(int).T
        np.minimum.at(buffer, (y, x), z[valid])
        vx, vy = (puv[ok] / 2).astype(int).T
        np.minimum.at(buffer, (vy, vx), pz[ok])
        nearest = cv2.erode(buffer, np.ones((5, 5), np.uint8))[y, x]
        rays = -R.T @ t - centers[valid]
        length = np.maximum(1e-4, np.linalg.norm(rays, axis=1))
        cosine = np.einsum("ij,ij->i", normals[valid], rays) / length
        projected = (np.maximum(cosine, 0) ** 2 + 0.003) * K[0, 0] / length
        projected[z[valid] > nearest + max(0.13, 3 * step)] *= 0.001
        score = np.zeros(len(faces), np.float32)
        score[valid] = projected
        scores[:, i] = (score + 2 * (adjacent @ score)) * (score > 0)
        scores[score < 0.1, i] *= 0.01
    return scores


def bake(vertices, faces, views, cameras, step, atlas_size=4096):
    scores = _scores(vertices, faces, cameras, views, step)
    # Select a compact set of cameras by marginal surface coverage. One
    # camera per triangle keeps hard edges crisp, even across UV seams.
    count = min(len(views), 16)
    best = np.zeros(len(faces), np.float32)
    selected = []
    for _ in range(count):
        gains = np.maximum(scores - best[:, None], 0).sum(axis=0)
        slot = int(np.argmax(gains))
        if gains[slot] <= 0:
            break
        selected.append(slot)
        best = np.maximum(best, scores[:, slot])
    if not selected:
        raise ValueError("No visible photographs cover this mesh. Check camera alignment.")
    assigned = np.argmax(scores[:, selected], axis=1)
    dim = int(np.ceil(np.sqrt(len(selected))))
    tile = atlas_size // dim
    atlas = np.full((atlas_size, atlas_size, 3), (190, 186, 178), np.uint8)
    uv = np.zeros((len(faces), 3, 2), np.float32)
    for slot, i in enumerate(selected):
        picked = (assigned == slot) & (best > 0)
        if not picked.any():
            continue
        image = views[i]["rgb"]
        h, w = image.shape[:2]
        xy, _ = _project(vertices, cameras[i])
        coords = xy[faces[picked]]
        low = np.maximum(0, np.floor(coords.min((0, 1))).astype(int) - 5)
        high = np.minimum([w, h], np.ceil(coords.max((0, 1))).astype(int) + 6)
        size = np.rint((high - low) * ((tile - 10) / (high - low).max())).astype(int)
        size = np.maximum(size, 1)
        crop = image[low[1]:high[1], low[0]:high[0]]
        patch = cv2.resize(crop, tuple(size), interpolation=cv2.INTER_LINEAR)
        local = (coords - low + 0.5) * size / (high - low)
        # Discard unreferenced areas instead of storing complete input photos.
        used = np.zeros(patch.shape[:2], np.uint8)
        for tri in np.int32(local):
            cv2.fillConvexPoly(used, tri, 255)
        used = cv2.dilate(used, np.ones((11, 11), np.uint8))
        x = slot % dim * tile + 5
        y = slot // dim * tile + 5
        dst = atlas[y:y + size[1], x:x + size[0]]
        cv2.copyTo(patch, used, dst)
        uv[picked] = (local + [x, y]) / atlas_size
    uv[:, :, 1] = 1 - uv[:, :, 1]
    ok, jpeg = cv2.imencode(".jpg", cv2.cvtColor(atlas, cv2.COLOR_RGB2BGR),
                            [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        raise ValueError("Could not encode the exterior texture.")
    return (np.uint16(np.rint(uv.clip(0, 1) * 65535)),
            "data:image/jpeg;base64," + b64encode(jpeg).decode("ascii"))
