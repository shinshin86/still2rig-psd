import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { PROJECT_ROOT } from '../src/utils.mjs';

test('solid_face_interior fills peeled interior holes while preserving the outer face inset', () => {
  const script = `
import json, sys
from PIL import Image, ImageDraw
sys.path.insert(0, ${JSON.stringify(path.join(PROJECT_ROOT, 'scripts'))})
from expression_masks import fill_interior_holes, solid_face_interior, whole_eye_mask, cheek_mask, overlay_mask

size = (160, 160)
face = Image.new("RGBA", size, (0, 0, 0, 0))
draw = ImageDraw.Draw(face)
draw.ellipse((24, 20, 136, 140), fill=(250, 224, 210, 255))
# Punch peeled interior holes at both eyes, nose, and mouth (as layer peeling produces).
draw.rectangle((48, 62, 66, 76), fill=(0, 0, 0, 0))
draw.rectangle((94, 62, 112, 76), fill=(0, 0, 0, 0))
draw.rectangle((78, 86, 82, 92), fill=(0, 0, 0, 0))
draw.rectangle((70, 108, 90, 114), fill=(0, 0, 0, 0))

eyewhite = Image.new("RGBA", size, (0, 0, 0, 0))
d_eye = ImageDraw.Draw(eyewhite)
d_eye.rectangle((48, 62, 66, 76), fill=(255, 255, 255, 255))
d_eye.rectangle((94, 62, 112, 76), fill=(255, 255, 255, 255))

eyebrow = Image.new("RGBA", size, (0, 0, 0, 0))
d_brow = ImageDraw.Draw(eyebrow)
d_brow.rectangle((48, 52, 68, 56), fill=(90, 60, 50, 255))
d_brow.rectangle((92, 52, 112, 56), fill=(90, 60, 50, 255))

mouth = Image.new("RGBA", size, (0, 0, 0, 0))
ImageDraw.Draw(mouth).rectangle((70, 108, 90, 114), fill=(180, 90, 90, 255))

# Add wide outer eyelashes reaching close to the cheek contour.
eyelash = Image.new("RGBA", size, (0, 0, 0, 0))
d_lash = ImageDraw.Draw(eyelash)
d_lash.rectangle((27, 64, 66, 68), fill=(40, 20, 15, 255))
d_lash.rectangle((94, 64, 133, 68), fill=(40, 20, 15, 255))

layers = {"face": face, "eyewhite": eyewhite, "eyelash": eyelash, "eyebrow": eyebrow, "mouth_close": mouth}
interior = solid_face_interior(layers, size)
eyes = whole_eye_mask(layers, size)
cheeks = cheek_mask(layers, size)
tears = overlay_mask(layers, size, "tears")

# Also check edge-touching silhouette safety.
edge_face = Image.new("L", (40, 40), 0)
ImageDraw.Draw(edge_face).rectangle((0, 0, 30, 30), fill=255)
ImageDraw.Draw(edge_face).rectangle((10, 10, 18, 18), fill=0)
filled_edge = fill_interior_holes(edge_face)

print(json.dumps({
  "interiorAtLeftEye": interior.getpixel((57, 69)),
  "interiorAtRightEye": interior.getpixel((103, 69)),
  "interiorAtNose": interior.getpixel((80, 89)),
  "interiorAtMouth": interior.getpixel((80, 111)),
  "interiorAtOuterEdge": interior.getpixel((25, 80)),
  "eyesAtLeftEye": eyes.getpixel((57, 69)),
  "eyesAtRightEye": eyes.getpixel((103, 69)),
  "eyesAtWideLeftLash": eyes.getpixel((28, 66)),
  "eyesAtWideRightLash": eyes.getpixel((132, 66)),
  "eyesAtLowerOuterCheek": eyes.getpixel((25, 92)),
  "cheeksVisible": cheeks.getbbox() is not None,
  "tearsVisible": tears.getbbox() is not None,
  "edgeHoleFilled": filled_edge.getpixel((14, 14)),
  "edgeOutsideKeptZero": filled_edge.getpixel((35, 35)),
}))
`;
  const result = spawnSync('python3', ['-c', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.interiorAtLeftEye, 255);
  assert.equal(out.interiorAtRightEye, 255);
  assert.equal(out.interiorAtNose, 255);
  assert.equal(out.interiorAtMouth, 255);
  assert.equal(out.interiorAtOuterEdge, 0);
  assert.equal(out.eyesAtLeftEye, 255);
  assert.equal(out.eyesAtRightEye, 255);
  assert.equal(out.eyesAtWideLeftLash, 255);
  assert.equal(out.eyesAtWideRightLash, 255);
  assert.equal(out.eyesAtLowerOuterCheek, 0);
  assert.equal(out.cheeksVisible, true);
  assert.equal(out.tearsVisible, true);
  assert.equal(out.edgeHoleFilled, 255);
  assert.equal(out.edgeOutsideKeptZero, 0);
});
