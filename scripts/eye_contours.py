"""Detect dark, narrow strokes running along the outer sides of replacement eyes."""

from PIL import Image

from expression_masks import alpha_union
from split_features import components


def stray_eye_contours(artwork, layers):
    eye_names = ("eyelash", "eyewhite", "irides")
    eyes = alpha_union(layers, eye_names, artwork.size)
    eye_box = eyes.getbbox()
    artwork_box = artwork.getbbox()
    if not eye_box or not artwork_box:
        return []

    middle = (eye_box[0] + eye_box[2]) // 2
    left, top, right, bottom = artwork_box
    visible = Image.alpha_composite(Image.new("RGBA", (right - left, bottom - top), "white"),
                                    artwork.crop(artwork_box)).convert("L")
    dark = visible.point(lambda value: 255 if value <= 205 else 0)
    found = []
    for side, start, end in (("left", 0, middle), ("right", middle, artwork.width)):
        box = eyes.crop((start, 0, end, artwork.height)).getbbox()
        if not box:
            continue
        eye_width = box[2] - box[0]
        outer = start + (box[0] if side == "left" else box[2] - 1)
        # Allow for a slightly redrawn eye corner, but keep the search on
        # the temple side of the drawing and well away from the iris.
        inset = max(2, round(eye_width * 0.10))
        limit = outer + (inset if side == "left" else -inset)
        maximum_run = max(2, round(eye_width * 0.16))
        minimum_height = max(6, round(eye_width * 0.20))
        strokes = Image.new("L", dark.size)
        ink = dark.load()
        candidate = strokes.load()
        for y in range(dark.height):
            x = 0
            while x < dark.width:
                if not ink[x, y]:
                    x += 1
                    continue
                run_start = x
                while x < dark.width and ink[x, y]:
                    x += 1
                if x - run_start > maximum_run:
                    continue
                if (side == "left" and x - 1 + left > limit) or (side == "right" and run_start + left < limit):
                    continue
                for px in range(run_start, x):
                    candidate[px, y] = 255
        for part in components(strokes):
            xs = [pixel % dark.width for pixel in part]
            ys = [pixel // dark.width for pixel in part]
            width = max(xs) - min(xs) + 1
            height = max(ys) - min(ys) + 1
            if height >= minimum_height and height >= 1.5 * width:
                found.append({"side": side,
                              "box": [left + min(xs), top + min(ys), left + max(xs) + 1, top + max(ys) + 1]})
    return sorted(found, key=lambda item: item["box"])
