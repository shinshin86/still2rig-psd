#!/usr/bin/env python3
"""Validate generated crops and restore masked expression layers to the PSD canvas."""

from __future__ import annotations

import argparse
import base64
import json
import math
import re
import shutil
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

from expression_definitions import load_expressions, CONFIG_ROOT
from overlay_expression import validate_overlay_artwork
from soft_expression import extract_soft_artwork
from expression_seam import check_seam, feather_artwork
from expression_requests_common import file_hash, layer_hash, pad_image, unpad_request
from expression_color import match_mouth_skin
from eye_contours import stray_eye_contours


def comparison_image(image):
    # Generators can encode nearly opaque skin with alpha around 248–249.
    # A shared white backdrop compares visible color without darkening that
    # skin by premultiplication against black. Lost transparency still changes
    # visible contrast, and invisible RGB values never affect the comparison.
    background = Image.new("RGBA", image.size, (255, 255, 255, 255))
    background.alpha_composite(image)
    return background.convert("RGB")


def protected_diff(reference, result, mask):
    protected = mask.getchannel("A").point(lambda value: 255 if value == 255 else 0)
    count = protected.histogram()[255]
    if not count:
        raise ValueError("Request mask has no protected pixels.")
    histogram = [0] * 256
    for channel in ImageChops.difference(comparison_image(reference), comparison_image(result)).split():
        for value, frequency in enumerate(channel.histogram(mask=protected)):
            histogram[value] += frequency
    samples = count * 3
    mean = sum(value * frequency for value, frequency in enumerate(histogram)) / samples
    cumulative = 0
    percentile = 0
    for value, frequency in enumerate(histogram):
        cumulative += frequency
        if cumulative >= math.ceil(samples * 0.99):
            percentile = value
            break
    return {"meanAbsoluteDiff": round(mean, 4), "p99AbsoluteDiff": percentile, "protectedPixels": count}


def protected_band(reference, editable, width):
    ring = ImageChops.subtract(editable.filter(ImageFilter.MaxFilter(2 * width + 1)), editable)
    opaque = reference.getchannel("A").point(lambda value: 255 if value >= 240 else 0)
    ring = ImageChops.multiply(ring, opaque)
    mask = Image.new("RGBA", reference.size)
    mask.putalpha(ring)
    return mask


def local_band_diff(reference, result, band, pixel_scale, support=None, face_core=None):
    # Work in native crop pixels. Symmetric nearest-color matching tolerates
    # two-pixel contour rasterization differences without hiding removed ink
    # or a new patch. Neighbor support extends the outer ring by two pixels,
    # while still excluding editable and input-translucent pixels.
    size = (reference.width // pixel_scale, reference.height // pixel_scale)
    source = list(comparison_image(reference.resize(size, Image.Resampling.LANCZOS)).getdata())
    target = list(comparison_image(result.resize(size, Image.Resampling.LANCZOS)).getdata())
    protected = band.resize(size, Image.Resampling.NEAREST).getchannel("A").tobytes()
    support = (support or band).resize(size, Image.Resampling.NEAREST).getchannel("A").tobytes()
    face_core = face_core.tobytes() if face_core is not None else bytes([255]) * (size[0] * size[1])
    width, height = size
    tiles = {}
    matched = []
    for position, alpha in enumerate(protected):
        if not alpha:
            continue
        x, y = position % width, position // width
        neighbors = [ny * width + nx for ny in range(max(0, y - 2), min(height, y + 3))
                     for nx in range(max(0, x - 2), min(width, x + 3)) if support[ny * width + nx]]
        forward = min(sum(abs(source[position][c] - target[n][c]) for c in range(3)) / 3 for n in neighbors)
        backward = min(sum(abs(target[position][c] - source[n][c]) for c in range(3)) / 3 for n in neighbors)
        value = max(forward, backward)
        matched.append(value)
        if face_core[position]:
            tiles.setdefault((x // 4, y // 4), []).append((value, source[position]))
    local_max = flat_max = 0
    worst = worst_flat = None
    tile_count = flat_count = 0
    for (tx, ty), samples in tiles.items():
        if len(samples) < 8:
            continue
        tile_count += 1
        mean = sum(value for value, _ in samples) / len(samples)
        if mean > local_max:
            local_max, worst = mean, [tx * 4, ty * 4]
        # Uniform areas need a tighter limit than high-contrast ink/contours.
        flat = all(max(pixel[c] for _, pixel in samples) - min(pixel[c] for _, pixel in samples) <= 24
                   for c in range(3))
        if flat:
            flat_count += 1
            if mean > flat_max:
                flat_max, worst_flat = mean, [tx * 4, ty * 4]
    matched.sort()
    return {"meanMatchedDiff": round(sum(matched) / len(matched), 4),
            "p99MatchedDiff": round(matched[math.ceil(len(matched) * 0.99) - 1], 4),
            "maxLocalMeanDiff": round(local_max, 4), "maxFlatMeanDiff": round(flat_max, 4),
            "worstLocalTile": worst, "worstFlatTile": worst_flat, "localTiles": tile_count,
            "flatTiles": flat_count, "tileSize": 4, "matchingRadius": 2,
            "localRegion": "opaque face interior inset by 2 pixels",
            "units": "original PSD crop pixels"}


def alignment_check(reference, result, band, radius, pixel_scale=1, maximum_shift=12, maximum_scale=0.03):
    # Estimation runs at the original PSD crop scale, independently of the
    # integer request enlargement. Final sampling uses the original result.
    analysis_size = (round(reference.width / pixel_scale), round(reference.height / pixel_scale))
    reference = reference.resize(analysis_size, Image.Resampling.LANCZOS)
    result = result.resize(analysis_size, Image.Resampling.LANCZOS)
    band = band.resize(analysis_size, Image.Resampling.NEAREST)
    width, height = reference.size
    source = comparison_image(reference).load()
    target = comparison_image(result).load()
    positions = [(i % width, i // width) for i, value in enumerate(band.getchannel("A").tobytes()) if value]
    stride = max(1, math.ceil(len(positions) / 1200))
    points = positions[::stride]
    if not points:
        raise ValueError("No opaque protected band is available for alignment.")
    cx, cy = width / 2, height / 2

    def sample(x, y):
        ix, iy = int(x), int(y)
        fx, fy = x - ix, y - iy
        return tuple((target[ix, iy][c] * (1 - fx) + target[min(ix + 1, width - 1), iy][c] * fx) * (1 - fy)
                     + (target[ix, min(iy + 1, height - 1)][c] * (1 - fx)
                        + target[min(ix + 1, width - 1), min(iy + 1, height - 1)][c] * fx) * fy
                     for c in range(3))

    def cost(dx, dy, scale, cutoff=float("inf")):
        total = count = 0
        for x, y in points:
            tx, ty = cx + (x - cx) * scale + dx, cy + (y - cy) * scale + dy
            if not (0 <= tx < width - 1 and 0 <= ty < height - 1):
                continue
            a, b = source[x, y], sample(tx, ty)
            # Bound the effect of occasional regenerated line-art pixels.
            total += sum(min(abs(a[c] - b[c]), 48) for c in range(3)) / 3
            count += 1
            if total >= cutoff * len(points):
                return float("inf")
        return total / count if count >= len(points) * 0.9 else float("inf")

    def penalty(dx, dy, scale):
        # A narrow, smooth mouth band cannot uniquely distinguish shift from
        # scale. Prefer the smaller transform among near-equivalent matches.
        return math.hypot(dx, dy) * 0.02 + abs(scale - 1) * 2

    baseline = cost(0, 0, 1)
    best = (baseline, 0, 0, 1)
    step = 3
    shifts = sorted(set([0, *range(-radius, radius + 1, step)]))
    for scale in (() if baseline < 0.01 else (0.94, 0.97, 1, 1.03, 1.06)):
        for dy in shifts:
            for dx in shifts:
                candidate = (cost(dx, dy, scale, best[0]) + penalty(dx, dy, scale), dx, dy, scale)
                if candidate[0] < best[0]:
                    best = candidate
    coarse = best
    for scale in (() if baseline < 0.01 else (coarse[3] - 0.01, coarse[3], coarse[3] + 0.01)):
        for dy in range(max(-radius, coarse[2] - 2), min(radius, coarse[2] + 2) + 1):
            for dx in range(max(-radius, coarse[1] - 2), min(radius, coarse[1] + 2) + 1):
                candidate = (cost(dx, dy, scale, best[0]) + penalty(dx, dy, scale), dx, dy, scale)
                if candidate[0] < best[0]:
                    best = candidate
    integer_best = best
    for scale in (integer_best[3] + step * 0.0025 for step in ([] if baseline < 0.01 else range(-2, 3))):
        for dy in (integer_best[2] + step * 0.25 for step in range(-4, 5)):
            for dx in (integer_best[1] + step * 0.25 for step in range(-4, 5)):
                candidate = (cost(dx, dy, scale, best[0]) + penalty(dx, dy, scale), dx, dy, scale)
                if candidate[0] < best[0]:
                    best = candidate
    best_error = cost(best[1], best[2], best[3])
    gain = baseline - best_error
    # Flat or tinted skin can yield an arbitrary best shift. Reject only when
    # a nontrivial transform materially explains the band better than identity.
    meaningful = gain > 0.1 and gain > baseline * 0.03
    beyond_limits = math.hypot(best[1], best[2]) > maximum_shift or abs(best[3] - 1) > maximum_scale + 1e-8
    passed = not (meaningful and beyond_limits)
    apply = meaningful and passed
    return {"dx": best[1], "dy": best[2], "scale": round(best[3], 4),
            "identityError": round(baseline, 4), "bestError": round(best_error, 4),
            "selectionPenalty": round(penalty(best[1], best[2], best[3]), 4),
            "improvement": round(gain, 4), "samples": len(points), "pass": passed,
            "applied": apply, "appliedDx": best[1] if apply else 0, "appliedDy": best[2] if apply else 0,
            "appliedScale": round(best[3], 4) if apply else 1,
            "units": "original PSD crop pixels", "maximumShift": maximum_shift, "maximumScaleError": maximum_scale}


def compensate_result(reference, original, alignment, pixel_scale):
    # One affine sample from the original full-resolution generator output.
    sx, sy = original.width / reference.width, original.height / reference.height
    scale = alignment["appliedScale"]
    dx, dy = alignment["appliedDx"] * pixel_scale, alignment["appliedDy"] * pixel_scale
    coefficients = (sx * scale, 0, sx * ((1 - scale) * reference.width / 2 + dx),
                    0, sy * scale, sy * ((1 - scale) * reference.height / 2 + dy))
    return original.transform(reference.size, Image.Transform.AFFINE, coefficients, Image.Resampling.BICUBIC)


def extract_artwork(result, underlay, editable, noise_threshold, minimum_component_pixels):
    difference = ImageChops.difference(result.convert("RGBa"), underlay.convert("RGBa"))
    maximum = Image.new("L", result.size)
    for channel in difference.split():
        maximum = ImageChops.lighter(maximum, channel)
    # Nearly opaque skin must not become artwork because generator alpha is
    # a few levels lower. Keep premultiplied RGBA for transparent underlays,
    # where newly painted white artwork and opacity changes are meaningful.
    near_opaque = ImageChops.multiply(result.getchannel("A").point(lambda value: 255 if value >= 240 else 0),
                                      underlay.getchannel("A").point(lambda value: 255 if value >= 240 else 0))
    color_max = Image.new("L", result.size)
    for channel in ImageChops.difference(comparison_image(result), comparison_image(underlay)).split():
        color_max = ImageChops.lighter(color_max, channel)
    maximum = Image.composite(color_max, maximum, near_opaque)
    # Ramp from noise floor to full opacity over 16 intensity levels.
    strength = maximum.point(lambda value: round(255 * min(1, max(0, (value - noise_threshold) / 16))))
    alpha = ImageChops.multiply(ImageChops.multiply(result.getchannel("A"), editable), strength)
    width, height = alpha.size
    pixels = alpha.tobytes()
    seen = bytearray(width * height)
    keep = bytearray(pixels)
    removed = 0
    for start, value in enumerate(pixels):
        if not value or seen[start]:
            continue
        stack = [start]
        seen[start] = 1
        component = []
        while stack:
            position = stack.pop()
            component.append(position)
            x, y = position % width, position // width
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    nx, ny = x + dx, y + dy
                    if not (0 <= nx < width and 0 <= ny < height):
                        continue
                    neighbor = ny * width + nx
                    if pixels[neighbor] and not seen[neighbor]:
                        seen[neighbor] = 1
                        stack.append(neighbor)
        if len(component) < minimum_component_pixels:
            removed += len(component)
            for position in component:
                keep[position] = 0
    artwork = result.copy()
    artwork.putalpha(Image.frombytes("L", result.size, bytes(keep)))
    return artwork, {"artworkPixels": sum(value > 0 for value in keep), "removedNoisePixels": removed}


def import_results(args, report):
    occlusion = json.load(sys.stdin) if args.psd_occlusion_stdin else None
    request_file = args.request_dir / "requests.json"
    if not request_file.is_file():
        raise ValueError("Run expression-requests before importing expressions.")
    requests = json.loads(request_file.read_text(encoding="utf-8"))
    if requests.get("schemaVersion") != 2 or requests.get("jobId") != args.job_id:
        raise ValueError("Expression requests belong to a different job or schema. Rerun expression-requests.")
    current_hash = layer_hash(args.layer_dir, args.layer_map)
    if (requests["layerSha256"] != current_hash
            or requests["layerDir"] != args.layer_dir.relative_to(Path.cwd()).as_posix()):
        raise ValueError("Current layers changed. Rerun expression-requests and generate new results. 依頼ファイルを作り直してください（expression-requests）。")
    report["layerSha256"] = current_hash
    available = {item["name"]: item for item in load_expressions(json.loads(args.layer_map.read_text(encoding="utf-8"))) if item["prompt"] is not None}
    if not isinstance(requests.get("variants"), dict) or not requests["variants"] or any(name not in available for name in requests["variants"]):
        raise ValueError("Unknown expression requests. Rerun expression-requests.")
    definitions = [item for name, item in available.items() if name in requests["variants"]]
    if args.only is not None:
        names = args.only.split(",")
        if args.pick is not None or not names or len(names) != len(set(names)) or any(name not in requests["variants"] for name in names):
            raise ValueError("Choose requested expressions with --only NAME[,NAME], without --pick.")
        definitions = [item for item in definitions if item["name"] in names]
    picks = {}
    if args.pick:
        for value in args.pick.split(","):
            match = re.fullmatch(r"([a-z][a-z0-9_]*)=([1-9][0-9]*)", value)
            if not match or match[1] not in requests["variants"] or match[1] in picks:
                raise ValueError("Choose requested candidates with --pick NAME=NUMBER[,NAME=NUMBER].")
            picks[match[1]] = int(match[2])
        definitions = [item for item in definitions if item["name"] in picks]
    soft_maximum = json.loads((CONFIG_ROOT / "default.json").read_text(encoding="utf-8"))["quality"]["softExpressionMaximumAlpha"]
    outputs = {}
    previews = {}
    neutral_eyes = None
    extractors = {"diff": extract_artwork, "soft": lambda *values: extract_soft_artwork(*values, maximum_alpha=soft_maximum)}
    for definition in definitions:
        name = definition["name"]
        result_file = args.result_dir / (f"candidates/{name}-{picks[name]}.png" if name in picks else f"{name}.png")
        if name in picks and (result_file.is_symlink() or not result_file.is_file()):
            raise ValueError(f"{name}: selected candidate does not exist or is a symlink.")
        if not result_file.is_file():
            if args.only is not None:
                raise ValueError(f"{name}: selected result does not exist.")
            report["variants"][name] = {"status": "missing"}
            continue
        item = requests["variants"][name]
        # Use fixed request filenames, not arbitrary paths from JSON.
        input_file = args.request_dir / name / "input.png"
        mask_file = args.request_dir / name / "mask.png"
        underlay_file = args.request_dir / name / "underlay.png"
        if (file_hash(input_file) != item["inputSha256"] or file_hash(mask_file) != item["maskSha256"]
                or file_hash(underlay_file) != item["underlaySha256"]):
            raise ValueError(f"{name}: request input, mask or underlay changed. Rerun expression-requests.")
        reference = Image.open(input_file).convert("RGBA")
        mask = Image.open(mask_file).convert("RGBA")
        underlay = Image.open(underlay_file).convert("RGBA")
        result = Image.open(result_file).convert("RGBA")
        details = {"status": "checking", "resultSize": list(result.size), "inputSize": list(reference.size)}
        report["variants"][name] = details
        if name in picks:
            details["candidate"] = {"number": picks[name], "file": result_file.name, "sha256": file_hash(result_file)}
        aspect_error = abs((result.width / result.height) / (reference.width / reference.height) - 1)
        details["aspectRatioError"] = round(aspect_error, 6)
        if aspect_error > 0.01:
            raise ValueError(f"{name}: aspect ratio differs ({aspect_error:.4%}); keep the input proportions.")
        editable = ImageChops.invert(mask.getchannel("A"))
        pixel_scale = item["scale"]
        box = item["cropBox"]
        crop_size = (box[2] - box[0], box[3] - box[1])
        padding = item.get("padding", [0, 0, 0, 0])
        if not isinstance(padding, list) or len(padding) != 4 or any(type(v) is not int or v < 0 for v in padding):
            raise ValueError(f"{name}: invalid padding metadata. Rerun expression-requests.")
        padded_size = (crop_size[0] + padding[0] + padding[2], crop_size[1] + padding[1] + padding[3])
        if (not isinstance(pixel_scale, int) or pixel_scale < 1
                or list(reference.size) != item["size"]
                or reference.size != tuple(v * pixel_scale for v in padded_size)):
            raise ValueError(f"{name}: invalid crop or scale metadata. Rerun expression-requests.")
        if definition["extraction"] == "overlay":
            if item.get("outputMode") != "transparent-overlay":
                raise ValueError(f"{name}: regenerate transparent overlay requests.")
            if args.protected_check is not None:
                raise ValueError("Transparent overlays use alpha/placement checks, not a background seam override.")
            source = Image.open(result_file)
            if "A" not in source.getbands() and "transparency" not in source.info:
                raise ValueError(f"{name}: a PNG with genuine alpha transparency is required.")
            if definition["registration"] == "mouth":
                from overlay_expression import register_mouth_overlay
                from render_expression_states import selected_layers
                # A fresh job stores the closed mouth as mouth.png; the layer map names it mouth_close.
                layer_files = dict(selected_layers(args.layer_dir, json.loads(args.layer_map.read_text(encoding="utf-8"))))
                mouth = Image.open(layer_files[definition["editableLayers"][0]]).convert("RGBA")
                padded_box = [box[0]-padding[0],box[1]-padding[1],box[2]+padding[2],box[3]+padding[3]]
                result, details["mouthRegistration"] = register_mouth_overlay(result,mouth,padded_box,reference.size,args.max_alignment_shift)
            else:
                result = result.resize(reference.size,Image.Resampling.LANCZOS)
            details["protectedCheck"] = "overlay"
            details["overlay"] = validate_overlay_artwork(result,editable,name,underlay if definition["registration"] == "mouth" else None)
            details["resizedProportionally"] = source.size != reference.size
            mode = "overlay"
        else:
            protected_editable = editable.point(lambda value: 255 if value > 0 else 0) if definition["extraction"] == "soft" else editable
            band = protected_band(reference, protected_editable, args.protected_band * pixel_scale)
            details["alignment"] = alignment_check(reference, result, band, args.alignment_radius, pixel_scale,
                                                   args.max_alignment_shift, args.max_alignment_scale)
            result = compensate_result(reference, result, details["alignment"], pixel_scale)
            details.update(protected_diff(reference, result, band))
            support = protected_band(reference, protected_editable, (args.protected_band + 2) * pixel_scale)
            from expression_masks import fill_interior_holes
            face_core = Image.open(args.layer_dir / "face.png").convert("RGBA").getchannel("A").crop(item["cropBox"])
            face_core = fill_interior_holes(face_core.point(lambda value: 255 if value >= 240 else 0)).filter(ImageFilter.MinFilter(5))
            face_core = pad_image(face_core, padding)
            details.update(local_band_diff(reference, result, band, pixel_scale, support, face_core))
            if not details["alignment"]["pass"]:
                alignment = details["alignment"]
                raise ValueError(f"{name}: global image misalignment: shift=({alignment['dx']}, {alignment['dy']}), scale={alignment['scale']}.")
            mode = args.protected_check or definition["protectedCheck"]
            if args.protected_check is not None or mode == "seam":
                details["protectedCheck"] = mode
            if mode == "seam":
                coverage = None
                visibility = None
                if occlusion is not None:
                    entry = occlusion["variants"][name]
                    if (entry["width"], entry["height"]) != crop_size:
                        raise ValueError("PSD visibility must match the native request crop.")
                    coverage = pad_image(Image.frombytes("L", crop_size, base64.b64decode(entry["alpha"], validate=True)), padding)
                    visibility = {key: occlusion[key] for key in ("source", "psdSha256")}
                    visibility.update({"layers": entry["layers"], "targetPresent": entry["targetPresent"]})
                details["seam"] = check_seam(reference, result, editable, pixel_scale, underlay, coverage)
                details["seam"]["occlusion"].update(visibility or {"source": "unavailable; all pixels checked"})
                if not details["seam"]["pass"]:
                    raise ValueError(f"{name}: seam check failed: " + ", ".join(details["seam"]["failedChecks"]) + ".")
            else:
                if details["meanMatchedDiff"] > args.max_outside_mean or details["p99MatchedDiff"] > args.max_outside_p99:
                    raise ValueError(f"{name}: pixels outside the mask changed: mean={details['meanMatchedDiff']}, "
                                     f"p99={details['p99MatchedDiff']} (limits {args.max_outside_mean}, {args.max_outside_p99}).")
                if details["maxLocalMeanDiff"] > args.max_band_local_mean or details["maxFlatMeanDiff"] > args.max_band_flat_mean:
                    raise ValueError(f"{name}: local pixels outside the mask changed: local={details['maxLocalMeanDiff']}, "
                                     f"flat={details['maxFlatMeanDiff']} (limits {args.max_band_local_mean}, {args.max_band_flat_mean}).")
            if definition['registration'] == 'mouth' and definition['extraction'] == 'diff' and 'skinRingSha256' in item:
                ring_file = args.request_dir / name / 'skin-ring.png'
                if file_hash(ring_file) != item['skinRingSha256']:
                    raise ValueError(f'{name}: mouth skin reference changed. Rerun expression-requests.')
                result, details['skinColorMatch'] = match_mouth_skin(result, underlay, Image.open(ring_file).convert('L'), editable)
            if definition['registration'] == 'mouth' and definition['extraction'] == 'diff':
                # On a small face the mouth mask reaches the chin. Take mouth
                # artwork only from the face interior so a slightly redrawn
                # outline is never counted as part of the mouth.
                from expression_masks import fill_interior_holes
                interior = Image.open(args.layer_dir / "face.png").convert("RGBA").getchannel("A").crop(item["cropBox"])
                interior = fill_interior_holes(interior.point(lambda value: 255 if value >= 240 else 0)).filter(ImageFilter.MinFilter(9))
                interior = pad_image(interior, padding)
                interior = interior.resize(reference.size, Image.Resampling.NEAREST)
                editable = ImageChops.multiply(editable, interior)
            result, extraction = extractors[definition["extraction"]](result, underlay, editable, args.artwork_threshold, args.minimum_component_pixels * pixel_scale * pixel_scale)
            details.update(extraction)
        result = unpad_request(result, item).resize(crop_size, Image.Resampling.LANCZOS)
        # Enforce the boundary after resampling too: no skin outside editable pixels.
        editable = unpad_request(editable, item).resize(crop_size, Image.Resampling.NEAREST)
        result.putalpha(ImageChops.multiply(result.getchannel("A"), editable))
        if definition["extraction"] == "soft":
            result.putalpha(result.getchannel("A").point(lambda value: min(round(soft_maximum * 255), value)))
        if mode == "seam":
            result = feather_artwork(result, editable)
        if args.preview_dir is not None:
            base = unpad_request(underlay, item).resize(crop_size, Image.Resampling.LANCZOS)
            previews[name] = {"input": unpad_request(reference, item).resize(crop_size, Image.Resampling.LANCZOS),
                              "artwork": result.copy(), "composite": Image.alpha_composite(base, result)}
        canvas = Image.new("RGBA", tuple(requests["canvas"]))
        canvas.alpha_composite(result, (box[0], box[1]))
        if definition["registration"] == "eyes":
            if neutral_eyes is None:
                neutral_eyes = {}
                for layer in ("eyelash", "eyewhite", "irides"):
                    file = args.layer_dir / f"{layer}.png"
                    if file.is_file():
                        with Image.open(file) as image:
                            neutral_eyes[layer] = image.convert("RGBA")
            contours = stray_eye_contours(canvas, neutral_eyes)
            details["strayEyeContours"] = contours
            if contours:
                details["status"] = "rejected"
                locations = []
                for side, label in (("left", "画像の左側"), ("right", "画像の右側")):
                    matches = [item["box"] for item in contours if item["side"] == side]
                    if matches:
                        x = min(bounds[0] for bounds in matches)
                        y = min(bounds[1] for bounds in matches)
                        locations.append(f"{label}（x={x}, y={y} 付近）")
                raise ValueError(f"{name} の目尻に余分な縦線が見つかりました。"
                                 f"{'、'.join(locations)}の輪郭線を取り除いてください。")
        if name == 'eye_close':
            from overlay_expression import register_closed_eyes
            outline = Image.new('RGBA',canvas.size)
            alpha = Image.new('L',canvas.size)
            for filename in ('eyelash.png','eyewhite.png'):
                file = args.layer_dir / filename
                if file.is_file():
                    alpha = ImageChops.lighter(alpha,Image.open(file).convert('RGBA').getchannel('A'))
            # Match QA's per-side fallback for PSDs without an eye outline.
            for side_box in ((0,0,canvas.width//2,canvas.height),(canvas.width//2,0,canvas.width,canvas.height)):
                if not alpha.crop(side_box).point(lambda v:255 if v>16 else 0).getbbox():
                    iris = Image.open(args.layer_dir / 'irides.png').convert('RGBA').getchannel('A')
                    alpha.paste(iris.crop(side_box),side_box[:2])
            outline.putalpha(alpha)
            allowed = Image.new('L',canvas.size)
            allowed.paste(editable,(box[0],box[1]))
            quality = json.loads((CONFIG_ROOT / 'default.json').read_text())['quality']
            canvas,details['eyeRegistration'] = register_closed_eyes(canvas,outline,allowed,
                quality['registrationTolerancePixels'],args.max_alignment_shift)
            if name in previews:
                previews[name]['artwork'] = canvas.crop(box)
                previews[name]['composite'] = Image.alpha_composite(base,canvas.crop(box))
        if name == "mouth_close":
            from closed_mouth import closed_mouth_quality
            face = Image.open(args.layer_dir / "face.png").convert("RGBA")
            quality = json.loads((CONFIG_ROOT / "default.json").read_text())["quality"]
            details["closedMouth"] = closed_mouth_quality(canvas, face, quality)
            if not details["closedMouth"]["usable"]:
                failed = [key for key, passed in details["closedMouth"]["checks"].items() if not passed]
                raise ValueError("mouth_close: closed mouth artwork check failed: " + ", ".join(failed))
        outputs[name] = canvas
        details["status"] = "accepted"
        details["canvas"] = requests["canvas"]
        details["review"] = {
            "requiresReview": mode == "strict" and any(details[key] > limit for key,limit in
                [("meanMatchedDiff",6),("p99MatchedDiff",20),("maxLocalMeanDiff",24),("maxFlatMeanDiff",12)]),
            "note": args.review_note,
        }
    if not outputs:
        raise ValueError("No results found. Save " + " or ".join(f"{item['name']}.png" for item in definitions) + " in the results directory.")
    # Validate every supplied variant before replacing any previously imported art.
    if not args.read_only:
        selection_file = args.output_dir / 'selections.json'
        if selection_file.is_symlink():
            raise ValueError('Candidate selection history must not be a symlink.')
        selections = json.loads(selection_file.read_text()) if selection_file.is_file() else {}
        if not isinstance(selections, dict):
            raise ValueError('Candidate selection history must be an object.')
        for name in picks:
            if (args.result_dir / f"{name}.png").is_symlink():
                raise ValueError("Selected result destinations must not be symlinks.")
        args.output_dir.mkdir(parents=True, exist_ok=True)
        review_file = args.output_dir / 'import-review.json'
        if review_file.is_symlink(): raise ValueError('Import review must not be a symlink.')
        reviews = json.loads(review_file.read_text()) if review_file.is_file() else {}
        for definition in definitions:
            name = definition["name"]
            destination = args.output_dir / f"{name}.png"
            if name in outputs:
                outputs[name].save(destination)
                reviews[name] = {**report['variants'][name]['review'], 'artworkSha256':file_hash(destination),
                                 'thresholds':report['thresholds'], 'resultSha256':file_hash(args.result_dir / (f'candidates/{name}-{picks[name]}.png' if name in picks else f'{name}.png'))}
            elif destination.exists():
                destination.unlink()
                reviews.pop(name, None)
        review_file.write_text(json.dumps(reviews,indent=2)+'\n')
        for name, number in picks.items():
            shutil.copyfile(args.result_dir / "candidates" / f"{name}-{number}.png", args.result_dir / f"{name}.png")
        if picks:
            for name in picks:
                selection = report['variants'][name]['candidate']
                selection['artworkSha256'] = file_hash(args.output_dir / f'{name}.png')
                selections[name] = selection
        else:
            for name in outputs:
                selections.pop(name, None)
        if picks or selection_file.is_file():
            selection_file.write_text(json.dumps(selections, indent=2) + '\n')
    if args.preview_dir is not None:
        # Refuse output aliases before any diagnostic image is written.
        if any((args.preview_dir / f"{name}-{label}.png").is_symlink()
               for name, images in previews.items() for label in (*images, "canvas-artwork")):
            raise ValueError("Preview images must not be symlinks.")
        args.preview_dir.mkdir(parents=True, exist_ok=True)
        for name, images in previews.items():
            files = {}
            for label, image in {**images, "canvas-artwork": outputs[name]}.items():
                file = args.preview_dir / f"{name}-{label}.png"
                image.save(file)
                files[label] = file.relative_to(Path.cwd()).as_posix()
            report["variants"][name]["preview"] = files
    report["accepted"] = list(outputs)
    report["ok"] = True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--job-id", required=True)
    parser.add_argument("--layer-dir", type=Path, required=True)
    parser.add_argument("--layer-map", type=Path, default=Path("configs/layer-map.json"))
    parser.add_argument("--request-dir", type=Path, required=True)
    parser.add_argument("--result-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    # Shared-background color and local contour matching keep the existing
    # global limits; face-interior tiles guard against localized artwork damage.
    parser.add_argument("--max-outside-mean", type=float, default=6)
    parser.add_argument("--max-outside-p99", type=float, default=20)
    parser.add_argument("--max-band-local-mean", type=float, default=24)
    parser.add_argument("--max-band-flat-mean", type=float, default=12)
    parser.add_argument("--protected-band", type=int, default=8)
    parser.add_argument("--alignment-radius", type=int, default=24)
    parser.add_argument("--max-alignment-shift", type=float, default=12)
    parser.add_argument("--max-alignment-scale", type=float, default=0.03)
    parser.add_argument("--read-only", action="store_true")
    parser.add_argument("--pick")
    parser.add_argument("--only")
    parser.add_argument("--protected-check", choices=("strict", "seam"))
    parser.add_argument("--review-note")
    parser.add_argument("--preview-dir", type=Path)
    parser.add_argument("--psd-occlusion-stdin", action="store_true")
    parser.add_argument("--artwork-threshold", type=float, default=8)
    parser.add_argument("--minimum-component-pixels", type=int, default=4)
    args = parser.parse_args()
    report = {"schemaVersion": 1, "jobId": args.job_id, "ok": False, "readOnly": args.read_only,
              "comparison": "RGB on a shared opaque white background", "variants": {},
              "thresholds": {"maxOutsideMean": args.max_outside_mean, "maxOutsideP99": args.max_outside_p99,
                             "maxBandLocalMean": args.max_band_local_mean, "maxBandFlatMean": args.max_band_flat_mean,
                             "artworkThreshold": args.artwork_threshold, "minimumComponentPixels": args.minimum_component_pixels},
              "note": "Import only restores masked artwork. Existing expression QA and visual review are still required."}
    try:
        if args.preview_dir is not None:
            preview = args.preview_dir.resolve()
            state = (Path.cwd() / ".still2rig-psd").resolve()
            job = args.output_dir.parent.resolve()
            if not args.read_only or not preview.is_relative_to(state) or preview.is_relative_to(job):
                raise ValueError("Preview directory needs --read-only and must stay under .still2rig-psd outside this job.")
            args.preview_dir = preview
        if any(not math.isfinite(value) or value < 0 or value > 255
               for value in (args.max_outside_mean, args.max_outside_p99, args.max_band_local_mean, args.max_band_flat_mean)):
            raise ValueError("Outside-mask thresholds must be finite numbers from 0 to 255.")
        if not math.isfinite(args.artwork_threshold) or not 0 <= args.artwork_threshold < 255:
            raise ValueError("Artwork threshold must be a finite number from 0 up to (but not including) 255.")
        if args.minimum_component_pixels < 1:
            raise ValueError("Minimum component pixels must be at least 1.")
        if not 1 <= args.protected_band <= 128 or not 1 <= args.alignment_radius <= 64:
            raise ValueError("Protected band must be 1–128 pixels and alignment radius 1–64 pixels.")
        if (not math.isfinite(args.max_alignment_shift) or not 0 <= args.max_alignment_shift <= args.alignment_radius
                or not math.isfinite(args.max_alignment_scale) or not 0 <= args.max_alignment_scale <= 0.1):
            raise ValueError("Alignment limits must be finite: shift within the search radius, scale error 0–0.1.")
        report["thresholds"].update({"protectedBand": args.protected_band, "alignmentRadius": args.alignment_radius,
                                     "maximumAlignmentShift": args.max_alignment_shift, "maximumAlignmentScaleError": args.max_alignment_scale})
        import_results(args, report)
    except (ValueError, OSError, KeyError, TypeError) as error:
        report["error"] = str(error)
    if not args.read_only:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if not report["ok"]:
        if args.read_only:
            print(json.dumps(report))
        parser.exit(1, report["error"] + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
