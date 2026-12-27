"""Fit an arbitrary SfM similarity to the outside of a Sitefold survey.

The source is right-handed with OpenCV camera axes. The destination is
right-handed in metres, with floor-plan (x, y) on Three.js (x, z).
"""

from itertools import combinations
import re

import cv2
import numpy as np
from scipy.spatial import cKDTree


def _unit(a):
    return a / max(np.linalg.norm(a), 1e-12)


def _camera_up(views):
    # For level or pitched photographs, world up is perpendicular to each
    # camera's right vector. A roll-resistant fit avoids bias from a drone
    # looking down or photographers clustering on one side of the building.
    rotations = np.array([v["R"] for v in views], dtype=float)
    up = _unit(-np.median(rotations[:, 1], axis=0))
    right = rotations[:, 0]
    for _ in range(4):
        weights = 1 / (0.03 + (right @ up) ** 2)
        vals, vecs = np.linalg.eigh((right.T * weights) @ right)
        if vals[1] < 0.08 * weights.sum() or vals[0] > vals[1] * 0.4:
            break
        normal = vecs[:, 0]
        if abs(normal @ up) < 0.65:
            break
        up = normal if normal @ up > 0 else -normal
    return up


def _planes(points, rng):
    """Peel off well-supported planes. Thresholds use the robust scene radius."""
    minimum = max(25, int(len(points) * 0.012))
    rest = points
    planes = []
    for _ in range(18):
        if len(rest) < minimum:
            break
        sample = rest[rng.choice(len(rest), min(2500, len(rest)), replace=False)]
        a, b, c = rest[rng.integers(len(rest), size=(3, 1500))]
        axes = np.cross(b - a, c - a)
        norms = np.linalg.norm(axes, axis=1)
        axes /= np.maximum(norms[:, None], 1e-12)
        offsets = (a * axes).sum(axis=1)
        # Work in small batches to avoid a full points x hypotheses matrix.
        best = -1
        for start in range(0, len(axes), 100):
            sl = slice(start, start + 100)
            dist = np.einsum("ij,kj->ik", sample, axes[sl]) - offsets[sl]
            counts = (np.abs(dist) < 0.009).sum(axis=0) * (norms[sl] > 0.002)
            i = int(counts.argmax())
            if counts[i] > best:
                best = counts[i]
                normal, offset = axes[start + i], offsets[start + i]
        for tol in (0.013, 0.01, 0.008, 0.008):
            keep = np.abs(rest @ normal - offset) < tol
            group = rest[keep]
            if len(group) < minimum:
                break
            centre = group.mean(axis=0)
            q = group - centre
            vals, vectors = np.linalg.eigh((q.T @ q) / len(q))
            normal = vectors[:, 0]
            offset = np.median(group @ normal)
        if len(group) < minimum:
            break
        rest = rest[~keep]
        if vals[1] > 0.0007:
            planes.append((normal, group))
    return planes


def _frame(planes, up):
    # Require perpendicular wall families. A single flat facade cannot
    # distinguish scale, depth, clutter or the unseen back wall reliably.
    walls = [(n, p) for n, p in planes if abs(n @ up) < 0.35]
    score = 0
    for (a, _), (b, _) in combinations(walls, 2):
        if abs(a @ b) > 0.18:
            continue
        x = sum(len(p) for n, p in walls if abs(a @ n) > 0.992)
        z = sum(len(p) for n, p in walls if abs(b @ n) > 0.992)
        if x * z > score:
            score, first, second = x * z, a, b
    if not score:
        raise ValueError("No crossing wall planes found. Include oblique views of adjacent sides.")

    def mean_normal(axis):
        return _unit(sum(len(p) * np.sign(n @ axis) * n for n, p in walls if abs(n @ axis) > 0.992))

    x, z = mean_normal(first), mean_normal(second)
    if np.cross(z, x) @ up < 0:
        z = -z
    vertical = _unit(np.cross(z, x))
    x = _unit(x + np.cross(vertical, z))
    z = np.cross(x, vertical)
    return np.array([x, vertical, z])


def _supports(planes, axes):
    # Multiple strips of a textured facade may have been fitted separately.
    # Consolidating the strips prevents tiny baselines from setting the scale.
    offsets = []
    groups = []
    for axis in axes:
        levels = []
        for n, points in planes:
            if abs(n @ axis) < 0.992:
                continue
            centre = np.median(points @ axis)
            if not any(abs(centre - d) < 0.025 for d in levels):
                levels.append(centre)
            groups.append(points)
        offsets.append(sorted(levels[:6]))
    return offsets, np.concatenate(groups)


def _plan(floors):
    levels = []
    base = 0
    c = s = 0
    for floor in floors:
        if not floor["rooms"]:
            base += 2.7
            continue
        outlines = []
        openings = []
        height = max(float(r["height"]) for r in floor["rooms"])
        if not np.isfinite(height) or height <= 0:
            raise ValueError("Check storey heights before aligning the photos.")
        for room in floor["rooms"]:
            pts = np.array([[p["x"], p["y"]] for p in room["points"]], dtype=float)
            if len(pts) < 3 or not np.isfinite(pts).all():
                raise ValueError("The surveyed room has an invalid outline.")
            outlines.append(pts)
            edges = np.roll(pts, -1, axis=0) - pts
            lengths = np.linalg.norm(edges, axis=1)
            angles = 4 * np.arctan2(edges[:, 1], edges[:, 0])
            c += np.cos(angles) @ lengths
            s += np.sin(angles) @ lengths
            for opening in room.get("openings", []):
                i = opening["edge"]
                width, t = float(opening["width"]), float(opening["t"])
                if type(i) is not int or not 0 <= i < len(pts) or not 0 <= t <= 1:
                    raise ValueError("The survey has an opening outside its wall.")
                if not 0 < width <= lengths[i] + 0.01:
                    raise ValueError("Check the measured width of each opening.")
                midpoint = pts[i] + edges[i] * t
                axis = _unit(edges[i])
                openings.append((midpoint, axis, width, opening["type"] == "door"))
        levels.append((base, base + height, outlines, openings))
        base += height
    if not levels:
        raise ValueError("A measured floor is required to set the exterior scale.")
    # Use the same convention as the 2D editor. Local +Z faces the entrance.
    theta = np.arctan2(s, c) / 4
    x = np.array([np.cos(theta), np.sin(theta)])
    z = np.array([-x[1], x[0]])
    basis = np.array([x, z])
    ground = np.concatenate(levels[0][2]) @ basis.T
    sides = np.zeros(4)
    for midpoint, axis, width, door in levels[0][3]:
        if door:
            p = midpoint @ basis.T
            a, b = p - ground.min(axis=0), ground.max(axis=0) - p
            sides += width * (np.array([b[1], b[0], a[1], a[0]]) < 0.16)
    front = sides.argmax()
    x, z = [(x, z), (-z, x), (-x, -z), (z, -x)][front]
    basis = np.array([x, z])
    pts = np.concatenate([p for _, _, polys, _ in levels for p in polys]) @ basis.T
    size = np.ptp(pts, axis=0)
    if min(size) < 0.3:
        raise ValueError("The surveyed footprint is too narrow to align.")
    centre = pts.min(axis=0) + size / 2
    # Rasterise each storey's room union independently, removing internal
    # partitions and splitting shared walls at T junctions. Keep courtyards.
    outlines, targets = [], []
    step = max(0.012, size.max() / 900)
    shape = np.ceil((size + 1) / step).astype(int) + 1
    origin = centre - size / 2 - 0.5
    for low, high, polygons, openings in levels:
        mask = np.zeros(tuple(shape[::-1]), np.uint8)

        def pixel(p):
            return np.rint((p @ basis.T - origin) / step).astype(np.int32)

        for polygon in polygons:
            cv2.fillPoly(mask, [pixel(polygon)], 1)
        boundary = mask - cv2.erode(mask, np.ones((3, 3), np.uint8))
        points = np.argwhere(boundary)[:, ::-1] * step + origin - centre
        outlines.append((low, high, cKDTree(points)))
        for mid, axis, width, door in openings:
            normal = np.array([-axis[1], axis[0]])
            if mask[tuple(pixel(mid + 0.15 * normal)[::-1])]:
                normal = -normal
            if mask[tuple(pixel(mid + 0.15 * normal)[::-1])]:
                continue
            start = low + (0 if door else 0.84)
            top = min(high, low + (2.1 if door else 2.04))
            ends = np.array([mid - axis * width / 2, mid + axis * width / 2])
            u, v = ends @ basis.T - centre
            targets.append((np.array([[*u, start], [*u, top], [*v, top], [*v, start]])[:, [0, 2, 1]],
                            normal @ basis.T))
    return basis, centre, size, outlines, targets


def _boxes(xs, zs, size):
    """Propose uniform scale from separated walls, never per-axis stretch."""
    w, d = size
    xp = [(a, b) for a, b in combinations(xs, 2) if b - a > 0.05]
    zp = [(a, b) for a, b in combinations(zs, 2) if b - a > 0.05]
    for a, b in xp:
        for c, e in zp:
            widths = np.array([b - a, e - c])
            scale = (size @ widths) / (widths @ widths)
            mismatch = np.max(np.abs(scale * widths / size - 1))
            if mismatch < 0.2:
                yield scale, np.array([a + b, c + e]) / 2, mismatch, False
    if not xp:
        for a in xs:
            for c, e in zp:
                scale = d / (e - c)
                for side in (-1, 1):
                    yield scale, np.array([a + side * w / (2 * scale), (c + e) / 2]), 0.07, True
    if not zp:
        for c in zs:
            for a, b in xp:
                scale = w / (b - a)
                for side in (-1, 1):
                    yield scale, np.array([(a + b) / 2, c + side * d / (2 * scale)]), 0.07, True


def _fit(axes, planes, size, outlines):
    offsets, walls = _supports(planes, axes[[0, 2]])
    if len(walls) > 8000:
        walls = walls[np.linspace(0, len(walls) - 1, 8000, dtype=int)]
    data = walls @ axes.T
    ground = [np.median(points @ axes[1]) for n, points in planes if abs(n @ axes[1]) > 0.993]
    height = outlines[-1][1] - outlines[0][0]
    best = None
    for scale, centre, mismatch, partial in _boxes(*offsets, size):
        xz = (data[:, [0, 2]] - centre) * scale
        near = np.all(np.abs(xz) < size / 2 + 0.25, axis=1)
        if near.sum() < len(data) * 0.4:
            continue
        y = data[:, 1] * scale
        low = np.percentile(y[near], 2)
        zero = next((h * scale for h in ground
                     if low - 0.24 * height < h * scale < low + 0.05 * height), None)
        inferred = zero is None
        if inferred:
            zero = np.percentile(y[near], 0.75) - 0.012 * height
        shift = np.array([-centre[0] * scale, outlines[0][0] - zero, -centre[1] * scale])
        y = y + shift[1]
        inliers, coverage = [], []
        tol = np.clip(size.max() * 0.012, 0.09, 0.28)
        for low, high, tree in outlines:
            active = (y >= low - 0.04) & (y < high + 0.04) & near
            if np.count_nonzero(active) < 12:
                coverage.append(0)
                continue
            sample = xz[active]
            distances = tree.query(sample, distance_upper_bound=tol * 2)[0]
            inliers.extend(distances[distances < tol * 2])
            # This reverse check prevents a fit to one cropped facade from
            # competing with a well-covered building.
            visible = cKDTree(sample).query(tree.data[::4], distance_upper_bound=tol * 2)[0]
            coverage.append(np.isfinite(visible).mean())
        if len(inliers) < 30:
            continue
        quality = np.exp(-0.5 * (np.asarray(inliers) / tol) ** 2).sum() / len(data)
        score = 0.62 * quality + 0.27 * np.mean(coverage) + 0.11 * np.exp(-((mismatch / 0.05) ** 2))
        if best is None or score > best["score"]:
            best = dict(scale=scale, shift=shift, score=score, residual=np.median(inliers),
                        inferred=inferred, partial=partial, coverage=np.mean(coverage))
    return best


def _window_level(matrix, views, targets):
    """Refine the base from paired sill and lintel edges if ground is absent."""
    windows = [(box, n) for box, n in targets if box[1, 1] - box[0, 1] < 1.7]
    if len(windows) < 2:
        return None
    samples = np.linspace(-0.45, 0.45, 61)
    q = np.linspace(0.08, 0.92, 12)
    support = []
    inv = np.linalg.inv(matrix)
    for v in views[::max(1, len(views) // 20)]:
        if v.get("rgb") is None or "K" not in v:
            continue
        r = np.asarray(v["R"])
        t = np.asarray(v["t"]).reshape(3)
        cam = matrix[:3, :3] @ (-r.T @ t) + matrix[:3, 3]
        boxes = [b for b, n in windows if _unit(cam[[0, 2]] - b.mean(0)[[0, 2]]) @ n > 0.6]
        if not boxes:
            continue
        projection = v["K"] @ np.column_stack((r, t)) @ inv
        # Indexed by window, sill/lintel, height hypothesis, sample along edge.
        boxes = np.asarray(boxes[:48])
        left, right = boxes[:, [0, 1]], boxes[:, [3, 2]]
        row = left[:, :, None] + (right - left)[:, :, None] * q[:, None]
        pix = row @ projection[:, :3].T + projection[:, 3]
        pix = pix[:, :, None] - samples[:, None, None] * projection[:, 1]
        h, w = v["rgb"].shape[:2]
        uv = pix[..., :2] / np.maximum(pix[..., 2:], 1e-8)
        valid = np.all((uv > 3) & (uv < [w - 4, h - 4]), axis=(1, 2, 3, 4))
        if not valid.any():
            continue
        pix = pix[valid]

        def sample(sign):
            p = pix + sign * 0.028 * projection[:, 1]
            xy = np.rint(p[..., :2] / p[..., 2:]).astype(int)
            x, y = np.clip(xy, 0, [w - 1, h - 1]).transpose(4, 0, 1, 2, 3)
            return v["rgb"][y, x, :3].astype(float)

        contrast = np.abs(sample(1) - sample(-1)).mean(axis=-1)
        support.append(np.minimum(contrast / 75, 1).mean(axis=-1))
    if len(support) < 3:
        return None
    profile = np.concatenate(support).mean(axis=0)
    # Trim around windows can project just beyond the two measured edges.
    # Average opposite shifts to avoid preferring one side of the trim.
    response = np.stack([np.roll(profile[0], k) + np.roll(profile[1], -k)
                         for k in range(-4, 5)]).max(axis=0) / 2
    response = np.convolve(response, [0.25, 0.5, 0.25], "same")
    response[:4] = response[-4:] = 0
    peak = np.argmax(response)
    other = response[np.abs(samples - samples[peak]) > 0.14]
    if response[peak] < max(0.16, np.median(response) + 0.09, other.max() + 0.04):
        return None
    return samples[peak]


def _image_support(view, cam, matrix, targets):
    """Sample gradient support around reprojected jambs and lintels."""
    rgb = view.get("rgb")
    if rgb is None or "K" not in view or not targets:
        return None
    visible = [box for box, normal in targets if
               _unit(cam[[0, 2]] - box.mean(axis=0)[[0, 2]]) @ normal > 0.55]
    if not visible:
        return None
    projection = view["K"] @ np.column_stack((view["R"], view["t"])) @ np.linalg.inv(matrix)
    corners = np.array(visible[:80]) @ projection[:, :3].T + projection[:, 3]
    corners = corners[(corners[:, :, 2] > 0.0).all(axis=1)]
    if not len(corners):
        return None
    pts = corners[:, :, :2] / corners[:, :, 2:]
    h, w = rgb.shape[:2]
    pts = pts[((pts > 3) & (pts < [w - 4, h - 4])).all(axis=(1, 2))]
    if not len(pts):
        return None
    start, end = pts[:, :3], pts[:, 1:]
    delta = (end - start).reshape(-1, 2)
    length = np.linalg.norm(delta, axis=1)
    if np.max(length) < 10:
        return None
    mid = start.reshape(-1, 1, 2) + delta[:, None, :] * np.linspace(0.1, 0.9, 12)[None, :, None]
    normal = np.column_stack((delta[:, 1], -delta[:, 0])) / np.maximum(length[:, None], 1)
    jitter = np.clip(length * 0.05, 1.0, 7.0)
    offset = np.linspace(-1, 1, 7)[:, None] * jitter[None, :]
    lines = mid[None, :, :, :] + offset[:, :, None, None] * normal[None, :, None, :]

    def pixels(sign):
        xy = np.rint(lines + sign * normal[None, :, None, :]).astype(int)
        xy = np.clip(xy, 0, [w - 1, h - 1])
        return rgb[xy[..., 1], xy[..., 0], :3].astype(float)

    contrast = np.abs(pixels(1.5) - pixels(-1.5)).mean(axis=-1)
    return np.minimum(contrast / 65, 1).mean(axis=-1).max(axis=0)[length > 8].mean()


def _orientation(matrix, views, targets):
    directions = {"front": (0, 1), "back": (0, -1), "rear": (0, -1), "left": (-1, 0), "right": (1, 0)}
    names, edges = [], []
    for i, v in enumerate(views):
        position = -np.asarray(v["R"]).T @ np.asarray(v["t"]).reshape(3)
        cam = matrix[:3, :3] @ position + matrix[:3, 3]
        tokens = set(re.split("[^a-z]+", v.get("name", "").lower())) & directions.keys()
        if len(tokens) == 1:
            names.append(_unit(cam[[0, 2]]) @ directions[tokens.pop()])
        if i % max(1, len(views) // 24) == 0:
            evidence = _image_support(v, cam, matrix, targets)
            if evidence is not None:
                edges.append(evidence)
    # Similar-looking side elevations can agree in both orientations. Weight
    # the less certain quarter of views to retain a distinctive entrance.
    edge_score = 0
    if len(edges) >= 3:
        edge_score = 0.20 * np.percentile(edges, 25) + 0.14 * np.median(edges)
    return (0.12 * np.mean(names) if names else 0) + edge_score


def register(points, views, floors, log=print):
    """Return a metric 4x4 transform, wall residual, fit score and competing poses.

    Alternatives exclude the primary pose. A square plan can leave all four
    bearings plausible. The confidence is a review heuristic, not a probability.
    """
    points = np.asarray(points, dtype=float)
    if points.ndim != 2 or points.shape[1] != 3 or len(views) < 2:
        raise ValueError("Registration requires 3D points and at least two calibrated cameras.")
    points = points[np.isfinite(points).all(axis=1)]
    if len(points) < 100:
        raise ValueError("Too few reconstructed points. Add closer overlapping photos of the walls.")
    basis, centre, size, outlines, targets = _plan(floors)
    origin = np.median(points, axis=0)
    radius = np.percentile(np.linalg.norm(points - origin, axis=1), 60)
    if radius < 1e-10:
        raise ValueError("The reconstructed scene has no measurable extent.")
    points = (points - origin) / radius
    points = points[np.linalg.norm(points, axis=1) < 4]
    rng = np.random.default_rng(38)
    if len(points) > 30000:
        points = points[rng.choice(len(points), 30000, replace=False)]
    planes = _planes(points, rng)
    frame = _frame(planes, _camera_up(views))
    plan = np.eye(4)
    plan[np.ix_([0, 2], [0, 2])] = basis.T
    plan[[0, 2], 3] = centre @ basis
    candidates = []
    for _ in range(4):
        fit = _fit(frame, planes, size, outlines)
        if fit is not None:
            local = np.eye(4)
            local[:3, :3] = frame * fit["scale"] / radius
            local[:3, 3] = fit["shift"] - local[:3, :3] @ origin
            fit["vertical"] = None
            if fit["inferred"]:
                fit["vertical"] = _window_level(local, views, targets)
                if fit["vertical"] is not None:
                    local[1, 3] += fit["vertical"]
            fit["rank"] = fit["score"] + _orientation(local, views, targets)
            fit["matrix"] = plan @ local
            candidates.append(fit)
        frame = np.array([frame[2], frame[1], -frame[0]])
    candidates = [c for c in candidates if c["score"] >= 0.31 and c["coverage"] >= 0.22]
    candidates.sort(key=lambda c: c["rank"], reverse=True)
    if not candidates:
        raise ValueError("No reliable match to the floor plan. Check the survey and capture all sides.")
    best = candidates[0]
    ambiguous = [c["matrix"] for c in candidates[1:] if best["rank"] - c["rank"] < 0.05]
    warnings = []
    confidence = min(1.0, best["score"])
    if ambiguous:
        warnings.append("Multiple orientations fit the survey. Check the entrance and choose the correct view.")
        confidence *= 0.7
    if best["vertical"] is not None:
        warnings.append("Ground was not visible. Check floor level inferred from window heights.")
        confidence *= 0.95
    elif best["inferred"]:
        warnings.append("Ground level estimated from the bottom of the visible walls. Check vertical alignment.")
        confidence *= 0.90
    if best["partial"] or best["coverage"] < 0.65:
        warnings.append("Limited wall coverage. Verify scale against opposing sides of the building.")
        confidence *= 0.8
    if best["residual"] > 0.10:
        warnings.append("The wall fit differs by more than 10 cm. Check the measured interior.")
    log(f"Detected {len(planes)} planes, median wall residual {best['residual']:.3f} m.")
    return dict(matrix=best["matrix"], residual=float(best["residual"]), confidence=float(confidence),
                warnings=warnings, alternatives=ambiguous)
