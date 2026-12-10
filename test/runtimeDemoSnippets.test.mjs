import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnippet } from '../examples/runtime-demo/src/codeSnippets.ts';
import { dictionaries, selectLocale } from '../examples/runtime-demo/src/i18n.ts';

const baseState = {
  modelFileName: 'miko-starry-idol.psd',
  expression: 'neutral',
  action: null,
  actionSpeed: 1,
  cameraPreset: 'full',
  manualCamera: null,
  lookFollow: true,
  foreheadShadow: 0,
  eyeDim: 0,
  poseStrength: 1,
  hairWind: 1,
  voiceActive: false,
  lastCommand: null,
};

test('live snippet reflects selected expression, action speed, camera, and highlights the last command', () => {
  const snippet = buildSnippet('live', {
    ...baseState,
    expression: 'joy',
    action: 'hop',
    actionSpeed: 1.25,
    cameraPreset: 'bust',
    lastCommand: 'action',
  });
  assert.match(snippet.code, /fetch\('\.\/models\/miko-starry-idol\.psd'\)/);
  assert.match(snippet.code, /avatar\.setExpression\('joy'\);/);
  assert.match(snippet.code, /avatar\.setAction\('hop', \{ speed: 1\.25 \}\);/);
  assert.match(snippet.code, /avatar\.setCameraPreset\('bust', \{ duration: 0\.45 \}\);/);
  const lines = snippet.code.split('\n');
  assert.ok(snippet.highlightLine && lines[snippet.highlightLine - 1].includes("avatar.setAction('hop'"));
});

test('live snippet shows and highlights the manual camera position', () => {
  const snippet = buildSnippet('live', {
    ...baseState,
    cameraPreset: 'face',
    manualCamera: { x: -0.125, y: 1.1, scale: 1.75 },
    lastCommand: 'camera',
  });
  assert.doesNotMatch(snippet.code, /setCameraPreset/);
  assert.equal(
    snippet.code.split('\n')[snippet.highlightLine - 1],
    'avatar.setCamera({ x: -0.125, y: 1.1, scale: 1.75, duration: 0, allowExtendedOffsets: true });',
  );
});

test('live snippet includes optional mood, motion, wind, and voice calls only when active or changed', () => {
  const quiet = buildSnippet('live', baseState);
  assert.doesNotMatch(quiet.code, /setMoodEffects/);
  assert.doesNotMatch(quiet.code, /setMotionStyle/);
  assert.doesNotMatch(quiet.code, /setHairMotion/);
  assert.doesNotMatch(quiet.code, /setVoiceMouth/);

  const active = buildSnippet('live', {
    ...baseState,
    modelFileName: 'miko-gothic-lolita.psd',
    foreheadShadow: 0.4,
    eyeDim: 0.2,
    poseStrength: 1.3,
    hairWind: 1.5,
    voiceActive: true,
    lastCommand: 'voice',
  });
  assert.match(active.code, /setMoodEffects\(\{ foreheadShadow: 0\.4, eyeDim: 0\.2 \}\)/);
  assert.match(active.code, /setMotionStyle\(\{ poseStrength: 1\.3 \}\)/);
  assert.match(active.code, /setHairMotion\(\{ wind: 1\.5 \}\)/);
  assert.match(active.code, /avatar\.setVoiceMouth\(openness, vowelForm\)/);
});

test('quickstart, voice, and actions tabs produce copyable code using still2rig-psd-runtime', () => {
  for (const tab of ['quickstart', 'voice', 'actions']) {
    const snippet = buildSnippet(tab, baseState);
    assert.match(snippet.code, /from 'still2rig-psd-runtime'/);
    assert.match(snippet.code, /loadAvatar\(/);
  }
  const voice = buildSnippet('voice', baseState);
  assert.match(voice.code, /createAnalyser\(\)/);
  assert.match(voice.code, /avatar\.setVoiceMouth\(/);
});

test('the Japanese and English dictionaries have the same message keys', () => {
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.ja).sort());
});

test('language selection gives the URL priority over storage and the browser language', () => {
  assert.equal(selectLocale('en', 'ja', 'ja-JP'), 'en');
  assert.equal(selectLocale('ja', 'en', 'en-US'), 'ja');
  assert.equal(selectLocale('fr', 'ja', 'en-US'), 'ja');
  assert.equal(selectLocale(null, 'en', 'ja-JP'), 'en');
  assert.equal(selectLocale(null, null, 'ja-JP'), 'ja');
  assert.equal(selectLocale(null, null, 'fr-FR'), 'en');
});

test('the English snippets translate the prose and comments without changing executable code', () => {
  for (const tab of ['live', 'quickstart', 'voice', 'actions']) {
    const state = { ...baseState, voiceActive: true };
    const japanese = buildSnippet(tab, state, 'ja');
    const english = buildSnippet(tab, state, 'en');
    const executable = snippet => snippet.code.split('\n').map(line => line.split('//')[0].trimEnd());
    assert.notEqual(english.title, japanese.title);
    assert.notEqual(english.description, japanese.description);
    assert.match(english.code, /\/\/ [A-Z]/);
    assert.doesNotMatch(`${english.title} ${english.description} ${english.code}`, /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u);
    assert.deepEqual(executable(english), executable(japanese));
    assert.equal(english.highlightLine, japanese.highlightLine);
  }
});
