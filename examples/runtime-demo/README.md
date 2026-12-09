# Still2Rig PSD Runtime Live Demo

An interactive browser showcase and copyable code playground powered by
[`still2rig-psd-runtime`](../../runtime/README.md).

## What it demonstrates

- Switching between multiple layered Still2Rig PSD avatars (or dropping any local `.psd` file)
- All 9 drawn expressions (`setExpression`)
- Built-in & custom loop actions with adjustable speed (`setAction`, `getAvailableActions`)
- Smooth camera framing (`setCameraPreset`: full / bust / face)
- Cursor look tracking (`setLookTarget`), mood effects (`setMoodEffects`), motion & wind tuning (`setMotionStyle`, `setHairMotion`)
- Real-time Web Audio lip-sync (`setVoiceMouth`) using both a built-in synthetic voice sample and live microphone input
- A live code panel that updates to show the exact JS/TS snippet for each control

## Run locally

From the repository root:

```bash
npm run demo
```

During local development, Vite automatically serves `.still2rig-psd/exports/miko-starry-idol.psd`
and `.still2rig-psd/exports/miko-gothic-lolita.psd` at `/models/*.psd` if they exist locally.
You can also drag and drop any Still2Rig `.psd` file onto the stage.

## Static build & hosting

```bash
npm run demo:build
```

The built static site is written to `examples/runtime-demo/dist/`.

To bundle sample `.psd` files for a static deployment (such as GitHub Pages or Cloudflare Pages)
without committing binary `.psd` files to Git:

1. Place `miko-starry-idol.psd` and `miko-gothic-lolita.psd` under `examples/runtime-demo/public/models/` (ignored by `.gitignore`) before running `npm run demo:build`, **or**
2. Set `VITE_MODEL_BASE_URL` at build time to the HTTPS URL hosting those `.psd` files:

```bash
VITE_MODEL_BASE_URL=https://example.com/models npm run demo:build
```

## Model credit & license

- Demo avatars feature **Miko** ([miko.aituberonair.com](https://miko.aituberonair.com/)).
  Miko's license allows embedding in demos, apps, and websites with credit, while prohibiting standalone redistribution of the asset files by third parties.
- `still2rig-psd-runtime` and this demo code are distributed under the MIT License.
