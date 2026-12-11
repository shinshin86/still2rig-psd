# Still2Rig PSD Runtime Live Demo

An interactive browser showcase and copyable code playground powered by
[`still2rig-psd-runtime`](../../runtime/README.md).

Try it online: https://shinshin86.github.io/still2rig-psd/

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

The two sample PSDs load from the
[official Miko asset site](https://miko.aituberonair.com/downloads/), so the demo needs an internet
connection. The three voice clips are in `public/voice/`.
You can also drag and drop any Still2Rig `.psd` file onto the stage.
Use **English** or **日本語** in the header to switch languages without reloading.
Add `?lang=en` or `?lang=ja` to a link to open the demo in that language.

## Static build & hosting

```bash
npm run demo:build
```

The built static site is written to `examples/runtime-demo/dist/`.

To load the sample PSDs from another location, set `VITE_MODEL_BASE_URL` to a folder that holds
`miko-still2rig-idol.psd` and `miko-still2rig-gothic-lolita.psd`. During `npm run demo`,
`VITE_MODEL_BASE_URL=./models` also serves files with those names from `.still2rig-psd/exports/`.

```bash
VITE_MODEL_BASE_URL=https://example.com/models npm run demo:build
```

Pushing to `main` builds the demo and publishes it to GitHub Pages
(`.github/workflows/demo-pages.yml`).

## Model credit & license

- Demo avatars feature **Miko** of AITuber OnAir. See the
  [Miko Character Usage Guidelines](https://miko.aituberonair.com/#terms) for the assets and terms.
  Miko may be used as part of apps, websites, and other works; redistributing the asset files on
  their own is not allowed.
- The voice clips in `public/voice/` were made with the
  [Miko voice model](https://huggingface.co/shinshin86/miko-voice-piper-plus) and fall under the
  same guidelines. Do not redistribute the `.wav` files on their own.
- `still2rig-psd-runtime` and this demo code are distributed under the MIT License.
