import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readPsd, writePsdBuffer } from 'ag-psd';
import { ensureFaceModel } from './face-model.mjs';
import { expressions } from './expressions.mjs';
import { buildPsd, expressionOcclusion } from './psd.mjs';
import { colabBridgePaths, colabConnectionInfo } from './colab.mjs';
import { listJobs, loadJob, prepareJob, updateJob } from './job.mjs';
import { runQa } from './qa.mjs';
import {
  PROJECT_ROOT,
  STATE_ROOT,
  jobRoot,
  loadDefaults,
  loadLayerMap,
  parseOptions,
  readJson,
  relativeProjectPath,
  sha256File,
  writeJson,
} from './utils.mjs';

function usage() {
  return `Still2Rig PSD 0.1.0

Usage:
  still2rig-psd doctor [--json]
  still2rig-psd face-model
  still2rig-psd prepare IMAGE [--name JOB]
  still2rig-psd colab-url [--json]
  still2rig-psd cell JOB CELL_FILE
  still2rig-psd split-landmarks JOB --landmarks FILE.json
  still2rig-psd split-auto JOB [--method difference]
  still2rig-psd split-import JOB [RESULTS_DIR] [--request-dir DIR]
  still2rig-psd split-requests JOB --stage p2|p3|ownership|face-parts
    [--p1 FILE] [--renew-request]  前の依頼と結果を履歴に保存して作り直す
  still2rig-psd split-result JOB --stage STAGE --image FILE
  still2rig-psd split-peel-preview JOB --p1 FILE --p2 FILE --request-dir DIR --p1-check FILE
    [--ownership FILE --ownership-request FILE] [--p3 FILE --p3-request FILE] [--refine-ownership]
    [--face-source generated|original]  generated: 生成した顔全体を使う（既定） / original: 元の顔を保つ
    [--face-parts FILE --face-parts-request FILE]
  still2rig-psd split-rig-layers JOB --candidate DIR
  still2rig-psd arm-requests JOB --landmarks FILE.json
  still2rig-psd arm-requests JOB --front
  still2rig-psd arm-import JOB --result FILE.png
  still2rig-psd arm-import JOB --front --result FILE.png --contours FILE.json
  still2rig-psd import JOB RESULT.zip
  still2rig-psd finalize JOB [--expressions DIR | --preview-expressions DIR] [--layer-overrides DIR] [--preview-placeholders]
  still2rig-psd repair JOB [--expressions DIR | --preview-expressions DIR | --no-expressions] [--layer-overrides DIR | --no-layer-overrides] [--preview-placeholders]
    [--arm-layers | --arm-front-layers]  取り込み済みの腕を別ファイルのPSDに反映する
    [--register-adopted-eyes]  取込検査済みで採用済みの閉じ目だけを横方向に合わせる
  still2rig-psd derive-expressions JOB
  still2rig-psd expression-requests JOB [--only eye_smile,blush | all]
    [--keep-closed-mouth --review-note TEXT]  現在の閉じ口を残す（品質判定は変えず、理由を記録）
    [--reuse-framing]  前の依頼と同じ切り抜き位置を使う
  still2rig-psd expression-candidates JOB [--only eyes_sad] [--request-dir DIR] [--preview-dir DIR]
  still2rig-psd import-expressions JOB [DIR] [--max-outside-mean 6] [--max-outside-p99 20]
    [--only eyes_sad,mouth_frown | --pick eyes_sad=3,mouth_frown=1]
    [--max-band-local-mean 24] [--max-band-flat-mean 12]
    [--protected-band 8] [--alignment-radius 24] [--max-alignment-shift 12] [--max-alignment-scale 0.03]
    [--artwork-threshold 8] [--minimum-component-pixels 4]
    [--protected-check strict|seam] [--review-note TEXT] [--read-only [--request-dir DIR] [--preview-dir DIR]]
  still2rig-psd motion-qa JOB [--negative-fixture] [--detail-motion] [--conversation-motion]
  still2rig-psd status [JOB] [--json]
  still2rig-psd self-test

Generated jobs stay under the ignored .still2rig-psd/jobs directory.`;
}

function commandResult(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return {
    ok: result.status === 0,
    version: (result.stdout || result.stderr || '').trim().split('\n')[0] || null,
  };
}

function colabBridgeCheck() {
  const { tokenFile, stateFile } = colabBridgePaths();
  if (!fs.existsSync(stateFile)) {
    return {
      ok: true,
      status: 'not-running',
      port: null,
      browserConnected: false,
      note: 'The project bridge starts when Codex loads the trusted project configuration.',
    };
  }
  const result = spawnSync('colab-mcp-go', [
    'doctor', '--host', 'localhost', '--port', '0', '--token-file', tokenFile, '--json',
  ], { encoding: 'utf8' });
  let report;
  try {
    report = JSON.parse(result.stdout || '{}');
  } catch {
    return {
      ok: false,
      status: 'invalid-doctor-output',
      port: null,
      browserConnected: false,
    };
  }
  return {
    ok: result.status === 0 && report.status === 'ok',
    status: report.status || 'unknown',
    diagnosisCode: report.diagnosis_code || null,
    port: report.port?.number || null,
    listening: Boolean(report.port?.listening),
    browserConnected: Boolean(report.state?.data?.ws_connected),
  };
}

function doctor() {
  const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
  const checks = {
    node: {
      ok: nodeMajor > 20 || (nodeMajor === 20 && nodeMinor >= 19),
      version: process.version,
    },
    python: commandResult('python3', ['--version']),
    pillow: commandResult('python3', ['-c', 'import PIL; print(PIL.__version__)']),
    colabMcpGo: commandResult('colab-mcp-go', ['--version']),
    colabBridge: colabBridgeCheck(),
    projectConfig: { ok: fs.existsSync(path.join(PROJECT_ROOT, '.codex', 'config.toml')), version: null },
  };
  return {
    ok: Object.values(checks).every((check) => check.ok),
    checks,
    fixes: [
      'Install local Python dependency: python3 -m pip install -r requirements-local.txt',
      'Install Colab MCP Go: go install github.com/shinshin86/colab-mcp-go/cmd/colab-mcp-go@v0.0.0-20260824110853-5c9e997958bf',
      'Trust this project and restart Codex so .codex/config.toml is loaded.',
    ],
  };
}

function runPython(script, args, input) {
  const result = spawnSync('python3', [path.join(PROJECT_ROOT, 'scripts', script), ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    input,
  });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || `${script} failed`).trim());
  return (result.stdout || '').trim();
}

function splitCommand(command, jobId, directory, options) {
  const { root } = loadJob(jobId);
  const args = [command.slice('split-'.length), '--job-root', relativeProjectPath(root)];
  if (command === 'split-landmarks') {
    if (typeof options.landmarks !== 'string') throw new Error('目印のJSONを --landmarks で指定してください。');
    args.push('--landmarks', path.resolve(options.landmarks));
  }
  if (command === 'split-auto') args.push('--method', options.method || 'difference');
  if (command === 'split-import' && directory) args.push('--results', path.resolve(directory));
  if (command === 'split-import' && options['request-dir']) args.push('--request-dir', path.resolve(options['request-dir']));
  const result = JSON.parse(runPython('split_image.py', args));
  updateJob(jobId, job => ({ ...job, split: { ...job.split, [command]: result } }));
  return result;
}

function peelPreview(jobId, options) {
  const { root } = loadJob(jobId);
  const args = ['--job-root', relativeProjectPath(root)];
  for (const name of ['p1', 'p2', 'request-dir', 'p1-check']) {
    if (typeof options[name] !== 'string') throw new Error(`--${name} が必要です。`);
    args.push(`--${name}`, path.resolve(options[name]));
  }
  for (const name of ['ownership', 'ownership-request', 'p3', 'p3-request', 'face-parts', 'face-parts-request']) {
    if (options[name] !== undefined) args.push(`--${name}`, path.resolve(options[name]));
  }
  if (options['refine-ownership']) args.push('--refine-ownership');
  if (options['p1-fringe-face']) args.push('--p1-fringe-face');
  if (options['face-source']) args.push('--face-source', options['face-source']);
  const result = JSON.parse(runPython('split_peel.py', args));
  updateJob(jobId, job => ({ ...job, peelPreview: result }));
  return result;
}

function splitGeneration(command, jobId, options) {
  const { root } = loadJob(jobId);
  if (typeof options.stage !== 'string') throw new Error('--stage が必要です。');
  const args = [command === 'split-requests' ? 'requests' : 'result', '--job-root', relativeProjectPath(root), '--stage', options.stage];
  if (options.image) args.push('--image', path.resolve(options.image));
  if (options.p1) args.push('--p1', path.resolve(options.p1));
  if (options['renew-request']) args.push('--renew-request');
  const result = JSON.parse(runPython('split_requests.py', args));
  updateJob(jobId, job => ({ ...job, split: { ...job.split, [`${command}:${options.stage}`]: result } }));
  return result;
}

function splitRigLayers(jobId, options) {
  const { root } = loadJob(jobId);
  if (typeof options.candidate !== 'string') throw new Error('確認済みの分離結果を --candidate で指定してください。');
  const result = JSON.parse(runPython('split_ownership_layers.py', [
    '--job-root', relativeProjectPath(root), '--candidate', path.resolve(options.candidate),
  ]));
  updateJob(jobId, job => ({ ...job, split: { ...job.split, 'split-rig-layers': result } }));
  return result;
}

function armCommand(command, jobId, options) {
  const { root, manifest } = loadJob(jobId);
  if (!manifest.result?.psd) throw new Error('Finalize the job before separating arms.');
  const psdSha256 = sha256File(path.resolve(PROJECT_ROOT, manifest.result.psd));
  if (psdSha256 !== manifest.result.psdSha256) throw new Error('The current PSD changed outside Still2Rig.');
  const preparing = command === 'arm-requests';
  const front = Boolean(options.front);
  const key = front ? 'frontArms' : 'arms';
  const request = manifest[key]?.request;
  if (preparing && !front && !options.landmarks) throw new Error('Provide the arm landmarks with --landmarks.');
  if (!preparing && front && !options.contours) throw new Error('Provide the front-arm contours with --contours.');
  if (!preparing && (!options.result || request?.psdSha256 !== psdSha256)) {
    throw new Error('Prepare a current arm request and provide its PNG with --result.');
  }
  const base = path.join(root, front ? `${command}-front` : command);
  fs.mkdirSync(base, { recursive: true });
  const output = relativeProjectPath(fs.mkdtempSync(path.join(base, 'run-')));
  const args = [preparing ? 'requests' : 'import', '--job-id', jobId, '--source', manifest.input.file,
    '--source-sha256', manifest.input.sha256, '--psd-sha256', psdSha256,
    '--layer-dir', relativeProjectPath(currentLayerDir(root, manifest)), '--output', output];
  if (preparing && front) {
    const armProof = manifest.result.repairs?.at(-1)?.options?.arms;
    if (!armProof || sha256File(path.resolve(PROJECT_ROOT, armProof.report)) !== armProof.sha256) {
      throw new Error('Apply the original separated arms before preparing a front pose.');
    }
    args.push('--arm-proof', armProof.report);
  } else if (preparing) args.push('--landmarks', path.resolve(options.landmarks));
  else args.push('--request', path.dirname(request.request), '--request-sha256', request.sha256,
    '--result', path.resolve(options.result));
  if (front) args.push('--front');
  if (front && !preparing) args.push('--contours', path.resolve(options.contours));
  const result = JSON.parse(runPython('arm_layers.py', args));
  updateJob(jobId, job => {
    if (job.result?.psdSha256 !== psdSha256 || (!preparing && job[key]?.request?.request !== request.request)) {
      throw new Error('The current PSD or arm request changed while processing. Retry with the current job.');
    }
    return { ...job, [key]: preparing ? { request: result } : { request, import: result } };
  });
  return result;
}

function importBundle(jobId, archiveValue) {
  const { root, manifest } = loadJob(jobId);
  if (!archiveValue) throw new Error('Usage: still2rig-psd import JOB RESULT.zip');
  const archive = path.resolve(archiveValue);
  if (!fs.statSync(archive).isFile()) throw new Error('Result archive is not a file.');
  const destination = path.join(root, 'raw', 'imported');
  const output = runPython('import_colab_bundle.py', [
    '--archive', archive,
    '--destination', destination,
    '--expected-input-sha256', manifest.input.sha256,
  ]);
  const result = JSON.parse(output.split('\n').at(-1));
  updateJob(jobId, (job) => ({
    ...job,
    state: 'imported',
    result: {
      archiveName: path.basename(archive),
      archiveSha256: result.archiveSha256,
      runManifest: relativeProjectPath(path.join(destination, 'run-manifest.json')),
    },
  }));
  return result;
}

function inspectArtifacts({ root, options, layerDir, reportsRoot }) {
  const imported = path.join(root, 'raw', 'imported');
  if (!fs.existsSync(path.join(imported, 'run-manifest.json'))) throw new Error('Import a verified Colab bundle before finalizing.');
  const inspectionReport = path.join(reportsRoot, 'layer-inspection.json');
  const contactSheet = path.join(reportsRoot, 'layer-contact-sheet.jpg');
  const defaults = loadDefaults();
  const inspectArgs = [
    '--raw-root', imported,
    '--output-dir', layerDir,
    '--report', inspectionReport,
    '--contact-sheet', contactSheet,
    '--alpha-threshold', String(defaults.quality.alphaThreshold),
    '--minimum-component-pixels', String(defaults.quality.minimumComponentPixels),
    '--drop-optional-below', String(defaults.quality.dropOptionalBelowPixels),
    '--neck-tuck-margin', String(defaults.quality.neckTuckColorMargin),
  ];
  if (options.expressions && options['preview-expressions']) {
    throw new Error('Use either --expressions (drawn or image-generated artwork) or --preview-expressions (derived preview artwork), not both.');
  }
  const expressionDir = options.expressions || options['preview-expressions'];
  if (options['arm-layer-proof']) inspectArgs.push('--arm-layer-proof', path.resolve(PROJECT_ROOT, options['arm-layer-proof'].report));
  if (options['keep-arm-expressions']) inspectArgs.push('--preserve-expressions-from', options['keep-arm-expressions']);
  else if (expressionDir) inspectArgs.push('--expressions', path.resolve(expressionDir));
  if (options['layer-overrides']) {
    const directory = path.resolve(options['layer-overrides']);
    inspectArgs.push('--layer-overrides', directory);
    const manifest = readJson(path.join(root,'job.json'));
    const conserved = manifest.split?.['split-rig-layers'];
    // A directory that copies the split-rig-layers output and replaces only
    // some layers keeps the faint edge coverage of every unchanged layer.
    const conservedDirectory = conserved && path.resolve(PROJECT_ROOT,conserved.layers) === directory;
    const report = conserved ? readJson(path.resolve(PROJECT_ROOT,conserved.report)) : null;
    if (report) {
      const sourceMasks = {
        'headwear-mask.png': report.headwearMaskSha256,
        'exterior-rgba.png': report.staticConservation?.exposedEdges?.sourceSha256,
      };
      const changedInput = Object.entries(sourceMasks).some(([file, hash]) => {
        const input = path.join(root, 'input', file);
        return (fs.existsSync(input) ? sha256File(input) : undefined) !== hash;
      });
      const outputLayers = Object.entries(report.outputLayers || {});
      const unchanged = outputLayers.filter(([name,hash]) =>
        fs.existsSync(path.join(directory,`${name}.png`)) && sha256File(path.join(directory,`${name}.png`)) === hash);
      const valid = !changedInput && report.staticConservation?.pass && report.sourceSha256 === manifest.input.sha256;
      if (conservedDirectory && (!valid || !outputLayers.length || unchanged.length !== outputLayers.length)) {
        throw new Error('Conserved overrides changed; rebuild split-rig-layers before assembly.');
      }
      // A replaced layer keeps faint coverage only where its pixels still
      // match the original, so redrawing one area leaves the rest intact.
      const originals = outputLayers.filter(([name,hash]) => !unchanged.some(([kept]) => kept === name) &&
        fs.existsSync(path.join(directory,`${name}.png`)) &&
        fs.existsSync(path.resolve(PROJECT_ROOT,conserved.layers,`${name}.png`)) &&
        sha256File(path.resolve(PROJECT_ROOT,conserved.layers,`${name}.png`)) === hash);
      if (valid && (unchanged.length || originals.length)) {
        const proof = path.join(reportsRoot,'conserved-alpha-source.json');
        writeJson(proof,{ reportSha256:sha256File(path.resolve(PROJECT_ROOT,conserved.report)),
          files:Object.fromEntries(unchanged.map(([name,hash])=>[`${name}.png`,hash])),
          originals:Object.fromEntries(originals.map(([name,hash])=>[`${name}.png`,
            { file:path.relative(PROJECT_ROOT,path.resolve(PROJECT_ROOT,conserved.layers,`${name}.png`)), sha256:hash }])) });
        inspectArgs.push('--conserved-alpha-proof',proof);
      }
    }
  }
  if (options['register-adopted-eyes']) {
    if (!options.expressions) throw new Error('Adopted-eye registration requires previously imported expression files.');
    const source = path.join(path.resolve(options.expressions), 'eye_close.png');
    const reviews = readJson(path.join(path.resolve(options.expressions), 'import-review.json'));
    if (!fs.existsSync(source) || reviews.eye_close?.artworkSha256 !== sha256File(source)) {
      throw new Error('Only previously imported and adopted closed-eye artwork can be registered.');
    }
    const previous = currentLayerDir(root, readJson(path.join(root, 'job.json')));
    const adopted = path.join(previous, 'eye_close.png');
    if (!fs.existsSync(adopted)) throw new Error('No adopted closed-eye artwork exists.');
    const proof = path.join(reportsRoot, 'adopted-eye-source.json');
    writeJson(proof, { source: relativeProjectPath(source), inputSha256: sha256File(source),
      adopted: relativeProjectPath(adopted), adoptedSha256: sha256File(adopted),
      importedResultSha256: reviews.eye_close.resultSha256 });
    inspectArgs.push('--adopted-eye-proof', proof);
  }
  runPython('inspect_layers.py', inspectArgs);
  return { inspectionReport, contactSheet };
}

function assembleArtifacts({ jobId, root, options, outputPsd, layerDir, reportsRoot }) {
  const { inspectionReport, contactSheet } = inspectArtifacts({ root, options, layerDir, reportsRoot });
  const buildReportFile = path.join(reportsRoot, 'psd-build.json');
  const regionFile = path.join(root, 'input', 'motion-regions.json');
  const rigFile = [path.join(root, 'rig-extensions.json'), path.join(root, 'input', 'rig-extensions.json')].find(file => fs.existsSync(file));
  const build = buildPsd({
    motionRegions: fs.existsSync(regionFile) ? readJson(regionFile) : undefined,
    rigExtensions: rigFile ? readJson(rigFile) : undefined,
    layerDir,
    output: outputPsd,
    reportFile: buildReportFile,
    previewPlaceholders: Boolean(options['preview-placeholders']),
    previewExpressionTargets: options['expression-preview-targets'] ?? (options['preview-expressions'] ? previewExpressionTargets(inspectionReport) : []),
  });
  const expressionDir = options.expressions || options['preview-expressions'];
  const reviewFile = expressionDir && path.join(path.resolve(expressionDir), 'import-review.json');
  if (options['arm-expression-review']) {
    build.expressionImportReview = options['arm-expression-review'];
    writeJson(buildReportFile, build);
  } else if (reviewFile && fs.existsSync(reviewFile)) {
    const reviews = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
    build.expressionImportReview = Object.fromEntries(Object.entries(reviews).filter(([name, review]) => {
      const file = path.join(path.resolve(expressionDir), `${name}.png`);
      return fs.existsSync(file) && sha256File(file) === review.artworkSha256;
    }));
    writeJson(buildReportFile, build);
  }
  const qaReportFile = path.join(reportsRoot, 'qa-report.json');
  const qa = runQa({ psdFile: outputPsd, layerDir, buildReportFile, reportFile: qaReportFile });
  return { build, qa, outputPsd, qaReportFile, contactSheet, buildReportFile, inspectionReport };
}

const EXPRESSION_TARGETS = Object.fromEntries(expressions.map(item => [`${item.name}.png`, item.name]));

function previewExpressionTargets(inspectionReport) {
  const report = JSON.parse(fs.readFileSync(inspectionReport, 'utf8'));
  return (report.expressionFiles || []).map((name) => EXPRESSION_TARGETS[name]).filter(Boolean);
}

function finalize(jobId, options) {
  const { root } = loadJob(jobId);
  const outputPsd = path.join(root, 'output', `${jobId}.psd`);
  if (fs.existsSync(outputPsd)) throw new Error('This job is already finalized. Use repair to preserve the existing result.');
  const assembled = assembleArtifacts({
    jobId,
    root,
    options,
    outputPsd,
    layerDir: path.join(root, 'processed', 'layers'),
    reportsRoot: path.join(root, 'reports'),
  });
  updateJob(jobId, (job) => ({
    ...job,
    updatedAt: new Date().toISOString(),
    state: assembled.qa.productionReady ? 'production-structure-ready' : 'preview-or-repair-required',
    result: {
      ...job.result,
      psd: relativeProjectPath(outputPsd),
      psdSha256: sha256File(outputPsd),
      qaReport: relativeProjectPath(assembled.qaReportFile),
      contactSheet: relativeProjectPath(assembled.contactSheet),
      productionReady: assembled.qa.productionReady,
      previewExpressions: assembled.build.previewExpressions,
    },
  }));
  return { jobId, build: assembled.build, qa: assembled.qa };
}

function nextRepairId(root) {
  const repairsRoot = path.join(root, 'repairs');
  if (!fs.existsSync(repairsRoot)) return 'repair-001';
  const numbers = fs.readdirSync(repairsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => /^repair-(\d{3})$/.exec(entry.name))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  return `repair-${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(3, '0')}`;
}

// Files that one assembly writes. reports/ always holds the set for the
// current PSD; each repair keeps its own copy under repairs/<id>/after/reports.
const ASSEMBLY_REPORTS = ['qa-report.json', 'psd-build.json', 'layer-inspection.json', 'layer-contact-sheet.jpg',
  'conserved-alpha-source.json', 'adopted-eye-source.json'];

function syncCurrentReports(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const name of ASSEMBLY_REPORTS) {
    const from = path.join(source, name);
    const to = path.join(destination, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, to);
    else fs.rmSync(to, { force: true });
  }
  return { qaReport: path.join(destination, 'qa-report.json'), contactSheet: path.join(destination, 'layer-contact-sheet.jpg') };
}

function copyResultArtifact(value, destination) {
  if (!value) return null;
  const source = path.resolve(PROJECT_ROOT, value);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) return null;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
  return destination;
}

function inheritedLayerOverrides(root, manifest) {
  const latest = manifest.result?.repairs?.at(-1);
  if (!latest) return null;
  const inspectionFile = path.join(root, 'repairs', latest.repairId, 'after', 'reports', 'layer-inspection.json');
  if (latest.options && latest.options.layerOverrides === null) return null;
  if (!fs.existsSync(inspectionFile)) {
    throw new Error('Cannot resolve the previous repair layer overrides. Supply --layer-overrides DIR or explicitly use --no-layer-overrides.');
  }
  const inspection = JSON.parse(fs.readFileSync(inspectionFile, 'utf8'));
  const files = inspection.layerOverrides || [];
  const directory = latest.options?.layerOverrides
    ? path.resolve(PROJECT_ROOT, latest.options.layerOverrides)
    : files.length ? path.join(root, 'overrides') : null;
  if (!directory) return null;
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()
      || files.some((name) => !fs.existsSync(path.join(directory, name)) || !fs.statSync(path.join(directory, name)).isFile())) {
    throw new Error('Previous layer overrides are missing. Restore them or supply --layer-overrides DIR; use --no-layer-overrides only to deliberately discard them.');
  }
  return { directory, fromRepair: latest.repairId, legacy: !latest.options };
}

function recordedRepairDirectory(directory, repairRoot, name) {
  if (!directory) return null;
  const source = path.resolve(directory);
  const relative = path.relative(PROJECT_ROOT, source);
  if (!relative.startsWith('..') && !path.isAbsolute(relative)) return relativeProjectPath(source);
  // External user-supplied art remains supported without writing private
  // absolute paths to the manifest. Only the used PNG inputs are copied.
  const snapshot = path.join(repairRoot, 'inputs', name);
  fs.mkdirSync(snapshot, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.isFile() && /\.png$/i.test(entry.name)) fs.copyFileSync(path.join(source, entry.name), path.join(snapshot, entry.name));
  }
  return relativeProjectPath(snapshot);
}

function inheritedExpressions(root, manifest) {
  const latest = manifest.result?.repairs?.at(-1);
  if (!latest) return null;
  let key = latest.options?.expressions ? 'expressions'
    : latest.options?.previewExpressions ? 'preview-expressions' : null;
  if (latest.options && !key) return null;
  const inspectionFile = path.join(root, 'repairs', latest.repairId, 'after', 'reports', 'layer-inspection.json');
  if (!fs.existsSync(inspectionFile)) {
    throw new Error('Cannot resolve previous expression artwork. Supply --expressions DIR, --preview-expressions DIR or --no-expressions.');
  }
  const files = JSON.parse(fs.readFileSync(inspectionFile, 'utf8')).expressionFiles || [];
  if (!latest.options && !files.length) return null;
  if (!key) key = latest.after?.previewExpressions?.length ? 'preview-expressions' : 'expressions';
  const recorded = key === 'expressions' ? latest.options?.expressions : latest.options?.previewExpressions;
  const directory = recorded ? path.resolve(PROJECT_ROOT, recorded)
    : path.join(root, key === 'expressions' ? 'generated-expressions' : 'preview-expressions');
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()
      || files.some((name) => !fs.existsSync(path.join(directory, name)) || !fs.statSync(path.join(directory, name)).isFile())) {
    throw new Error('Previous expression artwork is missing. Restore it or explicitly supply --expressions DIR, --preview-expressions DIR or --no-expressions.');
  }
  return { key, directory, fromRepair: latest.repairId, legacy: !latest.options };
}

function mergeExpressionInputs(root, manifest, repairRoot, options, inheritedArt) {
  const latest = manifest.result?.repairs?.at(-1);
  const oldPreview = new Set((manifest.result?.previewExpressions || []).map(item => item.layer));
  const explicit = options.expressions || options['preview-expressions'];
  if (inheritedArt) {
    if (!latest?.expressionProvenance) return null;
    options['expression-preview-targets'] = [...oldPreview];
    return Object.fromEntries(Object.entries(latest.expressionProvenance).map(([name, value]) =>
      [name, { ...value, inheritedFromRepair: latest.repairId }]));
  }
  if (!explicit) return null;
  const incoming = path.resolve(explicit);
  if (!fs.existsSync(incoming) || !fs.statSync(incoming).isDirectory()) return null;
  const previous = currentLayerDir(root, manifest);
  const supplied = expressions.filter(item => fs.existsSync(path.join(incoming, `${item.name}.png`)));
  const retained = expressions.filter(item => !supplied.includes(item) && fs.existsSync(path.join(previous, `${item.name}.png`)));
  const optional = supplied.some(item => item.prompt && !item.requiredForProduction);
  if (!retained.length && !optional) return null;
  const provenance = {};
  let imported = [];
  let importedVariants = {};
  let selectedCandidates = {};
  let importReviews = {};
  try { const report = JSON.parse(fs.readFileSync(path.join(incoming, 'report.json'), 'utf8')); imported = Array.isArray(report.accepted) ? report.accepted : []; importedVariants = report.variants || {}; } catch { /* Supplied PNGs need no import report. */ }
  try { selectedCandidates=JSON.parse(fs.readFileSync(path.join(incoming,'selections.json'),'utf8')); } catch { /* Direct artwork has no candidate history. */ }
  try { importReviews=JSON.parse(fs.readFileSync(path.join(incoming,'import-review.json'),'utf8')); } catch { /* Drawn artwork has no import review. */ }
  const preview = new Set();
  for (const item of retained) {
    const old = latest?.expressionProvenance?.[item.name];
    const derived = oldPreview.has(item.name);
    provenance[item.name] = { ...(old || { kind: derived ? 'derived-preview' : 'supplied-artwork', importedResult: false }), inheritedFromRepair: latest?.repairId ?? null };
    if (derived) preview.add(item.name);
  }
  for (const item of supplied) {
    const derived = Boolean(options['preview-expressions']);
    provenance[item.name] = { kind: derived ? 'derived-preview' : 'supplied-artwork', importedResult: imported.includes(item.name), inheritedFromRepair: null };
    const candidate = importedVariants[item.name]?.candidate ?? selectedCandidates[item.name];
    if(candidate?.artworkSha256===sha256File(path.join(incoming,`${item.name}.png`)))provenance[item.name].candidate=candidate;
    if(importReviews[item.name]?.artworkSha256===sha256File(path.join(incoming,`${item.name}.png`)))provenance[item.name].importReview=importReviews[item.name];
    if (derived) preview.add(item.name);
  }
  if (retained.length) {
    const snapshot = path.join(repairRoot, 'inputs', 'expressions');
    fs.mkdirSync(snapshot, { recursive: true });
    for (const item of retained) fs.copyFileSync(path.join(previous, `${item.name}.png`), path.join(snapshot, `${item.name}.png`));
    for (const item of supplied) fs.copyFileSync(path.join(incoming, `${item.name}.png`), path.join(snapshot, `${item.name}.png`));
    const reviews = Object.fromEntries(Object.entries(provenance).filter(([,entry])=>entry.importReview).map(([name,entry])=>
      [name,{...entry.importReview,sourceArtworkSha256:entry.importReview.artworkSha256,artworkSha256:sha256File(path.join(snapshot,`${name}.png`))}]));
    if(Object.keys(reviews).length)writeJson(path.join(snapshot,'import-review.json'),reviews);
    options.expressions = snapshot;
    delete options['preview-expressions'];
  }
  options['expression-preview-targets'] = [...preview].sort();
  return provenance;
}

function repair(jobId, options) {
  const { root, manifest } = loadJob(jobId);
  const frontArms = options['arm-front-layers'];
  const addingArms = options['arm-layers'] || frontArms;
  if (options['arm-layers'] && frontArms) throw new Error('Apply one arm pose at a time.');
  if (addingArms && (!manifest.result?.psd || options['layer-overrides'] || options['no-layer-overrides'] ||
      options.expressions || options['preview-expressions'] || options['no-expressions'] || options['register-adopted-eyes'] ||
      options['preview-placeholders'])) {
    throw new Error('Apply the arm artwork on its own to preserve the current layers.');
  }
  if (!manifest.result?.psd) {
    const closed = options.expressions && path.join(path.resolve(options.expressions), 'mouth_close.png');
    if (!closed || !fs.existsSync(closed)) throw new Error('Finalize the job before repairing it.');
    return { ...finalize(jobId, options), initialAssembly: true };
  }
  const currentPsd = path.resolve(PROJECT_ROOT, manifest.result.psd);
  if (!fs.existsSync(currentPsd) || !fs.statSync(currentPsd).isFile()) throw new Error('The current PSD is missing.');
  const repairId = nextRepairId(root);
  const repairRoot = path.join(root, 'repairs', repairId);
  const afterRoot = path.join(repairRoot, 'after');
  if (options['layer-overrides'] && options['no-layer-overrides']) {
    throw new Error('Use --layer-overrides DIR or --no-layer-overrides, not both.');
  }
  if (options.expressions && options['preview-expressions']) {
    throw new Error('Use either --expressions (drawn or image-generated artwork) or --preview-expressions (derived preview artwork), not both.');
  }
  if (options['no-expressions'] && (options.expressions || options['preview-expressions'])) {
    throw new Error('Use an expression directory or --no-expressions, not both.');
  }
  const armImport = addingArms ? (frontArms ? manifest.frontArms?.import : manifest.arms?.import) :
    (!options['no-layer-overrides'] ? manifest.result.repairs?.at(-1)?.options?.arms : null);
  if (addingArms && (!armImport || armImport.psdSha256 !== sha256File(currentPsd))) {
    throw new Error('Import arm artwork for the current PSD before applying it.');
  }
  if (armImport && sha256File(path.resolve(PROJECT_ROOT, armImport.report)) !== armImport.sha256) {
    throw new Error('The arm import report changed; import it again.');
  }
  const inherited = !addingArms && !options['layer-overrides'] && !options['no-layer-overrides']
    ? inheritedLayerOverrides(root, manifest) : null;
  const effective = { ...options };
  if (inherited) effective['layer-overrides'] = inherited.directory;
  const inheritedArt = !options.expressions && !options['preview-expressions'] && !options['no-expressions']
    ? inheritedExpressions(root, manifest) : null;
  if (inheritedArt) effective[inheritedArt.key] = inheritedArt.directory;
  const expressionProvenance = options['no-expressions'] ? null : mergeExpressionInputs(root, manifest, repairRoot, effective, inheritedArt);
  if (armImport) {
    effective['arm-layer-proof'] = armImport;
    if (!options.expressions && !options['preview-expressions'] && !options['no-expressions'] && !options['register-adopted-eyes']) {
      effective['keep-arm-expressions'] = currentLayerDir(root, manifest);
      const previousQa = readJson(path.resolve(PROJECT_ROOT, manifest.result.qaReport));
      effective['arm-expression-review'] = previousQa.expressionImportReview || {};
      effective['expression-preview-targets'] = (previousQa.previewExpressions || []).map(item => item.layer);
    }
  }
  const assembled = assembleArtifacts({
    jobId,
    root,
    options: effective,
    outputPsd: path.join(afterRoot, 'output', `${jobId}.psd`),
    layerDir: path.join(afterRoot, 'processed', 'layers'),
    reportsRoot: path.join(afterRoot, 'reports'),
  });
  if (addingArms && (!assembled.qa.structuralPass ||
      (manifest.result.productionReady && !assembled.qa.productionReady))) {
    throw new Error('The arm repair did not preserve the PSD quality checks. The previous PSD is still current.');
  }
  if (frontArms) {
    const readComposite = file => readPsd(new Uint8Array(fs.readFileSync(file)), {
      useImageData: true, skipLayerImageData: true, skipThumbnail: true,
    }).imageData;
    const before = readComposite(currentPsd);
    const after = readComposite(assembled.outputPsd);
    if (before.width !== after.width || before.height !== after.height ||
        !Buffer.from(before.data).equals(Buffer.from(after.data))) {
      throw new Error('The front pose changed the default PSD composite. The previous PSD is still current.');
    }
  }

  // Retain the transformation as a new repair input, without changing its
  // original imported artwork or claiming a newly generated source.
  const eyeRegistration = readJson(assembled.inspectionReport).adoptedEyeRegistration;
  if (eyeRegistration) {
    const source = path.resolve(effective.expressions);
    const snapshot = path.join(repairRoot, 'inputs', 'registered-expressions');
    fs.mkdirSync(snapshot, { recursive: true });
    for (const file of fs.readdirSync(source).filter(name => name.endsWith('.png'))) fs.copyFileSync(path.join(source,file),path.join(snapshot,file));
    fs.copyFileSync(path.join(afterRoot,'processed','layers','eye_close.png'),path.join(snapshot,'eye_close.png'));
    const reviews = readJson(path.join(source,'import-review.json'));
    reviews.eye_close = { ...reviews.eye_close, sourceArtworkSha256: eyeRegistration.inputSha256,
      artworkSha256: sha256File(path.join(snapshot,'eye_close.png')), assemblyRegistration: eyeRegistration };
    writeJson(path.join(snapshot,'import-review.json'),reviews);
    writeJson(path.join(snapshot,'assembly-registration.json'),eyeRegistration);
    effective.expressions = snapshot;
  }

  const beforeRoot = path.join(repairRoot, 'before');
  const beforePsd = path.join(beforeRoot, 'output', path.basename(currentPsd));
  fs.mkdirSync(path.dirname(beforePsd), { recursive: true });
  fs.copyFileSync(currentPsd, beforePsd);
  copyResultArtifact(manifest.result.qaReport, path.join(beforeRoot, 'reports', 'qa-report.json'));
  copyResultArtifact(manifest.result.contactSheet, path.join(beforeRoot, 'reports', 'layer-contact-sheet.jpg'));

  const armLabel = armImport?.front ? 'arms-front' : 'arms';
  const currentOutput = armImport ? path.join(root, 'output', `${jobId}-${armLabel}-${repairId}.psd`) : currentPsd;
  fs.copyFileSync(assembled.outputPsd, currentOutput, armImport ? fs.constants.COPYFILE_EXCL : 0);
  assembled.build.output = relativeProjectPath(currentOutput);
  assembled.qa.psd = relativeProjectPath(currentOutput);
  writeJson(assembled.buildReportFile, assembled.build);
  writeJson(assembled.qaReportFile, assembled.qa);
  const currentReports = syncCurrentReports(path.join(afterRoot, 'reports'), path.join(root, 'reports'));

  const recordedOptions = {
    layerOverrides: recordedRepairDirectory(effective['layer-overrides'], repairRoot, 'layer-overrides'),
    expressions: recordedRepairDirectory(effective.expressions, repairRoot, 'expressions'),
    previewExpressions: recordedRepairDirectory(effective['preview-expressions'], repairRoot, 'preview-expressions'),
    previewPlaceholders: Boolean(effective['preview-placeholders']),
    ...(armImport ? { arms: armImport } : {}),
  };
  const inheritedOptions = inherited ? { layerOverrides: recordedOptions.layerOverrides, fromRepair: inherited.fromRepair, legacy: inherited.legacy } : {};
  if (inheritedArt) {
    inheritedOptions[inheritedArt.key === 'expressions' ? 'expressions' : 'previewExpressions'] =
      inheritedArt.key === 'expressions' ? recordedOptions.expressions : recordedOptions.previewExpressions;
    inheritedOptions.fromRepair = inheritedArt.fromRepair;
    inheritedOptions.legacy = Boolean(inheritedOptions.legacy || inheritedArt.legacy);
  }

  const createdAt = new Date().toISOString();
  const before = {
    psd: relativeProjectPath(beforePsd),
    psdSha256: manifest.result.psdSha256 || sha256File(beforePsd),
  };
  const after = {
    psd: relativeProjectPath(currentOutput),
    psdSha256: sha256File(currentOutput),
    qaReport: relativeProjectPath(assembled.qaReportFile),
    contactSheet: relativeProjectPath(assembled.contactSheet),
    productionReady: assembled.qa.productionReady,
    previewExpressions: assembled.build.previewExpressions,
  };
  updateJob(jobId, (job) => ({
    ...job,
    updatedAt: createdAt,
    state: assembled.qa.productionReady ? 'production-structure-ready' : 'preview-or-repair-required',
    result: {
      ...job.result,
      ...after,
      qaReport: relativeProjectPath(currentReports.qaReport),
      contactSheet: relativeProjectPath(currentReports.contactSheet),
      repairs: [...(job.result.repairs || []), { repairId, createdAt, before, after, options: recordedOptions, inheritedOptions, ...(expressionProvenance ? { expressionProvenance } : {}) }],
    },
  }));
  return { jobId, repairId, before, build: assembled.build, qa: assembled.qa, result: after, options: recordedOptions, inheritedOptions, ...(expressionProvenance ? { expressionProvenance } : {}) };
}

function currentLayerDir(root, manifest) {
  const repairs = manifest.result?.repairs || [];
  const latest = repairs.length ? repairs[repairs.length - 1].repairId : null;
  const dir = latest
    ? path.join(root, 'repairs', latest, 'after', 'processed', 'layers')
    : path.join(root, 'processed', 'layers');
  if (!fs.existsSync(dir)) throw new Error('Finalize the job before preparing expressions.');
  return dir;
}

function deriveExpressions(jobId) {
  const { root, manifest } = loadJob(jobId);
  const outputDir = path.join(root, 'preview-expressions');
  const report = path.join(outputDir, 'report.json');
  runPython('build_preview_expressions.py', [
    '--layer-dir', currentLayerDir(root, manifest),
    '--output-dir', outputDir,
    '--report', report,
  ]);
  return {
    jobId,
    outputDir: relativeProjectPath(outputDir),
    report: relativeProjectPath(report),
    next: `still2rig-psd repair ${jobId} --preview-expressions ${relativeProjectPath(outputDir)}`,
    note: 'Derived preview art. The PSD stays productionReady=false until drawn expression art is supplied with --expressions.',
  };
}

function expressionRequests(jobId, options) {
  const { root, manifest } = loadJob(jobId);
  if (!manifest.result?.psd && !fs.existsSync(path.join(root, 'processed', 'layers'))) {
    inspectArtifacts({root, options:{}, layerDir:path.join(root,'processed','layers'), reportsRoot:path.join(root,'reports')});
  }
  const outputDir = path.join(root, 'expression-requests');
  const requests = JSON.parse(runPython('build_expression_requests.py', [
    '--job-id', jobId,
    '--layer-dir', currentLayerDir(root, manifest),
    '--output-dir', outputDir,
    ...(options.only !== undefined ? ['--only', options.only] : []),
    ...(options['keep-closed-mouth'] ? ['--keep-closed-mouth'] : []),
    ...(options['reuse-framing'] ? ['--reuse-framing'] : []),
    ...(options['review-note'] !== undefined ? ['--review-note', options['review-note']] : []),
  ]));
  return {
    jobId,
    outputDir: relativeProjectPath(outputDir),
    requests: relativeProjectPath(path.join(outputDir, 'requests.json')),
    canvas: requests.canvas,
    layerDir: requests.layerDir,
    layerSha256: requests.layerSha256,
    stage: requests.stage,
    closedMouth: requests.closedMouth,
    closedMouthReuse: requests.closedMouthReuse,
    framingReuse: requests.framingReuse,
    deferredExpressions: requests.deferredExpressions,
    next: requests.stage === 'closed-mouth' ? `still2rig-psd import-expressions ${jobId} --only mouth_close --read-only` : `still2rig-psd expression-candidates ${jobId}`,
    ...(requests.stage === 'closed-mouth' ? {
      message: '閉じた口の絵を先に用意します。取り込んでPSDを組み直したあと、残りの表情を続けます。',
      nextSteps: {
        import: `still2rig-psd import-expressions ${jobId} --only mouth_close`,
        repair: `still2rig-psd repair ${jobId} --expressions ${relativeProjectPath(path.join(root,'generated-expressions'))}`,
        resume: requests.deferredExpressions.length ? `still2rig-psd expression-requests ${jobId}${options.only ? ` --only ${options.only}` : ''}` : null,
      },
    } : {}),
    note: 'Local requests only. Ask the image owner before sending these crops to an image generation service.',
  };
}

function importExpressions(jobId, directory, options) {
  const { root, manifest } = loadJob(jobId);
  const requestDir = options['request-dir'] ? path.resolve(options['request-dir']) : path.join(root, 'expression-requests');
  if (options['request-dir'] && !options['read-only']) throw new Error('--request-dir is only available with --read-only.');
  const outputDir = path.join(root, 'generated-expressions');
  const reportFile = path.join(outputDir, 'report.json');
  let layerDir = currentLayerDir(root, manifest);
  if (options['read-only']) {
    const requests = JSON.parse(fs.readFileSync(path.join(requestDir, 'requests.json'), 'utf8'));
    layerDir = path.resolve(PROJECT_ROOT, requests.layerDir);
    if (!layerDir.startsWith(`${root}${path.sep}`)) throw new Error('Recorded expression layers must stay inside this job.');
  }
  const args = [
    '--job-id', jobId, '--layer-dir', layerDir,
    '--request-dir', requestDir, '--result-dir', directory ? path.resolve(directory) : path.join(requestDir, 'results'),
    '--output-dir', outputDir, '--report', reportFile,
  ];
  if (options['read-only']) args.push('--read-only');
  if (options.pick !== undefined) args.push('--pick', options.pick);
  if (options.only !== undefined && !options.candidateReview) args.push('--only', options.only);
  if (options['review-note'] !== undefined) args.push('--review-note', options['review-note']);
  if (options['protected-check'] !== undefined) {
    if (!['strict', 'seam'].includes(options['protected-check'])) throw new Error('--protected-check must be strict or seam.');
    args.push('--protected-check', options['protected-check']);
  }
  if (options['preview-dir'] !== undefined) {
    const preview = path.resolve(options['preview-dir']);
    if (!options['read-only'] || !preview.startsWith(`${STATE_ROOT}${path.sep}`) || (preview === root || preview.startsWith(`${root}${path.sep}`))) {
      throw new Error('--preview-dir needs --read-only and a directory under .still2rig-psd outside this job.');
    }
    args.push('--preview-dir', preview);
  }
  for (const key of ['max-outside-mean', 'max-outside-p99', 'max-band-local-mean', 'max-band-flat-mean', 'artwork-threshold', 'minimum-component-pixels', 'protected-band', 'alignment-radius', 'max-alignment-shift', 'max-alignment-scale']) {
    if (options[key] !== undefined) args.push(`--${key}`, options[key]);
  }
  let report;
  const requests = JSON.parse(fs.readFileSync(path.join(requestDir, 'requests.json'), 'utf8'));
  let visibility;
  if (manifest.result?.psd && (options['protected-check'] === 'seam' || (!options['protected-check']
      && expressions.some(item => item.protectedCheck === 'seam' && requests.variants[item.name])))) {
    // Historical requests may describe a different repair. Do not borrow the
    // current PSD's occlusion for those layers; retain the full check instead.
    if (path.resolve(layerDir) === path.resolve(currentLayerDir(root, manifest))) {
      visibility = JSON.stringify(expressionOcclusion(path.resolve(PROJECT_ROOT, manifest.result.psd), requests, loadLayerMap(), expressions));
      args.push('--psd-occlusion-stdin');
    }
  }
  if (options['read-only']) {
    const result = spawnSync('python3', [path.join(PROJECT_ROOT, 'scripts', 'import_expression_results.py'), ...args], { cwd: PROJECT_ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, input: visibility });
    report = JSON.parse(result.stdout || '{}');
    if (!report.schemaVersion) throw new Error((result.stderr || 'Expression evaluation failed.').trim());
    if (!report.ok && !options.candidateReview) process.exitCode = 1;
    return report;
  }
  report = JSON.parse(runPython('import_expression_results.py', args, visibility));
  return {
    ...report,
    outputDir: relativeProjectPath(outputDir),
    report: relativeProjectPath(reportFile),
    next: `still2rig-psd repair ${jobId} --expressions ${relativeProjectPath(outputDir)}`,
  };
}

function expressionCandidates(jobId, options) {
  const { root } = loadJob(jobId);
  const requestDir = options['request-dir'] ? path.resolve(options['request-dir']) : path.join(root, 'expression-requests');
  const requests = JSON.parse(fs.readFileSync(path.join(requestDir, 'requests.json'), 'utf8'));
  const names = options.only ? options.only.split(',') : Object.keys(requests.variants);
  if (!names.length || new Set(names).size !== names.length || names.some(name => !requests.variants[name] || !expressions.some(item=>item.name===name&&item.prompt))) throw new Error('--only must name expressions in the prepared requests.');
  const candidateDir = path.join(requestDir, 'results', 'candidates');
  if(!fs.existsSync(candidateDir))throw new Error('Save candidates as expression-requests/results/candidates/NAME-1.png, NAME-2.png, NAME-3.png first.');
  const files = fs.readdirSync(candidateDir);
  const selected = names.flatMap(name => files.flatMap(file => {
    const match = file.match(new RegExp(`^${name}-([1-9][0-9]*)\\.png$`));
    return match ? [{name,number:Number(match[1])}] : [];
  })).sort((a,b)=>names.indexOf(a.name)-names.indexOf(b.name)||a.number-b.number);
  if(!selected.length || (options.only && names.some(name=>!selected.some(item=>item.name===name))))throw new Error('No numbered candidates found for a requested expression.');
  const output = options['preview-dir'] ? path.resolve(options['preview-dir']) : path.join(STATE_ROOT,'reviews',jobId,`candidates-${Date.now()}`);
  if(!output.startsWith(`${STATE_ROOT}${path.sep}`)||output===root||output.startsWith(`${root}${path.sep}`)||output===requestDir||output.startsWith(`${requestDir}${path.sep}`))throw new Error('Candidate previews must stay under .still2rig-psd outside the source job and request directory.');
  let ancestor=output;
  while(!fs.existsSync(ancestor))ancestor=path.dirname(ancestor);
  const resolved=path.resolve(fs.realpathSync(ancestor),path.relative(ancestor,output));
  const sourceRoot=fs.realpathSync(root),sourceRequests=fs.realpathSync(requestDir);
  if(!resolved.startsWith(`${fs.realpathSync(STATE_ROOT)}${path.sep}`)||[sourceRoot,sourceRequests].some(source=>resolved===source||resolved.startsWith(`${source}${path.sep}`)))throw new Error('Candidate previews must not alias source files.');
  fs.mkdirSync(output,{recursive:true});
  for(const name of ['report.json',...new Set(selected.map(item=>`${item.name}-comparison.png`))]) {
    const destination=path.join(output,name);
    if(fs.existsSync(destination)&&(fs.lstatSync(destination).isSymbolicLink()||fs.statSync(destination).nlink>1))throw new Error('Candidate review files must not alias source files.');
  }
  const candidates=selected.map(item=>({...item,report:importExpressions(jobId,undefined,{...options,'request-dir':requestDir,'read-only':true,'preview-dir':fs.mkdtempSync(path.join(output,`${item.name}-${item.number}-`)),pick:`${item.name}=${item.number}`,candidateReview:true})}));
  const report={schemaVersion:1,jobId,readOnly:true,requestDir:relativeProjectPath(requestDir),layerDir:requests.layerDir,candidates};
  const reportFile=path.join(output,'report.json');writeJson(reportFile,report);
  const sheets=JSON.parse(runPython('build_expression_candidate_sheet.py',['--report',reportFile,'--output-dir',output]));
  const next = candidates.some(item => item.report.ok)
    ? 'Show the comparison images and wait for the user to choose. Do not import or repair yet.'
    : 'すべての候補が取り込みチェックで止まりました。比較画像と各候補のエラーを確認してください。';
  return {...report,report:relativeProjectPath(reportFile),comparisons:sheets,next};
}

function shiftedMouthFixture(psdFile, output) {
  // Contract negative fixture: shift mouth_close by +24px in a temporary copy.
  const psd = readPsd(new Uint8Array(fs.readFileSync(psdFile)), { useImageData: true, skipThumbnail: true });
  const mouth = (psd.children || []).find((layer) => layer.name === 'mouth_close');
  if (!mouth?.imageData) throw new Error('The PSD has no mouth_close layer for the negative fixture.');
  const { width, height, data } = mouth.imageData;
  const shifted = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x + 24 < width; x += 1) {
      shifted.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (y * width + x + 24) * 4);
    }
  }
  mouth.imageData = { width, height, data: shifted };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, writePsdBuffer(psd));
  return output;
}

function motionQa(jobId, options) {
  const { root, manifest } = loadJob(jobId);
  if (!manifest.result?.psd) throw new Error('Finalize the job before running motion QA.');
  const psdFile = path.resolve(PROJECT_ROOT, manifest.result.psd);
  const negative = Boolean(options['negative-fixture']);
  const detail = Boolean(options['detail-motion']);
  const conversation = Boolean(options['conversation-motion']);
  const reportName = 'motion-qa' + (detail ? '-detail' : '') + (conversation ? '-conversation' : '');
  const resultKey = detail && conversation ? 'detailConversationMotionQa'
    : conversation ? 'conversationMotionQa' : detail ? 'detailMotionQa' : 'motionQa';
  const outDir = path.join(root, 'reports', negative ? reportName + '-negative' : reportName);
  const renderPsd = negative ? shiftedMouthFixture(psdFile, path.join(root, 'reports', reportName + '-negative-fixture.psd')) : psdFile;
  const result = spawnSync(process.execPath, [
    path.join(PROJECT_ROOT, 'webui', 'scripts', 'run-motion-qa.mjs'),
    '--psd', renderPsd,
    '--reference-psd', psdFile,
    ...(detail ? ['--detail-motion', 'on'] : []),
    ...(conversation ? ['--conversation-motion', 'on'] : []),
    '--out', outDir,
  ], { cwd: path.join(PROJECT_ROOT, 'webui'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  if (negative) fs.rmSync(renderPsd, { force: true });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || 'motion QA failed to run').trim());
  const reportFile = path.join(outDir, 'motion-qa.json');
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const psdSha256 = sha256File(psdFile);
  if (!negative) writeJson(reportFile, { ...report, psdSha256 });
  if (negative) {
    const behavedAsExpected = report.pass === false && report.checks.mouthToEyesRelativeResidual === false;
    return { jobId, negativeFixture: 'shift mouth_close by +24px', expected: 'FAIL', result: report.pass ? 'PASS' : 'FAIL', behavedAsExpected, report: relativeProjectPath(reportFile), metrics: report.metrics };
  }
  updateJob(jobId, (job) => ({
    ...job,
    updatedAt: new Date().toISOString(),
    result: {
      ...job.result,
      [resultKey]: {
        pass: report.pass,
        psdSha256,
        report: relativeProjectPath(reportFile),
        failedChecks: Object.entries(report.checks).filter(([, ok]) => !ok).map(([name]) => name),
      },
    },
  }));
  return { jobId, pass: report.pass, checks: report.checks, metrics: report.metrics, errors: report.errors || [], report: relativeProjectPath(reportFile) };
}

const MOTION_QA_KEYS = ['motionQa', 'detailMotionQa', 'conversationMotionQa', 'detailConversationMotionQa'];

// Summarize the reports that belong to the current PSD before the full job
// record, so a motion QA run on an earlier PSD is not mistaken for current.
export function jobStatus(manifest) {
  const result = manifest.result;
  if (!result?.psd) return manifest;
  const motion = Object.fromEntries(MOTION_QA_KEYS.filter((key) => result[key]).map((key) => {
    const entry = result[key];
    const current = entry.psdSha256 === result.psdSha256;
    return [key, { pass: entry.pass, current, report: entry.report,
      ...(current ? {} : { note: 'The PSD changed after this run. Run motion-qa again.' }) }];
  }));
  return {
    current: {
      psd: result.psd,
      psdSha256: result.psdSha256,
      productionReady: result.productionReady,
      qaReport: result.qaReport,
      contactSheet: result.contactSheet,
      latestRepair: result.repairs?.at(-1)?.repairId ?? null,
      motionQa: motion,
    },
    ...manifest,
  };
}

function selfTest() {
  const map = loadLayerMap();
  const targets = map.layers.map((entry) => entry.target);
  const index = (name) => targets.indexOf(name);
  const checks = {
    bodyBeforeNeck: index('topwear') < index('neck'),
    armsBehindTopwear: index('handwear') < index('topwear'),
    neckBeforeFace: index('neck') < index('face'),
    faceBeforeEyes: index('face') < index('eyewhite'),
    expressionsBeforeFrontHair: expressions.filter(item => item.checkFrontHair).every(item => index(item.name) < index('front hair')),
    pinnedRevision: /^[0-9a-f]{40}$/.test(loadDefaults().seeThrough.revision),
    privateStateIgnored: fs.readFileSync(path.join(PROJECT_ROOT, '.gitignore'), 'utf8').split(/\r?\n/).includes('.still2rig-psd/'),
  };
  return { ok: Object.values(checks).every(Boolean), checks };
}

function print(value, json) {
  if (json || typeof value !== 'string') console.log(JSON.stringify(value, null, 2));
  else console.log(value);
}

export async function main(argv = process.argv.slice(2)) {
  const command = argv[0];
  const { positional, options } = parseOptions(argv.slice(1));
  if (!command || ['help', '-h', '--help'].includes(command)) {
    console.log(usage());
    return;
  }
  if (command === 'doctor') {
    const result = doctor();
    print(result, options.json);
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'face-model') {
    const result = await ensureFaceModel();
    console.log(result.downloaded ? '顔の動きを読み取る準備ができました。' : '取得済みです。');
  } else if (command === 'prepare') {
    print(prepareJob(positional[0], options.name), true);
  } else if (command === 'colab-url') {
    print(colabConnectionInfo(), options.json);
  } else if (command === 'cell') {
    const [jobId, cellName] = positional;
    if (!jobId || !cellName || !/^0[1-4]-(upload|setup|run|download)\.py$/.test(cellName)) throw new Error('Usage: still2rig-psd cell JOB 01-upload.py');
    const file = path.join(jobRoot(jobId), 'colab', cellName);
    if (!fs.existsSync(file)) throw new Error(`Unknown cell: ${cellName}`);
    process.stdout.write(fs.readFileSync(file, 'utf8'));
  } else if (['split-landmarks', 'split-auto', 'split-import'].includes(command)) {
    print(splitCommand(command, positional[0], positional[1], options), true);
  } else if (command === 'split-peel-preview') {
    print(peelPreview(positional[0], options), true);
  } else if (['split-requests', 'split-result'].includes(command)) {
    print(splitGeneration(command, positional[0], options), true);
  } else if (command === 'split-rig-layers') {
    print(splitRigLayers(positional[0], options), true);
  } else if (command === 'arm-requests' || command === 'arm-import') {
    print(armCommand(command, positional[0], options), true);
  } else if (command === 'import') {
    print(importBundle(positional[0], positional[1]), true);
  } else if (command === 'finalize') {
    print(finalize(positional[0], options), true);
  } else if (command === 'repair') {
    print(repair(positional[0], options), true);
  } else if (command === 'motion-qa') {
    const result = motionQa(positional[0], options);
    print(result, true);
    if (options['negative-fixture'] ? !result.behavedAsExpected : !result.pass) process.exitCode = 1;
  } else if (command === 'derive-expressions') {
    print(deriveExpressions(positional[0]), true);
  } else if (command === 'expression-requests') {
    print(expressionRequests(positional[0], options), true);
  } else if (command === 'expression-candidates') {
    print(expressionCandidates(positional[0], options), true);
  } else if (command === 'import-expressions') {
    print(importExpressions(positional[0], positional[1], options), true);
  } else if (command === 'status') {
    print(positional[0] ? jobStatus(loadJob(positional[0]).manifest) : listJobs(), options.json);
  } else if (command === 'self-test') {
    const result = selfTest();
    print(result, true);
    if (!result.ok) process.exitCode = 1;
  } else {
    throw new Error(`Unknown command: ${command}\n\n${usage()}`);
  }
}
