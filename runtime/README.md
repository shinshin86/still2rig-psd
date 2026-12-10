# Still2Rig PSD Runtime

Animate a layered Still2Rig PSD on an HTML canvas using the same motion code as
the WebUI. The browser ES module bundles the PSD reader, the Anime2.5DRig-derived
rigger, and the Still2Rig renderer.

## Install

```sh
npm install still2rig-psd-runtime
```

The package is a browser ES module with TypeScript declarations. Use it with a
bundler such as Vite. The browser needs WebGL.

## Show an avatar

Place a PSD made by Still2Rig PSD where your app can fetch it, such as
`public/character.psd` in a Vite app. The canvas takes its resolution from the
PSD.

```html
<canvas id="avatar" style="width: 320px; max-width: 100%; height: auto"></canvas>
<script type="module" src="/src/main.ts"></script>
```

```ts
// src/main.ts
import { loadAvatar } from 'still2rig-psd-runtime';

const canvas = document.querySelector<HTMLCanvasElement>('#avatar')!;
const response = await fetch('/character.psd');
if (!response.ok) throw new Error('Could not load character.psd');
const avatar = await loadAvatar(canvas, await response.arrayBuffer());
window.addEventListener('pagehide', event => {
  if (!event.persisted) avatar.dispose();
});
```

`loadAvatar` starts idle motion and automatic blinking. Idle motion holds a
pose, then moves quickly to the next, with the eyes leading and the head, torso
and arms following. If the PSD has separated `arm_right` and `arm_left` layers,
the arms turn about the shoulders, rest a little closer to the body when drawn
held far out, and trail the body's movement. A hidden hands-in-front pose
(`arm_right_front`, `arm_left_front`) is used from time to time during idle
motion.

`loadAvatar` rejects if the PSD cannot be read, lacks a face layer, or WebGL is
unavailable. Use a separate
canvas for each active avatar. Call `dispose()` when removing or replacing one.

| Method | Input |
| --- | --- |
| `setCamera({ x, y, scale, duration, allowExtendedOffsets })` | Set offsets as canvas fractions (−1 to 1 by default) and scale (0.5–3). Set `allowExtendedOffsets: true` to use the same offset limits as the presets. Duration is in seconds and defaults to 0. |
| `getCamera()` | Read the current `{ x, y, scale }`, including during a transition. The offsets are fractions of the canvas width and height. |
| `setMotionStyle({ poseResponse, poseStrength, secondarySettling })` | Set how quickly the head and body respond (0–1), how far they travel (0–1.5), and how long hair and fabric take to settle (0–1). Defaults are 0.5, 1 and 0.5. Pass any subset, or pass the parameters from an exported WebUI motion profile. |
| `setHairMotion({ amplitude, periodSeconds, afterMotion, wind })` | Change any subset during playback. Amplitude is 0–2 (default 1), the wind cycle is 1.6–6.4 seconds (default 3.2), and after-motion is 0–1 (default 0.5). Set wind to 0 to see how the hair settles after a turn. |
| `setLookTarget({ x, y })` | Normalized coordinates from −1 to 1. Pass `null` to release the target. |
| `setClothMotion({ skirt, accessories, lag })` | Change skirt and fold motion, accessory motion (including waist bows and head ornaments), or fabric lag during playback. Each takes a value from 0 to 1. Omitted settings retain their current values. |
| `setTrackingInput(pose, weight, smoothing?)` | Supply head, body, eye or mouth values and a blend weight from 0 to 1. For continuous raw camera samples, pass a third argument (try 0.3) to stabilize the head and body. The default 0 accepts prefiltered samples or occasional pose commands. Pass `null, 0` to release tracking. |
| `setExpression(id)` | Select a drawn expression, such as `joy`, `sad` or `neutral`. Returns false if unavailable. |
| `setVoiceMouth(openness, form?)` | Opening ranges from 0 to 1. Optionally supply the lip form at the current audio playback time, from −1 (spread) to 1 (rounded). Pass `null` to release voice input. |

For a speaking smile, pair the drawn open mouth (`mouth_laugh`) with a closed smile
(`mouth_smile_close`). For an unhappy expression, pair `mouth_frown` with
`mouth_frown_open`. These PSD layers are optional. Existing avatars keep their
available mouth drawings. A silent input of 0 closes the selected pair.

## Build from source

Run `npm run runtime:build` at the repository root to build `runtime/dist/`.
Run `npm pack --workspace still2rig-psd-runtime` to make an installable tarball.

## License

Still2Rig PSD Runtime is distributed under the MIT License. Its rigger and
renderer derive from [Anime2.5DRig](https://github.com/852wa/Anime2.5DRig),
Copyright (c) 2026 hakoniwa, MIT License. When you redistribute the module,
include the license files in `dist/licenses/`.
