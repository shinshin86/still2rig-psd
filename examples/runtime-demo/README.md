# Still2Rig PSD Runtime Live Demo

An interactive browser showcase and copyable code playground powered by
[`still2rig-psd-runtime`](../../runtime/README.md).

## What it demonstrates

- Switching between multiple layered Still2Rig PSD avatars (or dropping any local `.psd` file)
- All 9 drawn expressions (`setExpression`)
- Built-in & custom loop actions with adjustable speed (`setAction`, `getAvailableActions`)
- Smooth camera framing (`setCameraPreset`: full / bust / face)
- Cursor look tracking (`setLookTarget`), mood effects (`setMoodEffects`), motion & wind tuning (`setMotionStyle`, `setHairMotion`)
- Real-time Web Audio lip-sync (`setVoiceMouth`) from short Miko voice clips or live microphone input
- A live code panel that updates to show the exact JS/TS snippet for each control

## Run locally

From the repository root:

```bash
npm run demo
```

During local development, Vite automatically serves `.still2rig-psd/exports/miko-starry-idol.psd`
and `.still2rig-psd/exports/miko-gothic-lolita.psd` at `/models/*.psd` if they exist locally.
Voice clips are served the same way from `.still2rig-psd/exports/voice/*.wav`
(`miko-hello.wav`, `miko-one-picture.wav`, `miko-lipsync.wav`).
You can also drag and drop any Still2Rig `.psd` file onto the stage.
Use **English** or **日本語** in the header to switch languages without reloading.
Add `?lang=en` or `?lang=ja` to a link to open the demo in that language.

## Static build & hosting

```bash
npm run demo:build
```

The built static site is written to `examples/runtime-demo/dist/`.

To bundle the sample files for a static deployment (such as GitHub Pages or Cloudflare Pages)
without committing them to Git:

1. Place the two `.psd` files under `examples/runtime-demo/public/models/` and the three `.wav`
   files under `examples/runtime-demo/public/voice/` (both ignored by `.gitignore`) before
   running `npm run demo:build`, **or**
2. Set `VITE_MODEL_BASE_URL` and `VITE_VOICE_BASE_URL` at build time to the HTTPS URLs hosting
   those files:

```bash
VITE_MODEL_BASE_URL=https://example.com/models \
VITE_VOICE_BASE_URL=https://example.com/voice \
npm run demo:build
```

## Model credit & license

- Demo avatars feature **Miko** of AITuber OnAir. See the
  [Miko Character Usage Guidelines](https://miko.aituberonair.com/#terms) for the assets and terms.
  Miko may be used as part of apps, websites, and other works; redistributing the asset files on
  their own is not allowed.
- The voice clips were made with Miko's voice model. Do not redistribute the `.wav` files on
  their own.
- `still2rig-psd-runtime` and this demo code are distributed under the MIT License.
