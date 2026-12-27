"""Recover camera poses from unposed photographs and compute dense CPU stereo.

Coordinates are world to camera, x right, y down, z forward. A pixel at index
(u, v) has integer coordinates in K. Depth is camera z, never ray length.
"""

import os
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()


def _prepare(paths, folder, max_size):
    """Use anonymous image names, apply EXIF orientation once, keep lens groups."""
    groups, names, priors = {}, {}, {}
    for i, path in enumerate(paths):
        try:
            with Image.open(path) as src:
                if src.width * src.height > 85_000_000 or min(src.size) < 128:
                    raise ValueError("Use images at least 128 px across and at most 85 MP.")
                exif = src.getexif()
                lens = exif.get_ifd(0x8769) if 0x8769 in exif else {}
                equiv = float(lens.get(41989, exif.get(41989, 0)) or 0)
                focal = float(lens.get(37386, 0) or 0)
                img = ImageOps.exif_transpose(src)
                img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
                img = img.convert("RGB")
                key = (img.size, str(exif.get(272, "")), equiv, focal)
                group = groups.setdefault(key, len(groups))
                name = f"lens{group}/{i:05d}.png"
                target = folder / name
                target.parent.mkdir(exist_ok=True)
                img.save(target, compress_level=1)
                names[name] = Path(path).name
                if 10 <= equiv <= 250:
                    priors[name] = np.hypot(*img.size) * equiv / np.hypot(36, 24)
        except (OSError, ValueError, TypeError, Image.DecompressionBombError) as err:
            raise ValueError(f"Cannot prepare photo {i + 1}. Check its format and dimensions.") from err
    return names, priors


def _solve(folder, database, output, priors, log, *, draft):
    import pycolmap as pc

    threads = min(8, os.cpu_count() or 1)
    pc.set_random_seed(17)
    features = pc.FeatureExtractionOptions(num_threads=threads)
    # Draft skips the 2x input octave. Keep subpixel-scale features in the
    # standard and fine solves, especially for thin edges and distant facades.
    features.sift.first_octave = 0 if draft else -1
    features.sift.max_num_features = 3500 if draft else 5000
    log("Detecting SIFT features")
    pc.extract_features(
        database, folder, camera_mode=pc.CameraMode.PER_FOLDER,
        reader_options=pc.ImageReaderOptions(
            camera_model="SIMPLE_RADIAL", default_focal_length_factor=1.0,
        ),
        extraction_options=features, device=pc.Device.cpu,
    )
    if priors:
        with pc.Database.open(database) as db:
            for image in db.read_all_images():
                name = image.name.replace("\\", "/")
                if name in priors:
                    cam = db.read_camera(image.camera_id)
                    cam.focal_length = priors[name]
                    cam.has_prior_focal_length = True
                    db.update_camera(cam)
    log("Matching overlapping photographs and rejecting inconsistent features")
    verification = pc.TwoViewGeometryOptions()
    verification.ransac.random_seed = 17
    pc.match_exhaustive(
        database, matching_options=pc.FeatureMatchingOptions(num_threads=threads),
        verification_options=verification, device=pc.Device.cpu,
    )
    log("Estimating camera poses and refining the sparse reconstruction")
    options = pc.IncrementalPipelineOptions(
        min_model_size=3, num_threads=threads, random_seed=17,
        extract_colors=False, max_num_models=5,
    )
    options.mapper.init_min_num_inliers = 45
    options.mapper.init_min_tri_angle = 8.0
    options.mapper.filter_max_reproj_error = 3.0
    options.min_focal_length_ratio = 0.3
    options.max_focal_length_ratio = 6.0
    models = pc.incremental_mapping(database, folder, output, options=options)
    return max(models.values(), key=lambda m: (m.num_reg_images(), m.num_points3D()), default=None)


def _view(folder, image, tracks, names, max_size):
    cam = image.camera
    name = image.name.replace("\\", "/")
    with Image.open(folder / name) as im:
        rgb = np.asarray(im.convert("RGB"))
    # COLMAP uses half-integer pixel centres. OpenCV uses integer centres.
    k = cam.calibration_matrix()
    k[:2, 2] -= 0.5
    scale = min(1.0, max_size / max(cam.width, cam.height))
    w, h = round(cam.width * scale), round(cam.height * scale)
    target = k.copy()
    target[:2, 2] += 0.5
    target[0] *= w / cam.width
    target[1] *= h / cam.height
    target[:2, 2] -= 0.5
    distortion = np.array([cam.params[3], 0, 0, 0], np.float64)
    x, y = cv.initUndistortRectifyMap(k, distortion, None, target, (w, h), cv.CV_32FC1)
    mask = (x >= 0) & (x <= cam.width - 1) & (y >= 0) & (y <= cam.height - 1)
    pose = image.cam_from_world()
    return dict(
        K=target, R=pose.rotation.matrix().copy(), t=pose.translation.copy().reshape(3),
        rgb=cv.remap(rgb, x, y, cv.INTER_LINEAR), name=names[name], mask=mask,
        tracks=np.array([tracks[p.point3D_id] for p in image.get_observation_points2D()
                         if p.point3D_id in tracks], dtype=np.int32),
    )


def reconstruct(paths, workdir, max_size=1024, log=print):
    """Recover one shared sparse frame. Disconnected photo sets are never stacked."""
    import pycolmap as pc

    paths = list(paths)
    if len(paths) < 3:
        raise ValueError("Provide at least three overlapping photographs from distinct positions.")
    root = Path(workdir)
    folder, output, database = root / "images", root / "sparse", root / "features.db"
    folder.mkdir(parents=True)
    output.mkdir()
    log(f"Preparing {len(paths)} photographs")
    names, priors = _prepare(paths, folder, max(1280, max_size))
    previous_level = pc.logging.minloglevel
    try:
        pc.logging.minloglevel = pc.logging.WARNING
        model = _solve(folder, database, output, priors, log, draft=max_size <= 768)
    finally:
        pc.logging.minloglevel = previous_level
    if model is None or model.num_reg_images() < max(3, (len(paths) + 1) // 2):
        raise ValueError(
            "Too few views could be registered together. Walk around the building, "
            "keeping a broad overlap between nearby views and changing position."
        )
    ids = sorted(key for key, p in model.points3D.items() if p.error <= 2.5)
    if len(ids) < 60 or model.compute_mean_reprojection_error() > 2.25:
        raise ValueError("Insufficient reliable 3D matches. Use sharper photos with more overlap.")
    points = np.array([model.point3D(key).xyz for key in ids], dtype=np.float64)
    tracks = {key: i for i, key in enumerate(ids)}
    images = [model.image(key) for key in model.reg_image_ids()]
    images.sort(key=lambda im: Path(im.name).stem)
    views = [_view(folder, im, tracks, names, max_size) for im in images]
    log(f"Registered {len(views)} of {len(paths)} views with {len(points):,} points "
        f"and {model.compute_mean_reprojection_error():.2f} px mean reprojection error")
    return points, views


def _centre(view):
    return -view["R"].T @ view["t"]


def _pairs(points, views):
    """Select overlapping pairs by feature tracks and triangulation angle."""
    overlap = [np.sort(v["tracks"]) for v in views]
    edges = [[] for _ in views]
    shared = {}
    centres = [_centre(v) for v in views]
    for i, ids in enumerate(overlap):
        for j in range(i + 1, len(views)):
            common = np.intersect1d(ids, overlap[j], assume_unique=True)
            if len(common) < 14:
                continue
            sample = points[common[::max(1, len(common) // 400)]]
            a, b = sample - centres[i], sample - centres[j]
            cosine = np.sum(a * b, axis=1) / (
                np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1) + 1e-12
            )
            angle = np.degrees(np.arccos(np.clip(np.median(cosine), -1, 1)))
            if not 1.5 < angle < 49:
                continue
            # Penalise tiny baselines and views with large perspective change.
            score = np.sqrt(len(common)) * min(1, angle / 7, (16 / angle) ** 1.35)
            edges[i].append((score, j))
            edges[j].append((score, i))
            shared[i, j] = sample
    return [[j for _, j in sorted(row, reverse=True)[:3]] for row in edges], shared


def _rectify(first, second, points):
    """A shared rotated frame handles horizontal, vertical and oblique baselines.

    Place the horizontal vanishing points independently to absorb the minimum
    disparity, keeping the SGBM search band narrow on converging cameras.
    """
    a, b = _centre(first), _centre(second)
    baseline = np.linalg.norm(b - a)
    if baseline <= 1e-10:
        return
    x = (b - a) / baseline
    y = np.cross(first["R"][2] + second["R"][2], x)
    if np.linalg.norm(y) < 1e-5:
        return
    y /= np.linalg.norm(y)
    basis = np.stack((x, y, np.cross(x, y)))
    q = (points - a) @ basis.T
    q = q[q[:, 2] > 1e-5]
    if len(q) < 12:
        return
    focal = min(first["K"][0, 0], second["K"][0, 0])
    near, far = np.percentile(baseline / q[:, 2], (1, 99))
    lo, hi = max(0.0, near * 0.92 - 3 / focal), far * 1.08 + 3 / focal
    # Ignore pixels too far from the common optical axis for stable rectification.
    centre = np.median(q[:, :2] / q[:, 2:], axis=0)
    ranges = []
    rotations = []
    for view in (first, second):
        h, w = view["rgb"].shape[:2]
        rotation = basis @ view["R"].T @ np.linalg.inv(view["K"])
        rotations.append(rotation)
        corners = np.array([[0, 0, 1], [w, 0, 1], [0, h, 1], [w, h, 1]]) @ rotation.T
        xy = corners[:, :2] / np.maximum(corners[:, 2:], 0.1)
        ranges.append((xy.min(axis=0), xy.max(axis=0)))
    (amin, amax), (bmin, bmax) = ranges
    start = np.maximum(np.maximum(amin, bmin + [lo, 0]), centre - 1.25)
    end = np.minimum(np.minimum(amax, bmax + [hi, 0]), centre + 1.25)
    if np.min(end - start) < 0.015 or hi <= lo:
        return
    longest = max(first["rgb"].shape[:2])
    focal = min(focal, 1.45 * longest / max(end - start), 224 / (hi - lo))
    count = int(np.ceil((hi - lo) * focal / 16)) * 16
    width, height = np.ceil((end - start) * focal).astype(int)
    if min(width, height) < 36:
        return
    # The left matcher skips its first disparity band and the right matcher
    # its last. Pad once so neither loses pixels near the building boundary.
    cx, cy = count - focal * start[0], -focal * start[1]
    homographies = []
    for offset, rotation in zip((0, lo), rotations):
        k = np.array([[focal, 0, cx + offset * focal], [0, focal, cy], [0, 0, 1]])
        homographies.append(k @ rotation)
    return homographies, (int(width + count), int(height)), count, lo * focal, baseline * focal


def _stereo(first, second, points):
    """Match both directions, discard occlusion failures, unrectify into camera z."""
    result = _rectify(first, second, points)
    if result is None:
        return None, None
    transforms, size, count, offset, fb = result
    views = (first, second)
    frames, masks = [], []
    for view, transform in zip(views, transforms):
        gray = cv.cvtColor(view["rgb"], cv.COLOR_RGB2GRAY)
        frame = cv.warpPerspective(gray, transform, size)
        frames.append(frame)
        mask = cv.warpPerspective(view["mask"].astype(np.uint8), transform, size,
                                  flags=cv.INTER_NEAREST)
        gradient = np.abs(cv.Sobel(frame, cv.CV_32F, 1, 0))
        masks.append((cv.erode(mask, np.ones((5, 5), np.uint8)) > 0) &
                     (cv.blur(gradient, (7, 7)) > 5))
    matcher = cv.StereoSGBM_create(
        minDisparity=0, numDisparities=count, blockSize=5,
        P1=8 * 25, P2=32 * 25, disp12MaxDiff=1, preFilterCap=31,
        uniquenessRatio=9, speckleWindowSize=48, speckleRange=2,
        mode=cv.STEREO_SGBM_MODE_SGBM_3WAY,
    )
    left, right = frames
    disparities = (
        matcher.compute(left, right).astype(np.float32) / 16,
        matcher.compute(cv.flip(right, 1), cv.flip(left, 1))[:, ::-1].astype(np.float32) / 16,
    )
    xx = np.arange(size[0], dtype=np.float32)[None, :]
    yy = np.arange(size[1])[:, None]
    depths = []
    for i, d in enumerate(disparities):
        other = np.clip(np.rint(xx + (2 * i - 1) * d).astype(np.int32), 0, size[0] - 1)
        valid = (d > 0) & (d < count - 1) & masks[i] & masks[1 - i][yy, other]
        valid &= np.abs(d - disparities[1 - i][yy, other]) <= 1.25
        warped = np.where(valid, d + np.float32(offset), np.float32(0))
        h, w = views[i]["rgb"].shape[:2]
        matrix = transforms[i]
        disparity = cv.warpPerspective(warped, matrix, (w, h),
                                       flags=cv.INTER_NEAREST | cv.WARP_INVERSE_MAP)
        r = matrix[2].astype(np.float32)
        z_scale = (r[0] * np.arange(w, dtype=np.float32)[None, :] +
                   r[1] * np.arange(h, dtype=np.float32)[:, None] + r[2])
        depths.append(np.divide(fb, disparity * z_scale, out=np.zeros_like(disparity),
                                 where=(disparity > 0) & (z_scale > 0.1) & views[i]["mask"]))
    return tuple(depths)


def _consensus(candidates):
    """Average mutually consistent depths. Allow one cross-checked pair at edges."""
    best = np.zeros_like(candidates[0])
    support = np.zeros_like(best, dtype=np.uint8)
    for d in candidates:
        count = (d > 0).astype(np.uint8)
        total = d.copy()
        for other in candidates:
            if other is d:
                continue
            agree = np.abs(other - d) < 0.012 * d
            count += agree
            total += other * agree
        wins = count > support
        np.divide(total, count, where=wins, out=best)
        support[wins] = count[wins]
    best[(support == 1) & (sum(d > 0 for d in candidates) > 1)] = 0
    # Reject isolated spikes without smoothing across foreground silhouettes.
    median = cv.medianBlur(best, 3)
    best[(np.abs(best - median) > 0.015 * best) & (support < 2)] = 0
    return best


def depth_maps(points, views, log=print):
    """Yield (index, float32 depth) pairs. Pixels without evidence have depth 0."""
    log("Selecting stereo neighbours by visibility and baseline")
    neighbours, shared = _pairs(points, views)
    pending = {}
    recovered = 0
    for i, view in enumerate(views):
        log(f"Computing multi-view depth {i + 1} of {len(views)}")
        candidates = []
        for j in neighbours[i]:
            key = tuple(sorted((i, j)))
            if key in pending:
                depth = pending.pop(key)
            else:
                first, second = key
                pair = _stereo(views[first], views[second], shared[key])
                depth = pair[int(i == second)]
                if j > i and i in neighbours[j]:
                    # At most 16 reverse maps, regardless of capture size.
                    if len(pending) >= 16:
                        pending.pop(next(iter(pending)))
                    pending[key] = pair[1]
            if depth is not None:
                candidates.append(depth)
        if candidates:
            depth = _consensus(candidates)
        else:
            depth = np.zeros(view["rgb"].shape[:2], dtype=np.float32)
        if np.count_nonzero(depth) >= 100:
            recovered += 1
        yield i, depth
    if recovered < 2:
        raise ValueError("No reliable stereo overlap. Capture adjacent views with more shared detail.")
    log(f"Recovered depth in {recovered} of {len(views)} registered views")
