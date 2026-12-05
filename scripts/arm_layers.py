"""Prepare and import arm drawings against a finished PSD's layers."""

from __future__ import annotations

import argparse
from collections import deque
import json
import math
from pathlib import Path
import shutil

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from expression_requests_common import composite_layers, file_hash, layer_hash
from import_expression_results import alignment_check, comparison_image, compensate_result
from inspect_layers import EXPRESSION_FILES, make_contact_sheet
from render_expression_states import selected_layers
from split_common import dilate, dump, fill_enclosed, unmatte_white
from split_features import bitmap, components
from split_layers import foreground_mask


LAYER_MAP = Path('configs/layer-map.json')
ARMS = ('arm_right', 'arm_left')
FRONT_ARMS = tuple(f'{name}_front' for name in ARMS)
BODY = {'legwear', 'footwear', 'bottomwear', 'handwear', 'topwear'}


def read_json(file):
    return json.loads(file.read_text(encoding='utf-8'))


def valid_box(box, size):
    return (isinstance(box, list) and len(box) == 4 and all(type(v) is int for v in box)
            and 0 <= box[0] < box[2] <= size[0] and 0 <= box[1] < box[3] <= size[1])


def validate_landmarks(data, size):
    if not isinstance(data, dict) or data.get('schemaVersion') != 1 or data.get('canvas') != list(size):
        raise ValueError('Arm landmarks must have schemaVersion 1 and match the registered canvas.')
    arms = data.get('arms')
    if not isinstance(arms, dict) or set(arms) != set(ARMS):
        raise ValueError('Arm landmarks need arm_right and arm_left from the character’s perspective.')
    for name in ARMS:
        spec = arms[name]
        if not isinstance(spec, dict) or not valid_box(spec.get('box'), size):
            raise ValueError(f'{name}: box must be an in-canvas [x0, y0, x1, y1].')
        point = spec.get('shoulder')
        x0, y0, x1, y1 = spec['box']
        if (not isinstance(point, list) or len(point) != 2
                or any(type(v) not in (float, int) or not math.isfinite(v) for v in point)
                or not (x0 <= point[0] < x1 and y0 <= point[1] < y1)):
            raise ValueError(f'{name}: shoulder must be a finite point inside the arm box.')
    if arms['arm_right']['shoulder'][0] >= arms['arm_left']['shoulder'][0]:
        raise ValueError('arm_right belongs to the character’s right, on the image’s left.')
    left, right = (arms[name]['box'] for name in ARMS)
    if max(left[0], right[0]) < min(left[2], right[2]) and max(left[1], right[1]) < min(left[3], right[3]):
        raise ValueError('The arm boxes must not overlap.')
    gaps = data.get('backgroundGaps', [])
    if not isinstance(gaps, list) or any(not valid_box(box, size) for box in gaps):
        raise ValueError('backgroundGaps must contain only in-canvas boxes.')
    return {'arms': {name: arms[name] for name in ARMS}, 'backgroundGaps': gaps}


def rectangle_mask(size, box, padding=0):
    x0, y0, x1, y1 = box
    mask = Image.new('L', size)
    ImageDraw.Draw(mask).rectangle((x0-padding, y0-padding, x1-1+padding, y1-1+padding), fill=255)
    return mask


def maximum_difference(a, b):
    result = Image.new('L', a.size)
    for channel in ImageChops.difference(a, b).split():
        result = ImageChops.lighter(result, channel)
    return result


def load_layers(directory, size, front=False):
    layers = {name: Image.open(file).convert('RGBA') for name, file in selected_layers(directory, read_json(LAYER_MAP))}
    if not layers or any(image.size != size for image in layers.values()):
        raise ValueError('The original image and PSD layers must share the same canvas.')
    if front and not all(name in layers for name in ARMS):
        raise ValueError('Apply both separated arms before preparing their front pose.')
    if not front and any(name in layers for name in ARMS):
        raise ValueError('The current PSD already contains arm layers.')
    return layers


def front_request(args, source, source_hash):
    layers = load_layers(args.layer_dir, source.size, front=True)
    proof = read_json(args.arm_proof)
    if proof['jobId'] != args.job_id or tuple(proof['canvas']) != source.size:
        raise ValueError('The separated arms belong to a different job or canvas.')
    shoulders = {name: proof['arms'][base]['shoulder'] for name, base in zip(FRONT_ARMS, ARMS)}
    (rx, ry), (lx, ly) = shoulders.values()
    span = lx - rx
    box = [max(0, math.floor(rx - .8*span)), max(0, math.floor(min(ry, ly) - .25*span)),
           min(source.width, math.ceil(lx + .8*span)), min(source.height, math.ceil(max(ry, ly) + 1.85*span))]
    stationary = {name: art for name, art in layers.items() if name not in ARMS}
    editable = ImageChops.subtract(rectangle_mask(source.size, box), protected_pixels(stationary))
    return write_request(args, composite_layers(stationary), source_hash, editable,
                         'Draw only both arms with the existing shoulder attachments, original sleeves and cuffs. '
                         'Bend both elbows and bring the hands together lightly in front of the navel. '
                         'Keep the original face, torso, hair, skirt, legs, scale and position. '
                         'The input is the character with the other arm pose hidden. Return one aligned PNG on white.',
                         {'front': True, 'arms': proof['arms'], 'shoulders': shoulders, 'box': box})


def request(args, source, source_hash):
    landmarks = validate_landmarks(read_json(args.landmarks), source.size)
    editable = Image.new('L', source.size)
    for spec in landmarks['arms'].values():
        editable = ImageChops.lighter(editable, rectangle_mask(source.size, spec['box'], max(3, round(source.width*.012))))
    layers = load_layers(args.layer_dir, source.size)
    editable = ImageChops.subtract(editable, protected_pixels(layers))
    if not editable.getbbox():
        raise ValueError('The arm boxes have no pixels outside the protected head layers.')
    return write_request(args, source, source_hash, editable,
                         'Remove both arms, including every arm-mounted sleeve, cuff, and hand. Draw the previously hidden '
                         'sides of the torso and clothing, following the existing line weight, colours, folds and trim. '
                         'Preserve the bodice, stationary shoulder trim, face, hair, legs and background. Use input.png and '
                         'mask.png: only the transparent mask area may change. Keep aspect ratio, scale, framing and placement. '
                         f'Return one PNG at {source.width}x{source.height} on the same white backdrop.', landmarks)


def write_request(args, source, source_hash, editable, instructions, details):
    input_file = args.output / 'input.png'
    source.save(input_file)
    mask_file = args.output / 'mask.png'
    mask = Image.new('RGBA', source.size, 'white')
    mask.putalpha(ImageChops.invert(editable))
    mask.save(mask_file)
    prompt = args.output / 'prompt.txt'
    prompt.write_text(instructions + '\n', encoding='utf-8')
    file = args.output / 'request.json'
    dump(file, {'schemaVersion': 1, 'jobId': args.job_id, 'canvas': list(source.size),
                'sourceSha256': source_hash, 'psdSha256': args.psd_sha256,
                'layerSha256': layer_hash(args.layer_dir, LAYER_MAP), **details,
                'inputSha256': file_hash(input_file), 'maskSha256': file_hash(mask_file),
                'promptSha256': file_hash(prompt)})
    return {'request': str(file), 'input': str(input_file), 'mask': str(mask_file), 'prompt': str(prompt),
            'sha256': file_hash(file), 'psdSha256': args.psd_sha256, 'requiresApprovedGeneration': True}


def protected_pixels(layers):
    size = next(iter(layers.values())).size
    alpha = Image.new('L', size)
    for name, image in layers.items():
        if name not in BODY:
            alpha = ImageChops.lighter(alpha, image.getchannel('A'))
    return alpha.point(lambda v: 255 if v else 0)


def select_arm(delta, source_body, generated_fg, allowed, spec):
    box = spec['box']
    anchor = Image.new('L', delta.size)
    x, y = spec['shoulder']
    radius = max(2, round((box[2]-box[0])*.065))
    ImageDraw.Draw(anchor).ellipse((x-radius, y-radius, x+radius, y+radius), fill=255)
    supports = ImageChops.multiply(source_body, allowed)
    strong = delta.point(lambda value: 255 if value > 25 else 0)
    growth = max(1, min(4, round(delta.width/450)))
    # Only grow from the main removed silhouette. Small differences along the
    # regenerated skirt hem must not connect it to the moving sleeve.
    exterior = ImageChops.subtract(supports, dilate(generated_fg, growth))
    exterior = ImageChops.multiply(exterior, strong)
    core = max(components(exterior), key=len, default=[])
    if len(core) < max(4, round((box[2]-box[0])*(box[3]-box[1])*.008)):
        raise ValueError('The result did not remove enough of the arm silhouette.')
    core = bitmap(delta.size, core)
    reach = max(growth, round((box[2]-box[0])*.07))
    neighborhood = Image.new('L', delta.size)
    neighborhood.paste(dilate(core.crop(box), reach), box[:2])
    silhouette = ImageChops.subtract(supports, generated_fg)
    added = ImageChops.multiply(neighborhood, ImageChops.lighter(strong, silhouette))
    seeds = ImageChops.multiply(supports, ImageChops.lighter(added, anchor))
    closed = ImageChops.multiply(supports, dilate(seeds, growth).filter(ImageFilter.MinFilter(2*growth+1)))
    groups = components(ImageChops.lighter(seeds, closed))
    core_pixels = core.tobytes()
    part = max(groups, key=lambda pixels: sum(bool(core_pixels[i]) for i in pixels), default=[])
    root = dilate(anchor, growth).tobytes()
    if not any(root[i] for i in part):
        raise ValueError('No changed component reaches the shoulder. Check the shoulder and the result drawing.')
    connected = bitmap(delta.size, part)
    return ImageChops.multiply(dilate(fill_enclosed(connected), growth), supports)


def nearest_owners(body, mask, needs_fill):
    width, height = mask.size
    needed = needs_fill.tobytes()
    total = needed.count(255)
    if not total:
        return Image.new('L', mask.size)
    erased = ImageChops.invert(mask)
    owners = Image.new('L', mask.size)
    for rank, image in enumerate(body.values(), 1):
        visible = image.getchannel('A').point(lambda alpha: 255 if alpha else 0)
        owners.paste(rank, (0, 0, width, height), ImageChops.multiply(visible, erased))
    data = bytearray(owners.tobytes())
    queue = deque(i for i, value in enumerate(data) if value)
    while queue and total:
        position = queue.popleft()
        x, y = position % width, position // width
        for neighbor in (position-1 if x else -1, position+1 if x+1<width else -1,
                         position-width if y else -1, position+width if y+1<height else -1):
            if neighbor >= 0 and not data[neighbor]:
                data[neighbor] = data[position]
                total -= bool(needed[neighbor])
                queue.append(neighbor)
    if total:
        raise ValueError('No existing body layer can own the generated backing.')
    return Image.frombytes('L', mask.size, data)


def split_arms(reference, aligned, layers, landmarks):
    size = reference.size
    old_body = {name: image for name, image in layers.items() if name in BODY}
    if not old_body:
        raise ValueError('The PSD has no body clothing to split into arms.')
    composite = composite_layers(old_body)
    alpha = composite.getchannel('A')
    visible = alpha.point(lambda v: 255 if v else 0)
    protected = protected_pixels(layers)
    generated_fg, matte = foreground_mask(aligned)
    near_background = maximum_difference(aligned, Image.new('RGB', size, matte['rgb'])).point(
        lambda d: 255 if d <= matte['tolerance'] else 0)
    for box in landmarks['backgroundGaps']:
        generated_fg = ImageChops.subtract(generated_fg, ImageChops.multiply(rectangle_mask(size, box), near_background))
    delta = maximum_difference(reference.filter(ImageFilter.GaussianBlur(1.4)), aligned.filter(ImageFilter.GaussianBlur(1.4)))
    masks = {name: select_arm(delta, visible, generated_fg,
                              ImageChops.subtract(rectangle_mask(size, spec['box']), protected), spec)
             for name, spec in landmarks['arms'].items()}
    mask = ImageChops.lighter(*masks.values())
    # Paint can be hidden only where the extracted source is opaque. Leaving
    # backing transparent under its translucent silhouette preserves the matte.
    fill = ImageChops.multiply(ImageChops.multiply(generated_fg, mask), alpha.point(lambda a:255 if a==255 else 0))
    owners = nearest_owners(old_body, mask, fill)
    backing = unmatte_white(aligned, generated_fg, enclosed_gaps=True)
    empty = Image.new('RGBA', size)
    new_layers = dict(layers)
    for rank, (name, original) in enumerate(old_body.items(), 1):
        assigned = ImageChops.multiply(fill, owners.point(lambda value:255 if value == rank else 0))
        updated = Image.composite(empty, original, mask)
        updated.paste(backing, (0, 0), assigned)
        new_layers[name] = updated
    arms = {name: Image.composite(composite, empty, selected) for name, selected in masks.items()}
    # At the neutral pose this also guarantees the body stack is unchanged
    # under any face, hair or expression, regardless of layer visibility.
    restored = composite_layers({**{name:new_layers[name] for name in old_body}, **arms})
    error = maximum_difference(composite, restored).getextrema()[1]
    if error:
        raise ValueError(f'Arms changed the original neutral body composite (RGBA error {error}).')
    new_layers.update(arms)
    order = dict.fromkeys(item['target'] for item in read_json(LAYER_MAP)['layers'])
    return {name:new_layers[name] for name in order if name in new_layers}, masks, fill


def registered_result(args, source, source_hash):
    request_file = args.request / 'request.json'
    request = read_json(request_file)
    if (file_hash(request_file) != args.request_sha256 or request.get('jobId') != args.job_id
            or bool(request.get('front')) != args.front
            or request.get('sourceSha256') != source_hash or request.get('psdSha256') != args.psd_sha256
            or request.get('layerSha256') != layer_hash(args.layer_dir, LAYER_MAP)):
        raise ValueError('The arm request or current PSD changed. Prepare a fresh arm request.')
    for filename, key in [('input.png', 'inputSha256'), ('mask.png', 'maskSha256'), ('prompt.txt', 'promptSha256')]:
        if file_hash(args.request/filename) != request[key]:
            raise ValueError(f'The arm request file changed: {filename}.')
    raw = args.output / 'result.png'
    shutil.copyfile(args.result, raw)
    with Image.open(raw) as image:
        if image.format != 'PNG' or abs(image.width/image.height/(source.width/source.height)-1) > .01:
            raise ValueError('The result must be a PNG with the original aspect ratio.')
        result = image.convert('RGBA')
    reference = Image.open(args.request/'input.png').convert('RGBA')
    foreground, _ = foreground_mask(comparison_image(reference))
    protected = ImageChops.multiply(foreground, Image.open(args.request/'mask.png').getchannel('A'))
    band = Image.new('RGBA', source.size)
    band.putalpha(protected)
    alignment = alignment_check(reference, result, band, 24)
    if not alignment['pass']:
        raise ValueError(f'The arm result cannot be registered within the allowed shift and scale: {alignment}.')
    return request, reference, result, alignment, file_hash(raw)


def import_result(args, source, source_hash):
    request, reference, result, alignment, result_hash = registered_result(args, source, source_hash)
    landmarks = validate_landmarks(request, source.size)
    aligned = comparison_image(compensate_result(reference, result, alignment, 1))
    layers = load_layers(args.layer_dir, source.size)
    revised, masks, fill = split_arms(source.convert('RGB'), aligned, layers, landmarks)
    neutral = composite_layers(revised)
    if maximum_difference(composite_layers(layers), neutral).getextrema()[1]:
        raise ValueError('The reconstructed neutral PSD changed outside the arm split.')
    directory, hashes = save_layers(args, {name: art for name, art in revised.items() if name in BODY or name in ARMS})
    for name, mask in masks.items():
        mask.save(args.output/f'{name}-mask.png')
    parts = [directory/f'{name}.png' for name in ARMS]
    contact = args.output/'arms.jpg'
    make_contact_sheet(parts, contact)
    body = args.output/'arms-hidden.png'
    composite_layers(revised, excluded=ARMS).save(body)
    neutral.save(args.output/'neutral.png')
    report = args.output/'report.json'
    dump(report, {'schemaVersion': 1, 'jobId': args.job_id, 'sourceSha256': source_hash,
                  'psdSha256': args.psd_sha256, 'requestSha256': args.request_sha256,
                  'resultSha256': result_hash, 'alignment': alignment, 'canvas': list(source.size),
                  'arms': {name: {**landmarks['arms'][name], 'pixels': masks[name].histogram()[255]} for name in ARMS},
                  'backingPixels': fill.histogram()[255], 'layers': hashes,
                  'staticConservation': {'pass': True, 'maximumChannelDifference': 0}})
    return {'report': str(report), 'sha256': file_hash(report), 'layers': str(directory),
            'psdSha256': args.psd_sha256, 'contactSheet': str(contact), 'armsHidden': str(body)}


def save_layers(args, artwork):
    directory = args.output / 'layers'
    directory.mkdir()
    hashes = {}
    # Retain processed structural files, including the original mouth.png
    # fallback. The repair also inherits the active expression artwork.
    for entry in read_json(LAYER_MAP)['layers']:
        name, filename = entry['target'], entry['source']
        original = args.layer_dir / filename
        output = directory / filename
        if filename in EXPRESSION_FILES:
            continue
        if name in artwork:
            if name in (*ARMS, *FRONT_ARMS) and not artwork[name].getchannel('A').point(lambda v: 255 if v > 16 else 0).getbbox():
                raise ValueError(f'{name} has no visible art; sample quality is insufficient.')
            artwork[name].save(output, optimize=True)
        elif original.is_file():
            shutil.copyfile(original, output)
        else:
            continue
        hashes[filename] = file_hash(output)
    return directory, hashes


def front_contour(data, size, name):
    points = data.get('arms', {}).get(name, [])
    if (not isinstance(points, list) or len(points) < 3 or any(
            not isinstance(point, list) or len(point) != 2 or any(type(v) is not int for v in point)
            or not (0 <= point[0] < size[0] and 0 <= point[1] < size[1]) for point in points)):
        raise ValueError(f'{name}: provide an in-canvas polygon around the drawn arm.')
    scale = 3
    mask = Image.new('L', (scale*size[0], scale*size[1]))
    ImageDraw.Draw(mask).polygon([(scale*x+1, scale*y+1) for x, y in points], fill=255)
    return mask.resize(size, Image.Resampling.BOX)


def import_front(args, source, source_hash):
    request, reference, result, alignment, result_hash = registered_result(args, source, source_hash)
    contour_file = args.output / 'contours.json'
    shutil.copyfile(args.contours, contour_file)
    data = read_json(contour_file)
    if (not isinstance(data, dict) or data.get('schemaVersion') != 1 or data.get('canvas') != list(result.size)
            or not isinstance(data.get('arms'), dict) or set(data['arms']) != set(FRONT_ARMS)):
        raise ValueError('Front arm contours must have schemaVersion 1, the result PNG canvas and both front-arm names.')
    contours = {name: front_contour(data, result.size, name) for name in FRONT_ARMS}
    overlap = ImageChops.darker(*contours.values()).point(lambda value: 255 if value >= 128 else 0)
    if overlap.getbbox():
        raise ValueError('Draw a separate visible contour per arm, with no area shared by both.')

    allowed = ImageChops.invert(Image.open(args.request / 'mask.png').getchannel('A'))
    aligned = comparison_image(compensate_result(reference, result, alignment, 1))
    reference_rgb = comparison_image(reference)
    foreground, _ = foreground_mask(aligned)
    foreground_art = unmatte_white(aligned, foreground)
    art = foreground_art.copy()
    art.paste(aligned.convert('RGBA'), (0, 0), reference.getchannel('A'))
    delta = maximum_difference(reference_rgb.filter(ImageFilter.GaussianBlur(1)), aligned.filter(ImageFilter.GaussianBlur(1)))
    changed = delta.point(lambda value: 255 if value > 20 else 0)
    layers = load_layers(args.layer_dir, source.size, front=True)
    front_layers = {}
    metrics = {}
    empty = Image.new('RGBA', source.size)
    for name, contour in contours.items():
        mask = ImageChops.multiply(compensate_result(reference, contour, alignment, 1), allowed)
        layer = art.copy()
        alpha = ImageChops.multiply(art.getchannel('A'), mask)
        layer.putalpha(alpha)
        pixels = alpha.point(lambda value: 255 if value > 16 else 0)
        area = pixels.histogram()[255]
        difference = ImageChops.multiply(pixels, changed).histogram()[255]
        if not area or difference / area < .15:
            raise ValueError(f'{name}: the contour contains too little new artwork.')
        x, y = request['shoulders'][name]
        radius = max(4, round(source.width * .023))
        shoulder_box = (max(0, int(x-radius)), max(0, int(y-radius)),
                        min(source.width, int(x+radius+1)), min(source.height, int(y+radius+1)))
        if not pixels.crop(shoulder_box).getbbox():
            raise ValueError(f'{name}: the artwork is too far from the original shoulder.')
        pixels.save(args.output / f'{name}-mask.png')
        front_layers[name] = Image.composite(layer, empty, alpha.point(lambda value: 255 if value else 0))
        metrics[name] = {'shoulder': [x, y], 'pixels': area, 'changedPixels': difference, 'bounds': pixels.getbbox()}

    directory, hashes = save_layers(args, front_layers)
    composite_layers(layers).save(args.output / 'neutral.png')
    order = [entry['target'] for entry in read_json(LAYER_MAP)['layers']]
    combined = {name: art for name in order if (art := front_layers.get(name, layers.get(name))) is not None}
    posed = args.output / 'arms-front.png'
    composite_layers(combined, excluded=ARMS).save(posed)
    contact = args.output / 'arms-front.jpg'
    thumbnails = args.output / 'close-ups'
    thumbnails.mkdir()
    for name, layer in front_layers.items():
        layer.crop(layer.getbbox()).save(thumbnails / f'{name}.png')
    make_contact_sheet([thumbnails/f'{name}.png' for name in FRONT_ARMS], contact)
    report = args.output / 'report.json'
    dump(report, {'schemaVersion': 1, 'jobId': args.job_id, 'sourceSha256': source_hash, 'front': True,
                  'psdSha256': args.psd_sha256, 'requestSha256': args.request_sha256,
                  'resultSha256': result_hash, 'contoursSha256': file_hash(contour_file),
                  'alignment': alignment, 'canvas': list(source.size), 'arms': request['arms'],
                  'frontArms': metrics, 'layers': hashes, 'staticConservation': {'pass': True, 'maximumChannelDifference': 0}})
    return {'report': str(report), 'sha256': file_hash(report), 'layers': str(directory), 'front': True,
            'psdSha256': args.psd_sha256, 'contactSheet': str(contact), 'armsFront': str(posed)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['requests', 'import'])
    for name in ['source', 'layer-dir', 'output', 'landmarks', 'request', 'result', 'arm-proof', 'contours']:
        parser.add_argument(f'--{name}', type=Path, required=name in ('source', 'layer-dir', 'output'))
    for name in ['job-id', 'source-sha256', 'psd-sha256', 'request-sha256']:
        parser.add_argument(f'--{name}', required=name != 'request-sha256')
    parser.add_argument('--front', action='store_true')
    args = parser.parse_args()
    source_hash = file_hash(args.source)
    if source_hash != args.source_sha256:
        raise ValueError('The registered source image changed.')
    source = Image.open(args.source).convert('RGBA')
    action = (front_request if args.front else request) if args.stage == 'requests' else (import_front if args.front else import_result)
    print(json.dumps(action(args, source, source_hash)))


if __name__ == '__main__':
    main()
