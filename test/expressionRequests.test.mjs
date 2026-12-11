import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, test } from 'node:test';
import { readPngRgba } from '../src/psd.mjs';
import { readPsd, writePsdBuffer } from 'ag-psd';
import { PROJECT_ROOT, STATE_ROOT } from '../src/utils.mjs';

const roots = [];

function run(...args) {
  return spawnSync(process.execPath, [path.join(PROJECT_ROOT, 'bin', 'still2rig-psd.mjs'), ...args], {
    cwd: PROJECT_ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
  });
}

function ok(...args) {
  const result = run(...args);
  const report = path.join(STATE_ROOT, 'jobs', args[1] || '', 'generated-expressions', 'report.json');
  assert.equal(result.status, 0, result.stderr + (result.status !== 0 && fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : ''));
  return JSON.parse(result.stdout);
}

function python(script, ...args) {
  const result = spawnSync('python3', [path.join(PROJECT_ROOT, 'test', script), ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

function fixture(...args) {
  fs.mkdirSync(STATE_ROOT, { recursive: true });
  const fixtureRoot = fs.mkdtempSync(path.join(STATE_ROOT, 'test-expression-'));
  roots.push(fixtureRoot);
  const layers = path.join(fixtureRoot, 'layers');
  python('generate_fixture.py', '--output', layers, '--without-expressions', ...args);
  const id = `expressions-${process.pid}-${Date.now()}`;
  const job = ok('prepare', path.join(layers, 'face.png'), '--name', id);
  const root = path.join(STATE_ROOT, 'jobs', id);
  roots.push(root);
  const archive = path.join(fixtureRoot, 'fixture.zip');
  python('make_result_bundle.py', '--layers', layers, '--archive', archive, '--input-sha256', job.input.sha256, '--job', id);
  ok('import', id, archive);
  ok('finalize', id);
  const requestDir = path.join(root, 'expression-requests');
  return { id, root, layers, requestDir, resultDir: path.join(requestDir, 'results') };
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

test('verified source-conserving overrides retain faint matte coverage and reject changed inputs', () => {
  const f = fixture();
  const directory = path.join(f.root,'synthetic-conserved'); fs.mkdirSync(directory);
  const file = path.join(directory,'back hair.png');
  fs.copyFileSync(path.join(f.layers,'back hair.png'),file);
  const edit = spawnSync('python3',['-c','from PIL import Image; import sys; p=sys.argv[1]; im=Image.open(p).convert("RGBA"); im.putpixel((0,0),(70,30,10,12)); im.save(p)',file]);
  assert.equal(edit.status,0);
  const jobFile = path.join(f.root,'job.json');
  const job = JSON.parse(fs.readFileSync(jobFile));
  const report = path.join(directory,'report.json');
  fs.writeFileSync(report,JSON.stringify({sourceSha256:job.input.sha256,staticConservation:{pass:true},
    outputLayers:{'back hair':createHash('sha256').update(fs.readFileSync(file)).digest('hex')}}));
  job.split = {'split-rig-layers':{layers:path.relative(PROJECT_ROOT,directory),report:path.relative(PROJECT_ROOT,report)}};
  fs.writeFileSync(jobFile,JSON.stringify(job));
  ok('repair',f.id,'--layer-overrides',directory);
  const current = JSON.parse(fs.readFileSync(jobFile));
  const output = path.join(PROJECT_ROOT,path.dirname(path.dirname(current.result.repairs.at(-1).after.qaReport)),'processed','layers','back hair.png');
  assert.deepEqual([...readPngRgba(output).data.subarray(0,4)],[70,30,10,12]);
  fs.appendFileSync(file,'changed');
  assert.match(run('repair',f.id,'--layer-overrides',directory).stderr,/Conserved overrides changed/);
});

test('a copied conserved directory keeps faint coverage except on redrawn pixels', () => {
  const f = fixture();
  const directory = path.join(f.root,'synthetic-conserved'); fs.mkdirSync(directory);
  const faint = (file, x) => {
    const edit = spawnSync('python3',['-c','from PIL import Image; import sys; p=sys.argv[1]; im=Image.open(p).convert("RGBA"); im.putpixel((int(sys.argv[2]),0),(70,30,10,12)); im.save(p)',file,String(x)]);
    assert.equal(edit.status,0);
  };
  const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  for (const name of ['back hair','topwear']) {
    fs.copyFileSync(path.join(f.layers,`${name}.png`),path.join(directory,`${name}.png`));
    faint(path.join(directory,`${name}.png`),0);
  }
  const jobFile = path.join(f.root,'job.json');
  const job = JSON.parse(fs.readFileSync(jobFile));
  const report = path.join(directory,'report.json');
  fs.writeFileSync(report,JSON.stringify({sourceSha256:job.input.sha256,staticConservation:{pass:true},
    outputLayers:Object.fromEntries(['back hair','topwear'].map(name=>[name,hash(path.join(directory,`${name}.png`))]))}));
  job.split = {'split-rig-layers':{layers:path.relative(PROJECT_ROOT,directory),report:path.relative(PROJECT_ROOT,report)}};
  fs.writeFileSync(jobFile,JSON.stringify(job));
  // Replace one layer in a copy, as a hair fix would.
  const copy = path.join(f.root,'hair-fix'); fs.mkdirSync(copy);
  for (const name of ['back hair','topwear']) fs.copyFileSync(path.join(directory,`${name}.png`),path.join(copy,`${name}.png`));
  faint(path.join(copy,'back hair.png'),1);
  ok('repair',f.id,'--layer-overrides',copy);
  const current = JSON.parse(fs.readFileSync(jobFile));
  const layers = path.join(PROJECT_ROOT,path.dirname(path.dirname(current.result.repairs.at(-1).after.qaReport)),'processed','layers');
  assert.deepEqual([...readPngRgba(path.join(layers,'topwear.png')).data.subarray(0,4)],[70,30,10,12]);
  // In the replaced layer, the untouched faint pixel stays and the new one is cleaned.
  const hair = readPngRgba(path.join(layers,'back hair.png')).data;
  assert.deepEqual([...hair.subarray(0,4)],[70,30,10,12]);
  assert.equal(hair[7],0);
});

test('assembly registration only accepts previously imported adopted eyes and retains its provenance', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const imported = ok('import-expressions', f.id);
  ok('repair', f.id, '--expressions', imported.outputDir);
  const registered = ok('repair', f.id, '--expressions', imported.outputDir, '--register-adopted-eyes');
  const job = JSON.parse(fs.readFileSync(path.join(f.root,'job.json')));
  const latest = job.result.repairs.at(-1);
  const snapshot = path.join(PROJECT_ROOT,latest.options.expressions);
  const receipt = JSON.parse(fs.readFileSync(path.join(snapshot,'assembly-registration.json')));
  assert.match(receipt.inputSha256,/^[a-f0-9]{64}$/);
  assert.match(receipt.adoptedSha256,/^[a-f0-9]{64}$/);
  assert.equal(receipt.horizontalToleranceNative,8);
  assert.equal(receipt.maximumShiftNative,12);
  assert.equal(registered.qa.checks.expressionRegistration,true);
  const inherited = ok('repair',f.id);
  assert.equal(inherited.qa.checks.expressionRegistration,true);
  const source = path.join(PROJECT_ROOT,imported.outputDir,'eye_close.png');
  const mutation = spawnSync('python3',['-c','from PIL import Image; import sys; p=sys.argv[1]; im=Image.open(p).convert("RGBA"); im.putpixel((37,34),(0,255,0,255)); im.save(p)',source]);
  assert.equal(mutation.status,0);
  assert.match(run('repair',f.id,'--expressions',imported.outputDir,'--register-adopted-eyes').stderr,/previously imported and adopted/);
});

test('requests use the current neutral PSD canvas, face crops, alpha masks and relative provenance', () => {
  const f = fixture();
  // Source dimensions intentionally differ, as they do after See-through padding.
  const resized = spawnSync('python3', ['-c', 'from PIL import Image; import sys; p=sys.argv[1]; Image.open(p).resize((60,80)).save(p)', path.join(f.root, 'input', 'source.png')]);
  assert.equal(resized.status, 0);
  const result = ok('expression-requests', f.id);
  assert.deepEqual(result.canvas, [96, 96]);
  assert.match(result.next, /expression-candidates/);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  assert.equal(requests.schemaVersion, 2);
  assert.equal(requests.jobId, f.id);
  assert.match(requests.layerSha256, /^[0-9a-f]{64}$/);
  assert.ok(!path.isAbsolute(requests.layerDir));
  for (const name of ['eye_close', 'mouth_open']) {
    const item = requests.variants[name];
    const input = readPngRgba(path.join(f.requestDir, item.input));
    const mask = readPngRgba(path.join(f.requestDir, item.mask));
    assert.deepEqual([input.width, input.height], item.size);
    assert.equal(input.width, input.height);
    assert.equal(mask.data[3], 255);
    assert.equal(input.width, (item.cropBox[2] - item.cropBox[0] + item.padding[0] + item.padding[2]) * item.scale);
    assert.equal(input.height, (item.cropBox[3] - item.cropBox[1] + item.padding[1] + item.padding[3]) * item.scale);
    assert.equal(item.scale, Math.min(4, Math.ceil(1024 / Math.max(item.cropBox[2] - item.cropBox[0], item.cropBox[3] - item.cropBox[1]))));
    assert.deepEqual([mask.width, mask.height], item.size);
    const alphas = Array.from(mask.data).filter((_, index) => index % 4 === 3);
    assert.ok(alphas.includes(0) && alphas.includes(255));
    assert.ok(fs.existsSync(path.join(f.requestDir, item.prompt)));
    assert.ok(fs.existsSync(path.join(f.requestDir, item.underlay)));
    assert.equal(item.result, `results/${name}.png`);
    // The input must show the neutral closed mouth on the PSD's canvas.
    const mouth = readPngRgba(path.join(f.root, 'processed', 'layers', 'mouth.png'));
    for (let y = 0; y < mouth.height; y += 1) {
      for (let x = 0; x < mouth.width; x += 1) {
        const offset = (y * mouth.width + x) * 4;
        if (mouth.data[offset + 3] !== 255) continue;
        const cropOffset = (((y - item.cropBox[1] + item.padding[1]) * item.scale + Math.floor(item.scale / 2)) * input.width
          + (x - item.cropBox[0] + item.padding[0]) * item.scale + Math.floor(item.scale / 2)) * 4;
        assert.equal(input.data[cropOffset + 3], 255);
        for (let c = 0; c < 3; c += 1) assert.ok(Math.abs(input.data[cropOffset + c] - mouth.data[offset + c]) <= 40);
      }
    }
  }
  assert.match(fs.readFileSync(path.join(f.requestDir, 'README.md'), 'utf8'), /permission/);
});

test('mouth artwork is taken only from the face interior, never from a redrawn chin outline', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  // The generator also darkens the chin edge (face rows 65-66) where the
  // mouth mask reaches it on this small face.
  const item = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json'))).variants.mouth_open;
  const chin = spawnSync('python3', ['-c', `
from PIL import Image, ImageDraw
import sys, json
p, mask_file, item = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
im = Image.open(p).convert('RGBA'); mask = Image.open(mask_file).getchannel('A')
s, (left, top) = item['scale'], (item['cropBox'][0] - item['padding'][0], item['cropBox'][1] - item['padding'][1])
for y in range((65 - top) * s, (67 - top) * s):
    for x in range(im.width):
        if mask.getpixel((x, y)) == 0: im.putpixel((x, y), (80, 30, 25, 255))
im.save(p)`, path.join(f.resultDir, 'mouth_open.png'), path.join(f.requestDir, item.mask), JSON.stringify(item)]);
  assert.equal(chin.status, 0, chin.stderr);
  const imported = ok('import-expressions', f.id);
  const mouth = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, 'mouth_open.png'));
  let inside = 0;
  for (let y = 0; y < mouth.height; y += 1) {
    for (let x = 0; x < mouth.width; x += 1) {
      if (!mouth.data[(y * mouth.width + x) * 4 + 3]) continue;
      assert.ok(y < 63, `mouth artwork at (${x}, ${y}) lies on the chin outline`);
      inside += 1;
    }
  }
  assert.ok(inside > 0);
});

test('drops skin matching the underlay and keeps only registered mouth and eyelid artwork through QA', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const imported = ok('import-expressions', f.id);
  for (const name of imported.accepted) {
    const output = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, `${name}.png`));
    let visible = 0;
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 96; x += 1) {
        const ink = name === 'mouth_open'
          ? x >= 42 && x <= 54 && y >= 49 && y <= 54
          : ((x >= 31 && x <= 43) || (x >= 53 && x <= 65)) && y >= 33 && y <= 36;
        const alpha = output.data[(y * 96 + x) * 4 + 3];
        const nearInk = name === 'mouth_open'
          ? x >= 41 && x <= 55 && y >= 48 && y <= 55
          : ((x >= 30 && x <= 44) || (x >= 52 && x <= 66)) && y >= 32 && y <= 37;
        if (ink) assert.ok(alpha >= 200, `${name} ink ${x},${y}`);
        if (!nearInk) assert.ok(alpha <= 16, `${name} skin ${x},${y}`);
        if (alpha > 16) visible += 1;
      }
    }
    const expected = name === 'mouth_open' ? 78 : 104;
    assert.ok(visible >= expected && visible <= expected * 1.5);
  }
  const repaired = ok('repair', f.id, '--expressions', imported.outputDir);
  assert.equal(repaired.qa.checks.expressionArtwork, true);
  assert.equal(repaired.qa.checks.expressionRegistration, true);
  assert.equal(repaired.qa.productionReady, true);
});

test('explicit framing reuse preserves generated coordinates when face and ear ownership changes', () => {
  const f = fixture();
  const first = ok('expression-requests', f.id);
  const before = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  const moved = spawnSync('python3', ['-c',
    'from PIL import Image; from pathlib import Path; import sys; p=Path(sys.argv[1]); face=Image.open(p/"face.png").convert("RGBA"); ears=Image.new("RGBA",face.size); ears.paste(face.crop((24,15,28,68)),(24,15)); face.paste((0,0,0,0),(24,15,28,68)); face.save(p/"face.png"); ears.save(p/"ears.png")',
    path.join(PROJECT_ROOT, first.layerDir)]);
  assert.equal(moved.status, 0, moved.stderr?.toString());
  const continued = ok('expression-requests', f.id, '--reuse-framing');
  const after = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  assert.notEqual(after.layerSha256, before.layerSha256);
  assert.match(continued.framingReuse.previousRequestsSha256, /^[0-9a-f]{64}$/);
  for (const name of ['eye_close', 'mouth_open']) {
    assert.deepEqual(after.variants[name].cropBox, before.variants[name].cropBox);
    assert.equal(after.variants[name].inputSha256, before.variants[name].inputSha256);
  }
  const malformed = {...after, canvas: [1, 1]};
  fs.writeFileSync(path.join(f.requestDir, 'requests.json'), JSON.stringify(malformed));
  assert.match(run('expression-requests', f.id, '--reuse-framing').stderr, /framing does not match/);
});

test('excludes overlapping front hair, headwear and eyewear from requests and imported eyelids', () => {
  const f = fixture('--hair-over-eyes');
  assert.ok(fs.existsSync(path.join(f.root, 'processed', 'layers', 'headwear.png')));
  assert.ok(fs.existsSync(path.join(f.root, 'processed', 'layers', 'eyewear.png')));
  ok('expression-requests', f.id);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  const item = requests.variants.eye_close;
  const input = readPngRgba(path.join(f.requestDir, item.input));
  const index = (((34 - item.cropBox[1] + item.padding[1]) * item.scale + 2) * input.width + (37 - item.cropBox[0] + item.padding[0]) * item.scale + 2) * 4;
  assert.deepEqual(Array.from(input.data.slice(index, index + 4)), [30, 120, 150, 255]);
  const underlay = readPngRgba(path.join(f.requestDir, item.underlay));
  assert.deepEqual(Array.from(underlay.data.slice(index, index + 4)), [250, 205, 175, 255]);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const imported = ok('import-expressions', f.id);
  const eye = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, 'eye_close.png'));
  for (let offset = 0; offset < eye.data.length; offset += 4) {
    if (eye.data[offset + 3] > 250) for (let c = 0; c < 3; c += 1) assert.ok(Math.abs(eye.data[offset + c] - [80, 30, 25][c]) < 5);
  }
});

test('removes isolated speckles and uses configurable soft alpha for low-contrast edges', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'speckle');
  const filtered = ok('import-expressions', f.id);
  assert.equal(filtered.variants.eye_close.removedNoisePixels, 16);
  assert.equal(filtered.variants.mouth_open.removedNoisePixels, 16);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'soft');
  const imported = ok('import-expressions', f.id);
  const mouth = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, 'mouth_open.png'));
  const alpha = mouth.data[(48 * 96 + 48) * 4 + 3];
  assert.ok(alpha > 0 && alpha < 255);
  ok('import-expressions', f.id, '--artwork-threshold', '20');
  const strict = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, 'mouth_open.png'));
  assert.ok(strict.data[(48 * 96 + 48) * 4 + 3] <= 20);
  assert.match(run('import-expressions', f.id, '--artwork-threshold', 'NaN').stderr, /Artwork threshold must be/);
  assert.match(run('import-expressions', f.id, '--minimum-component-pixels', '0').stderr, /at least 1/);
});

test('records an explicitly relaxed import without declaring production readiness', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'skin-patch');
  const imported = ok('import-expressions', f.id, '--only', 'eye_close', '--max-outside-mean', '255', '--max-outside-p99', '255', '--max-band-local-mean', '255', '--max-band-flat-mean', '255', '--review-note', 'Synthetic exception requiring visual review');
  assert.equal(imported.variants.eye_close.review.requiresReview, true);
  const repaired = ok('repair', f.id, '--expressions', imported.outputDir);
  assert.equal(repaired.qa.checks.expressionImportWithinDefaults, false);
  assert.equal(repaired.qa.productionReady, false);
  assert.equal(repaired.qa.expressionImportReview.eye_close.note, 'Synthetic exception requiring visual review');
  const again = ok('repair', f.id);
  assert.equal(again.qa.checks.expressionImportWithinDefaults, false);
});

test('in-mask edits become full-canvas registered layers and still pass through existing QA', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'inside');
  const imported = ok('import-expressions', f.id);
  assert.deepEqual(imported.accepted, ['eye_close', 'mouth_open']);
  assert.match(imported.next, /repair .* --expressions/);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  const face = readPngRgba(path.join(PROJECT_ROOT, requests.layerDir, 'face.png'));
  // Mouth artwork comes only from the face, at least 4 pixels inside its edge.
  const faceInterior = (x, y) => {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= face.width || py >= face.height || face.data[(py * face.width + px) * 4 + 3] < 240) return false;
    }
    return true;
  };
  for (const name of imported.accepted) {
    // Padding changes the registration sampling grid; bounded subpixel
    // compensation may introduce less than one RGB level of interpolation.
    assert.ok(imported.variants[name].meanAbsoluteDiff <= 1);
    const output = readPngRgba(path.join(PROJECT_ROOT, imported.outputDir, `${name}.png`));
    assert.deepEqual([output.width, output.height], [96, 96]);
    const item = requests.variants[name];
    const mask = readPngRgba(path.join(f.requestDir, item.mask));
    for (let y = 0; y < output.height; y += 1) {
      for (let x = 0; x < output.width; x += 1) {
        const cx = (x - item.cropBox[0] + item.padding[0]) * item.scale;
        const cy = (y - item.cropBox[1] + item.padding[1]) * item.scale;
        const allowed = cx >= 0 && cy >= 0 && cx < mask.width && cy < mask.height && mask.data[(cy * mask.width + cx) * 4 + 3] === 0
          && (name !== 'mouth_open' || faceInterior(x, y));
        const alpha = output.data[(y * output.width + x) * 4 + 3];
        if (allowed) assert.ok(alpha >= 200);
        else assert.equal(alpha, 0);
      }
    }
  }
  const repaired = ok('repair', f.id, '--expressions', imported.outputDir);
  assert.equal(repaired.qa.checks.expressionRegistration, true);
  assert.equal(typeof repaired.qa.checks.expressionArtwork, 'boolean');
  assert.deepEqual(repaired.build.previewExpressions, []);
  // Synthetic filled masks are registered but too broad for the mouth artwork check.
  assert.equal(repaired.qa.productionReady, false);
});

for (const [mode, error] of [['outside', /outside the mask changed.*mean=.*p99=|global image misalignment/], ['aspect', /aspect ratio differs/]]) {
  test(`rejects ${mode} changes and leaves a failure report`, () => {
    const f = fixture();
    ok('expression-requests', f.id);
    python('edit_expression_fixture.py', f.requestDir, f.resultDir, mode);
    const result = run('import-expressions', f.id);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
    const report = JSON.parse(fs.readFileSync(path.join(f.root, 'generated-expressions', 'report.json')));
    assert.equal(report.ok, false);
    assert.ok(!fs.existsSync(path.join(f.root, 'generated-expressions', 'eye_close.png')));
  });
}

test('accepts proportional resizing and reports small outside-mask recompression noise', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'resize');
  const resized = ok('import-expressions', f.id);
  assert.equal(resized.variants.eye_close.resultSize[0], resized.variants.eye_close.inputSize[0] * 2);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'noise');
  const noisy = ok('import-expressions', f.id);
  assert.ok(noisy.variants.eye_close.meanAbsoluteDiff > 0);
  const strict = run('import-expressions', f.id, '--max-outside-mean', '0');
  assert.notEqual(strict.status, 0);
  assert.match(strict.stderr, /outside the mask changed/);
});

test('rejects stale layer hashes and uses the latest repair', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'inside');
  ok('repair', f.id);
  assert.match(run('import-expressions', f.id).stderr, /Current layers changed.*Rerun expression-requests/);
  const request = ok('expression-requests', f.id);
  assert.match(request.layerDir, /repairs\/repair-001\/after\/processed\/layers$/);
  fs.appendFileSync(path.join(PROJECT_ROOT, request.layerDir, 'face.png'), Buffer.from('stale'));
  assert.match(run('import-expressions', f.id).stderr, /Current layers changed/);
});

test('neutral request compositing honors mouth_close overrides in the PSD layer map', () => {
  const f = fixture();
  const overrides = path.join(f.root, 'expression-overrides');
  fs.mkdirSync(overrides);
  // Valid closed-mouth ink replaces the source mouth via the normal repair path.
  const marker = spawnSync('python3', ['-c',
    'from PIL import Image, ImageDraw; import sys; im=Image.new("RGBA",(96,96)); ImageDraw.Draw(im).arc((40,46,56,55),10,170,fill=(12,34,56,255),width=3); im.save(sys.argv[1])',
    path.join(overrides, 'mouth_close.png')]);
  assert.equal(marker.status, 0);
  ok('repair', f.id, '--expressions', overrides);
  ok('expression-requests', f.id);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  const item = requests.variants.mouth_open;
  const input = readPngRgba(path.join(f.requestDir, item.input));
  // Compare independently composed/resized pixels, including Lanczos ringing
  // around the thin ink, rather than expecting the native color to survive.
  const expectedFile = path.join(overrides, 'expected-input.png');
  const expected = spawnSync('python3', ['-c',
    'from PIL import Image; import json,sys; sys.path.insert(0,"scripts"); from expression_requests_common import pad_image; face=Image.open(sys.argv[1]).convert("RGBA"); mouth=Image.open(sys.argv[2]).convert("RGBA"); item=json.loads(sys.argv[3]); pad_image(Image.alpha_composite(face,mouth).crop(tuple(item["cropBox"])),item.get("padding",[0,0,0,0])).resize(tuple(item["size"]),Image.Resampling.LANCZOS).save(sys.argv[4])',
    path.join(f.layers, 'face.png'), path.join(overrides, 'mouth_close.png'), JSON.stringify(item), expectedFile]);
  assert.equal(expected.status, 0);
  const expectedInput = readPngRgba(expectedFile);
  const index = (((54 - item.cropBox[1] + item.padding[1]) * item.scale + 2) * input.width + (48 - item.cropBox[0] + item.padding[0]) * item.scale + 2) * 4;
  assert.deepEqual(Array.from(input.data.slice(index, index + 4)), Array.from(expectedInput.data.slice(index, index + 4)));
});

test('imports a single result from DIR and rejects modified request masks and invalid thresholds', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  const alternate = path.join(f.root, 'alternate-results');
  python('edit_expression_fixture.py', f.requestDir, alternate, 'inside');
  fs.rmSync(path.join(alternate, 'mouth_open.png'));
  const imported = ok('import-expressions', f.id, alternate);
  assert.deepEqual(imported.accepted, ['eye_close']);
  assert.equal(imported.variants.mouth_open.status, 'missing');
  assert.match(run('import-expressions', f.id, alternate, '--max-outside-mean', 'NaN').stderr, /finite numbers/);
  fs.appendFileSync(path.join(f.requestDir, 'eye_close', 'mask.png'), Buffer.from('changed'));
  assert.match(run('import-expressions', f.id, alternate).stderr, /input, mask or underlay changed/);
  ok('expression-requests', f.id);
  fs.appendFileSync(path.join(f.requestDir, 'eye_close', 'underlay.png'), Buffer.from('changed'));
  assert.match(run('import-expressions', f.id, alternate).stderr, /input, mask or underlay changed/);
});

test('repair records and inherits overrides, resolves legacy records and supports explicit removal', () => {
  const f = fixture();
  const overrides = path.join(f.root, 'overrides');
  fs.mkdirSync(overrides);
  const changed = spawnSync('python3', ['-c',
    'from PIL import Image; import sys; im=Image.open(sys.argv[1]); r,g,b,a=im.split(); Image.merge("RGBA",(b,g,r,a)).save(sys.argv[2])',
    path.join(f.layers, 'topwear.png'), path.join(overrides, 'topwear.png')]);
  assert.equal(changed.status, 0);
  const first = ok('repair', f.id, '--layer-overrides', overrides);
  assert.match(first.options.layerOverrides, /\/overrides$/);
  const inherited = ok('repair', f.id, '--expressions', f.layers);
  assert.equal(inherited.inheritedOptions.fromRepair, first.repairId);
  assert.equal(inherited.options.expressions, path.relative(PROJECT_ROOT, f.layers));
  const currentTopwear = path.join(f.root, 'repairs', inherited.repairId, 'after', 'processed', 'layers', 'topwear.png');
  assert.deepEqual(readPngRgba(currentTopwear).data, readPngRgba(path.join(overrides, 'topwear.png')).data);
  const manifestFile = path.join(f.root, 'job.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  delete manifest.result.repairs.at(-1).options;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const legacy = ok('repair', f.id);
  assert.equal(legacy.inheritedOptions.legacy, true);
  fs.rmSync(path.join(overrides, 'topwear.png'));
  assert.match(run('repair', f.id).stderr, /Previous layer overrides are missing/);
  const cleared = ok('repair', f.id, '--no-layer-overrides', '--no-expressions');
  assert.equal(cleared.options.layerOverrides, null);
  assert.deepEqual(cleared.inheritedOptions, {});
  const rawTopwear = path.join(f.root, 'repairs', cleared.repairId, 'after', 'processed', 'layers', 'topwear.png');
  assert.deepEqual(readPngRgba(rawTopwear).data, readPngRgba(path.join(f.layers, 'topwear.png')).data);
});

for (const mode of ['shifted', 'scaled']) {
  test(`rejects globally ${mode} expression results`, () => {
    const f = fixture();
    ok('expression-requests', f.id);
    python('edit_expression_fixture.py', f.requestDir, f.resultDir, mode);
    const result = run('import-expressions', f.id);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /global image misalignment|outside the mask changed/);
    const report = JSON.parse(fs.readFileSync(path.join(f.root, 'generated-expressions', 'report.json')));
    if (mode === 'shifted') assert.equal(report.variants.eye_close.alignment.pass, false);
    const seam = run('import-expressions', f.id, '--protected-check', 'seam', '--read-only');
    assert.notEqual(seam.status, 0);
    if (mode === 'shifted') assert.equal(JSON.parse(seam.stdout).variants.eye_close.alignment.pass, false);
  });
}

test('ignores far context changes and input-transparent pixels outside the editable band', () => {
  const f = fixture('--without-back-hair');
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'context');
  const result = ok('import-expressions', f.id);
  assert.ok(result.variants.eye_close.meanAbsoluteDiff < 0.1);
  assert.equal(result.variants.eye_close.alignment.pass, true);
  const repaired = ok('repair', f.id, '--expressions', result.outputDir);
  assert.equal(repaired.qa.productionReady, true);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  assert.deepEqual(requests.variants.mouth_open.mouthLimits.open, repaired.qa.mouthArtwork.thresholds.open);
});

test('motion QA writes a failed report instead of crashing when eyewhite is missing', () => {
  const f = fixture();
  const file = path.join(f.root, 'output', `${f.id}.psd`);
  const psd = readPsd(new Uint8Array(fs.readFileSync(file)), { useImageData: true, skipThumbnail: true });
  psd.children = psd.children.filter((layer) => layer.name !== 'eyewhite');
  fs.writeFileSync(file, writePsdBuffer(psd));
  const result = run('motion-qa', f.id);
  assert.notEqual(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.equal(output.pass, false);
  assert.equal(output.checks.requiredFeatureLayers, false);
  assert.match(output.errors.join(' '), /eyewhite/);
  assert.ok(!result.stderr.includes('x0'));
  assert.ok(fs.existsSync(path.join(f.root, 'reports', 'motion-qa', 'motion-qa.json')));
});

test('repair inherits production art across layer repairs, honors preview replacement and explicit removal', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const art = ok('import-expressions', f.id);
  const first = ok('repair', f.id, '--expressions', art.outputDir);
  assert.equal(first.qa.productionReady, true);
  const overrides = path.join(f.root, 'overrides');
  fs.mkdirSync(overrides);
  fs.copyFileSync(path.join(f.layers, 'topwear.png'), path.join(overrides, 'topwear.png'));
  const inherited = ok('repair', f.id, '--layer-overrides', overrides);
  assert.equal(inherited.inheritedOptions.expressions, art.outputDir);
  assert.equal(inherited.inheritedOptions.fromRepair, first.repairId);
  assert.equal(inherited.qa.productionReady, true);
  for (const name of ['eye_close.png', 'mouth_open.png']) {
    const before = path.join(f.root, 'repairs', first.repairId, 'after', 'processed', 'layers', name);
    const after = path.join(f.root, 'repairs', inherited.repairId, 'after', 'processed', 'layers', name);
    assert.deepEqual(readPngRgba(before).data, readPngRgba(after).data);
  }
  const manifestFile = path.join(f.root, 'job.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  delete manifest.result.repairs.at(-1).options;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const legacy = ok('repair', f.id);
  assert.equal(legacy.inheritedOptions.legacy, true);
  assert.equal(legacy.inheritedOptions.expressions, art.outputDir);
  assert.equal(legacy.qa.productionReady, true);
  const previewDir = path.join(f.root, 'preview-expressions');
  fs.mkdirSync(previewDir);
  for (const name of ['eye_close.png', 'mouth_open.png']) fs.copyFileSync(path.join(PROJECT_ROOT, art.outputDir, name), path.join(previewDir, name));
  fs.rmSync(path.join(PROJECT_ROOT, art.outputDir, 'eye_close.png'));
  assert.match(run('repair', f.id).stderr, /Previous expression artwork is missing/);
  assert.match(run('repair', f.id, '--no-expressions', '--expressions', art.outputDir).stderr, /not both/);
  const replaced = ok('repair', f.id, '--preview-expressions', previewDir);
  assert.equal(replaced.options.expressions, null);
  assert.equal(replaced.options.previewExpressions, path.relative(PROJECT_ROOT, previewDir));
  assert.equal(replaced.qa.productionReady, false);
  const inheritedPreview = ok('repair', f.id);
  assert.equal(inheritedPreview.inheritedOptions.previewExpressions, path.relative(PROJECT_ROOT, previewDir));
  assert.equal(inheritedPreview.qa.checks.productionExpressions, false);
  const removed = ok('repair', f.id, '--no-expressions');
  assert.equal(removed.options.expressions, null);
  assert.equal(removed.options.previewExpressions, null);
  assert.equal(removed.qa.productionReady, false);
  assert.equal(ok('repair', f.id).options.expressions, null);
});

test('retains tiny supplied nose highlights and ink but removes below-threshold alpha', () => {
  const f = fixture();
  const overrides = path.join(f.root, 'overrides');
  fs.mkdirSync(overrides);
  const made = spawnSync('python3', ['-c',
    'from PIL import Image, ImageDraw; import sys; im=Image.new("RGBA",(96,96)); d=ImageDraw.Draw(im); d.rectangle((47,42,48,43), fill=(255,255,255,100)); d.rectangle((47,46,48,49),fill=(100,60,40,255)); im.putpixel((49,44),(255,255,255,16)); im.save(sys.argv[1])',
    path.join(overrides, 'nose.png')]);
  assert.equal(made.status, 0);
  const repaired = ok('repair', f.id, '--layer-overrides', overrides);
  const nose = readPngRgba(path.join(f.root, 'repairs', repaired.repairId, 'after', 'processed', 'layers', 'nose.png'));
  assert.equal(Array.from(nose.data).filter((value, index) => index % 4 === 3 && value > 16).length, 12);
  assert.equal(nose.data[(42 * 96 + 47) * 4 + 3], 100);
  assert.equal(nose.data[(47 * 96 + 47) * 4 + 3], 255);
  assert.equal(nose.data[(44 * 96 + 49) * 4 + 3], 0);
});

test('enlarges a normal-sized crop toward 1024 with the same mask and underlay scale', () => {
  const f = fixture('--scale', '8');
  ok('expression-requests', f.id);
  const requests = JSON.parse(fs.readFileSync(path.join(f.requestDir, 'requests.json')));
  for (const item of Object.values(requests.variants)) {
    assert.ok(item.scale > 1 && item.scale <= 4);
    assert.ok(Math.max(...item.size) >= 1024);
    const underlay = readPngRgba(path.join(f.requestDir, item.underlay));
    assert.deepEqual([underlay.width, underlay.height], item.size);
    assert.match(fs.readFileSync(path.join(f.requestDir, item.prompt), 'utf8'), new RegExp(`${item.size[0]}x${item.size[1]}`));
  }
});

test('compensates bounded subpixel shift and uniform scale before artwork extraction', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'small-drift');
  const imported = ok('import-expressions', f.id);
  const alignment = imported.variants.eye_close.alignment;
  assert.equal(alignment.applied, true);
  assert.ok(Math.abs(alignment.appliedDx - 0.75) <= 0.5);
  assert.ok(Math.abs(alignment.appliedDy + 0.5) <= 0.5);
  assert.ok(Math.abs(alignment.appliedScale - 1.01) <= 0.01);
  const repaired = ok('repair', f.id, '--expressions', imported.outputDir);
  assert.equal(repaired.qa.checks.expressionRegistration, true);
  assert.equal(repaired.qa.productionReady, true);
});

for (const mode of ['removed-brow', 'moved-brow', 'skin-patch']) {
  test(`rejects ${mode} entirely inside the protected band, including with relaxed global metrics`, () => {
    const f = fixture('--band-features');
    ok('expression-requests', f.id);
    python('edit_expression_fixture.py', f.requestDir, f.resultDir, mode);
    const result = run('import-expressions', f.id);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /outside the mask changed|global image misalignment/);
    const localOnly = run('import-expressions', f.id, '--max-outside-mean', '255', '--max-outside-p99', '255');
    assert.notEqual(localOnly.status, 0);
    const report = JSON.parse(fs.readFileSync(path.join(f.root, 'generated-expressions', 'report.json')));
    assert.ok(report.variants.eye_close.maxLocalMeanDiff > report.thresholds.maxBandLocalMean
      || report.variants.eye_close.maxFlatMeanDiff > report.thresholds.maxBandFlatMean);
  });
}

test('read-only evaluation checks historical provenance without changing job files or existing outputs', () => {
  const f = fixture();
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const imported = ok('import-expressions', f.id);
  ok('repair', f.id, '--expressions', imported.outputDir);
  const reportFile = path.join(PROJECT_ROOT, imported.report);
  const jobFile = path.join(f.root, 'job.json');
  const before = [fs.readFileSync(reportFile), fs.readFileSync(jobFile)];
  assert.match(run('import-expressions', f.id).stderr, /Current layers changed/);
  // The live failed import updates only its report; capture that state too.
  before[0] = fs.readFileSync(reportFile);
  const evaluated = ok('import-expressions', f.id, '--read-only');
  assert.equal(evaluated.ok, true);
  assert.equal(evaluated.readOnly, true);
  assert.deepEqual(fs.readFileSync(reportFile), before[0]);
  assert.deepEqual(fs.readFileSync(jobFile), before[1]);
  assert.match(run('import-expressions', f.id, '--request-dir', f.requestDir).stderr, /only available with --read-only/);
  fs.appendFileSync(path.join(f.requestDir, 'eye_close', 'mask.png'), 'stale');
  const failed = run('import-expressions', f.id, '--read-only');
  assert.notEqual(failed.status, 0);
  assert.match(JSON.parse(failed.stdout).error, /input, mask or underlay changed/);
  assert.deepEqual(fs.readFileSync(reportFile), before[0]);
});

test('eye intake accepts a clean blink and rejects an outer contour in import and candidate review', () => {
  const f = fixture();
  ok('expression-requests', f.id, '--only', 'eye_close');
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const resultFile = path.join(f.resultDir, 'eye_close.png');
  const accepted = ok('import-expressions', f.id, '--read-only');
  assert.deepEqual(accepted.variants.eye_close.strayEyeContours, []);

  const stroke = spawnSync('python3', ['-c', `
import json, sys
from PIL import Image, ImageDraw
request = json.load(open(sys.argv[1]))["variants"]["eye_close"]
left, top, _, _ = request["cropBox"]
padding = request.get("padding", [0, 0, 0, 0])
scale = request["scale"]
x, y = (29 - left + padding[0]) * scale, (31 - top + padding[1]) * scale
image = Image.open(sys.argv[2]).convert("RGBA")
ImageDraw.Draw(image).rectangle((x, y, x + scale - 1, y + 7 * scale - 1),
                                fill=(50, 30, 20, 255))
image.save(sys.argv[2])
`, path.join(f.requestDir, 'requests.json'), resultFile], { encoding: 'utf8' });
  assert.equal(stroke.status, 0, stroke.stderr);
  const failed = run('import-expressions', f.id, '--read-only');
  assert.equal(failed.status, 1);
  const report = JSON.parse(failed.stdout);
  assert.match(report.error, /eye_close.+画像の左側/);
  assert.equal(report.variants.eye_close.status, 'rejected');
  const [contour] = report.variants.eye_close.strayEyeContours;
  assert.equal(contour.side, 'left');
  assert.ok(contour.box[0] <= 29 && contour.box[2] > 29);

  const candidates = path.join(f.resultDir, 'candidates');
  fs.mkdirSync(candidates);
  fs.copyFileSync(resultFile, path.join(candidates, 'eye_close-1.png'));
  const compared = ok('expression-candidates', f.id, '--only', 'eye_close');
  assert.deepEqual(compared.candidates[0].report.variants.eye_close.strayEyeContours, [contour]);
  assert.match(compared.next, /取り込みチェック/);

  const imported = run('import-expressions', f.id);
  assert.equal(imported.status, 1);
  assert.match(imported.stderr, /eye_close.+画像の左側/);
  assert.ok(!fs.existsSync(path.join(f.root, 'generated-expressions', 'eye_close.png')));
});

test('accepts near-opaque generated alpha while rejecting lost visible ink', () => {
  const f = fixture('--band-features');
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'alpha-jitter');
  const accepted = ok('import-expressions', f.id);
  assert.equal(accepted.ok, true);
  assert.match(accepted.comparison, /shared opaque white background/);
  assert.ok(accepted.variants.eye_close.meanMatchedDiff < 6);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'lost-alpha');
  assert.notEqual(run('import-expressions', f.id).status, 0);
});

test('repair keeps reports/ current and status flags motion QA from an earlier PSD', () => {
  const f = fixture();
  const finalQa = JSON.parse(fs.readFileSync(path.join(f.root, 'reports', 'qa-report.json')));
  ok('expression-requests', f.id);
  python('edit_expression_fixture.py', f.requestDir, f.resultDir, 'artwork');
  const imported = ok('import-expressions', f.id);
  const repaired = ok('repair', f.id, '--expressions', imported.outputDir);
  assert.notEqual(repaired.qa.productionReady, finalQa.productionReady);

  const current = path.join(f.root, 'reports');
  const history = path.join(f.root, 'repairs', 'repair-001', 'after', 'reports');
  for (const name of ['qa-report.json', 'psd-build.json', 'layer-inspection.json', 'layer-contact-sheet.jpg']) {
    assert.deepEqual(fs.readFileSync(path.join(current, name)), fs.readFileSync(path.join(history, name)), name);
  }
  const jobFile = path.join(f.root, 'job.json');
  const job = JSON.parse(fs.readFileSync(jobFile));
  assert.equal(job.result.qaReport, path.relative(PROJECT_ROOT, path.join(current, 'qa-report.json')));
  assert.equal(job.result.repairs[0].after.qaReport, path.relative(PROJECT_ROOT, path.join(history, 'qa-report.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(current, 'qa-report.json'))).productionReady, repaired.qa.productionReady);

  const report = 'motion-qa/motion-qa.json';
  job.result.motionQa = { pass: true, psdSha256: 'earlier', report, failedChecks: [] };
  job.result.detailMotionQa = { pass: false, psdSha256: job.result.psdSha256, report, failedChecks: ['mouthChangedPixels'] };
  fs.writeFileSync(jobFile, JSON.stringify(job));
  const status = ok('status', f.id);
  assert.equal(status.current.qaReport, job.result.qaReport);
  assert.equal(status.current.latestRepair, 'repair-001');
  assert.equal(status.current.motionQa.motionQa.current, false);
  assert.match(status.current.motionQa.motionQa.note, /PSD changed/);
  assert.equal(status.current.motionQa.detailMotionQa.current, true);
  assert.equal(status.jobId, f.id);
});
