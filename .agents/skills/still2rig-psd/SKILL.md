---
name: still2rig-psd
description: Convert a static anime character image into a verified layered PSD with See-through or Codex image generation. Ask which method to use for a new conversion when unspecified. Use for Still2Rig PSD conversion, repair, import, or QA requests; do not use for unrelated PSD editing or general browser automation.
---

# Still2Rig PSD

Use the project CLI as the source of truth for job state and generated Colab
cells. Run commands from the repository root.

## Choose a method for a new PSD

If the user names a method, use it. Otherwise explain the two options and ask
which they prefer before route-specific setup, opening Colab, or sending images:

- **See-through** separates the image into layers on a GPU. The Colab workflow
  requires the user to select an L4 and approve the connection. Users with a
  local See-through installation can run it on their own GPU.
- **Codex image generation** sends the source image and crops to Codex to draw
  hidden parts and separate layers. It requires an agent that can call Codex
  image generation. The user does not need Colab or a local GPU.

If a method is unavailable, explain the missing prerequisite and let the user
decide how to proceed. Naming the agent (Codex or Claude Code) does not select
a method. When the user has already chosen a method and approved the specified
image transfer, proceed without repeating the question. For repair, import, or
QA on an existing job, continue from its recorded state.

## Preflight and job creation

1. Check the local Node.js, Python, and Pillow prerequisites. For See-through
   on Colab, also run `npm run doctor` to check the bridge. Go and the Colab
   bridge are only required for Colab. Get approval before installing missing
   software and leave global Codex configuration unchanged.
2. Run `npm run still2rig-psd -- prepare <image> [--name <job>]`.
3. Confirm the copied input hash in `.still2rig-psd/jobs/<job>/job.json`.
4. Follow the selected method below. For a local See-through installation,
   follow the [local GPU instructions](../../../README.md#using-another-agent-or-a-local-see-through).

## Codex image generation route

This route splits the image by comparing it with drawings from Codex's built-in
image generation. It needs no Colab or GPU. Only an agent that can call Codex
imagegen can run it.

Consent: every stage sends the source image or a crop of it to Codex imagegen.
Explain this once and get approval before the first generation, unless the
request already states that the user agreed to Codex image generation. The
approval covers Codex imagegen only. Preparing request files sends nothing.

Below, `R` is `.still2rig-psd/jobs/<job>`. For every generation, send the
request's `input.png` (and `mask.png` when present) with its `prompt.txt`
unchanged. Register the untouched result with `split-result`. Never edit a
generated image or write a per-image fix script.

1. Look at the source and write sparse landmarks as JSON, `schemaVersion: 1`,
   with `canvas` equal to the image size. Required keys: `eyes`, `brows`, `ears`
   (two boxes each, listed left to right), `mouth` and `nose` (boxes),
   `chin` and `hairPart` (points), `bangTips` (2–6 points) and `collar`
   (3 points), all left to right. A box is `{center: [x, y], width, height}`.
   Add `accessories: [{layer: "eyewear" | "headwear", box}]` for glasses and
   hats; put other props in the nearest layer from `configs/layer-map.json`,
   and ask before adding a layer.
   Add `backgroundGaps: [[x, y], ...]` for backdrop enclosed below the collar,
   such as between the legs or between an arm and the body. Each point marks
   one gap; white garments are never removed without a point.
2. Run `split-landmarks <job> --landmarks FILE`, then open `R/split/landmarks.png`
   and check every mark before continuing. Orange `gap?` boxes are enclosed
   backdrop-coloured regions that will stay opaque. Declare the real gaps and
   run the command again; leave white garments undeclared. Declared gaps
   appear tinted blue.
3. Run `split-auto <job>`. It prepares the first request in
   `R/split/requests/without-front-hair/`. Check that the square crop does not
   cut through hair tips.
4. Generate the image without front hair, glasses and hats (P1). Register and
   check it:

   ```bash
   npm run still2rig-psd -- split-result <job> --stage p1 --image RESULT
   npm run still2rig-psd -- split-import <job>
   npm run still2rig-psd -- import <job> R/split/bundle.zip
   ```

5. For each stage `p2` (all hair removed), `p3` (hidden back hair),
   `ownership` (visible-part color map) and `face-parts` (eye, brow, nose and
   mouth color map), run `split-requests <job> --stage STAGE`, generate from the
   request in `R/split/generated/STAGE/`, then run
   `split-result <job> --stage STAGE --image RESULT`.
6. Build and check the layers, then assemble the first PSD:

   ```bash
   npm run still2rig-psd -- split-peel-preview <job> --p1 R/split/results/without-front-hair.png \
     --p2 R/split/generated/p2/result.png --request-dir R/split --p1-check R/split/generation-check.json \
     --ownership R/split/generated/ownership/result.png --ownership-request R/split/generated/ownership/request.json \
     --p3 R/split/generated/p3/result.png --p3-request R/split/generated/p3/request.json --refine-ownership
   npm run still2rig-psd -- split-rig-layers <job> --candidate R/ownership-refined-preview
   npm run still2rig-psd -- finalize <job> --layer-overrides R/ownership-rig/layers
   ```

   `split-peel-preview` uses the registered face-parts map and the generated
   face by default. Pass `--face-source original` only when the user wants
   the original face kept exactly.
7. Make the requested expressions. If the user has deferred expression art,
   skip this step and report the missing drawings in QA:
   - Run `expression-requests <job> --only eye_close,mouth_open`. If it asks for
     a closed mouth first, follow "Image-generated expressions" below for
     `mouth_close`.
   - Register each result with `split-result <job> --stage eye_close|mouth_open --image RESULT`.
   - Run `import-expressions <job> --only eye_close,mouth_open --read-only`.
     When the checks pass, run it again without `--read-only`.
   - Rebuild with
     `repair <job> --layer-overrides R/ownership-rig/layers --expressions R/generated-expressions`.
     To fix individual layers later, copy `R/ownership-rig/layers`, replace
     only those files, and pass the copy; unchanged layers keep their edges.
8. Run `motion-qa <job>` and inspect the preview. Report as described in
   "Completion report".

Budget and stops: the CLI records every call in `R/split/generations.json`.
It refuses a 13th registration, and a typical image uses 7–8. Each result must
pass its import checks; never loosen a threshold. If a stage fails twice, or a
check rejects a result that looks right, stop and report the cause and options.
Outside the face, the stacked layers must match the source (white background,
at most 1/255 difference, nothing missing or added). The generated face may
differ only inside the declared face area. Report the small remaining edge
differences honestly.

## Colab consent boundary

Before connecting, tell the user that the next MCP call will wait for their
Colab tab. Run `npm run still2rig-psd -- colab-url` and give that URL to the user so
they can open it in the intended signed-in Chrome profile and select an L4 GPU.

- Use only the `colab-mcp` tools supplied by Colab MCP Go.
- Do not use Chrome control, an in-app browser, Computer Use, or UI automation.
- Do not select an account, accept terms, allocate a runtime, or change a GPU on
  the user's behalf.
- Call `open_colab_browser_connection` only after clearly announcing it. The
  MCP approval prompt is the authorization gate.
- Never call `disconnect_colab_runtime` or delete the runtime. Leave release of
  compute to the user unless they explicitly request it in the current turn.
- Stop after three connection failures and report the exact failure; do not
  switch to another browser or MCP implementation silently.

## Execute the generated cells

After connection, call `list_colab_tools`. Use the notebook tools it reports
(normally `add_code_cell`, `run_code_cell`, and `get_cells`; names can vary).
Add and run these exact generated files in order:

1. `01-upload.py`
2. `02-setup.py`
3. `03-run.py`
4. `04-download.py`

Read a cell with `npm run still2rig-psd -- cell <job> <cell-file>`. Do not rewrite
the cell ad hoc. Wait for completion and inspect outputs after each stage. Stop
on Python exceptions, input-hash mismatch, wrong GPU, revision mismatch, or a
missing output PSD. The final cell starts a normal browser download; it does not
transfer bytes through the MCP response.

## Import and finalize

Once `still2rig-psd-<job>.zip` is present locally, run:

```bash
npm run still2rig-psd -- import <job> /path/to/still2rig-psd-<job>.zip
npm run still2rig-psd -- finalize <job>
```

If the user provides full-canvas, registered expression files named
`mouth_open.png`, `mouth_close.png`, or `eye_close.png`, pass their directory as
`--expressions <dir>`. Use `--preview-placeholders` only when the user wants a
non-production preview. Never describe copied or missing expressions as real
lip-sync or blink art.

Choose the expression source in this order:

1. Drawn expression files from the user: pass them with `--expressions <dir>`.
2. An available image generation tool (for example, Codex image generation):
   use the masked request and import flow below, pass the resulting full-canvas
   files with `--expressions <dir>`, and report them as generated art. Require
   `expressionRegistration=true` and `expressionArtwork=true`, plus visual
   review, before calling them checked.
3. Only when neither is available, as a stopgap: run
   `npm run still2rig-psd -- derive-expressions <job>` and rebuild with
   `repair <job> --preview-expressions <dir>`. The derived layers reuse the
   upper lash line and draw a small fixed-shape mouth, so they are less accurate
   than generated or drawn art. The reports list them under
   `previewExpressions` and keep `productionReady=false`.

For mouth repair, prefer extracting the closed-mouth ink from the registered
original artwork. Do not fill the component interior or carry a skin-colored
rectangle into an expression layer. A derived opposite mouth state is preview
art, not trustworthy production art. Render both mouth states at full-canvas
scale and as a face crop, then require `expressionArtwork=true` and
`mouthWithinTolerance=true` in the QA report before reporting the repair.

## Image-generated expressions

Prepare local requests with:

```bash
npm run still2rig-psd -- expression-requests <job>
```

This creates `.still2rig-psd/jobs/<job>/expression-requests/` with `input.png`,
`mask.png` and `prompt.txt` for `eye_close` and `mouth_open`. The inputs are face
crops of the current PSD layers, including the latest repair. Do not substitute
`input/source.png`: See-through may resize or pad it to a different canvas.
Small crops are enlarged toward a 1024-pixel long side, capped at 4x. Keep the
requested size; `requests.json` records the scale used to restore native pixels.
Front hair and head accessories above the expressions are intentionally hidden;
tell the generator not to add them. Each variant's `underlay.png` is the face
without the source eyes or mouth; keep it local and unchanged for extraction.
Transparent mask pixels may change; opaque mask pixels must remain identical.

Before generation, get the user's approval. The images leave the machine when
sent to the generator. A request copied from the preview with **Codex** selected
says the user already agreed to Codex's built-in image generation; that counts
as approval for Codex imagegen only, not for other services. Otherwise, explain
which face crops and service will be used, then ask and wait. Preparing local
request files alone does not require this consent.

Before generating mouths, inspect the `closedMouth` and `stage` fields returned
by `expression-requests`. Existing closed-mouth ink is retained only when it
passes the configured compactness, line-art and brightness checks. If the stage
is `closed-mouth`, generate only `results/mouth_close.png` from that request,
validate it read-only, import it with `--only mouth_close`, and run the reported
repair command. This also assembles the first PSD when the missing mouth had
prevented initial assembly. Never use the old open, empty or invalid mouth as
the closed reference.

Then follow `nextSteps.resume` to prepare fresh requests for the original
selection. Read the newly generated inputs and hashes; do not reuse images made
from the previous requests. If `resume` is null, the requested closed-mouth
repair is already complete. Both stages belong to the same user request and
need no per-stage approval or candidate selection. If closed-mouth generation
still fails after the permitted retries, report why and omit the dependent
mouths. Non-mouth images can be requested separately without a closed mouth;
a reserved geometric region for masks is not generated mouth artwork.

Prepare all requested drawings together before generating any image. Inspect
each input, mask and prompt, including the editable area beneath the original
front hair. Generate **one image per drawing** using those exact files and save
it as `expression-requests/results/NAME.png`. Keep the requested dimensions and
transparency: ask the generator for a transparent background (for Codex image
generation, `transparent_background=true`). A result that fills the transparent
corners of `input.png` with an opaque color fails the outside check even when
the drawing is correct. Do not change the input, mask, underlay or recorded
hashes.
Preparing files alone never authorizes generation.

Complete every requested expression in one run without asking the user to pick
candidates or approve each expression. For a redraw, replace the selected
expression's existing artwork, reflect any note only in its drawing direction,
and preserve unrelated art. Shared drawings such as blush, smiling eyes and the
frowning mouth affect every expression that uses them; the preview explains this.

If the agent cannot generate images (for example, Claude Code), give all exact
input/mask paths, prompt contents and single-result filenames together. Do not
send images to an unapproved service or substitute derived art. Wait only for
those images to be supplied; after the user reports they are saved, continue
through review, import and repair without intermediate candidate selection.

For each generated image, run the import checks without changing the source:

```bash
npm run still2rig-psd -- import-expressions <job> --only eyes_sad --read-only --preview-dir .still2rig-psd/review/<job>/eyes_sad
```

Inspect the exported artwork and composite. A passing check is necessary but
does not establish visual quality. Accept the first image that passes both the
checks and all of these visual criteria:

- It reads as the intended expression.
- Its style, line weight and colors match the original.
- It has no doubled eyes, brows or mouth.
- It adds no artwork outside the requested region.

If it fails checks or visual review, regenerate that drawing at most twice using
the same unchanged request. Stop generating it as soon as one image passes. If
it still fails, skip that drawing, record the reason and continue with the other
drawings. Preserve any previous art for a skipped drawing. Never weaken checks,
rewrite provenance or edit the mask to make a failing image pass. Source-layer
hash mismatches require fresh requests rather than an artwork retry.

After all drawings have been reviewed, import only the accepted names together,
then repair once. For example, if both of these images passed:

```bash
npm run still2rig-psd -- import-expressions <job> --only eyes_sad,mouth_frown
npm run still2rig-psd -- repair <job> --expressions .still2rig-psd/jobs/<job>/generated-expressions
```

`--only` evaluates and replaces just the named images; other imported art stays
intact. Leave failed drawings out of this list even when their result files are
present. If no drawing passes, do not repair; report the reasons. Keep the source
layers unchanged until this combined import is complete, so all requests retain
valid provenance. A successful direct import clears old numbered-candidate
metadata for the images it replaces.

Open the repaired PSD in the preview. Check all expression buttons, final
close-ups, both transition directions in 0.05 strength steps and blinking.
Retain one overview of all completed expressions. At the end, report that image,
a short table of retry counts and skipped drawings with reasons, tests/build
results and remaining visual differences. Run the applicable tests, build and
motion QA once at the end; rerun only after a meaningful change or failure.
Aim for about 30 minutes for the whole request. Do not stop for per-item approval;
the user can request a specific redo afterwards.

`expression-candidates` and `import-expressions --pick` remain available for
optional comparisons and development, not the standard workflow. Numbered raw
candidates live in `results/candidates/NAME-N.png`. Read-only comparison does not
change the PSD, job state, requests or imported art, and preserves the same import
checks. Review output must stay under `.still2rig-psd/` outside the source job.
Archived requests keep their recorded hashes and layer snapshots.

Repair automatically inherits the preceding layer overrides and expression
source, including preview status, and reports them in `inheritedOptions`. Verify
that corrected layers and expressions remain present. Explicit source flags win;
`--no-layer-overrides` and `--no-expressions` deliberately remove their sources.
To judge a job's current quality, read `current` in `status JOB`. Repair
refreshes `reports/`; a motion QA entry with `"current": false` describes an
earlier PSD, so run `motion-qa` again before relying on it.
Legacy repairs require every recorded file in its conventional directory. If
inputs cannot be resolved, restore them or ask whether to remove them. Supplied
layer overrides retain tiny highlights/ink while still applying the alpha
threshold. Each repair records its effective options.
Layer cleanup hides the inferred neck where the source shows the collar or
clothing in front of it, and reports it as `neckTuck` in
`layer-inspection.json`. Do not draw a neck override only to tuck the neck into
a collar; check `neckTuck` first.

Import validates proportions and current layer hashes. Alignment uses an
8-native-pixel band with input alpha >=240 and subpixel refinement. Meaningful
drift may be compensated only within a 12-pixel displacement magnitude and 3%
uniform scale error; the original result is sampled once. Read the applied
transform as well as the estimate. Shared-white-background RGB comparison avoids
false differences from near-opaque alpha encoding. Symmetric 2-pixel color
matching in `strict` mode keeps the mean/p99 limits at 6/20; direct errors remain in the report.
Face-interior 4x4 tiles add local/flat limits of 24/12 to catch missing ink or
painted patches. Outer hair contours use the global band check. Two character
samples passed; synthetic removed/moved brows, patches and excessive drift must
fail. See `docs/quality-gates.md` for metric boundaries and calibration.
`--read-only` evaluates recorded provenance without changing files; use
`--request-dir DIR` with it to inspect archived requests.

Expression definitions select `protectedCheck`: `eye_close` and `mouth_open`
use `strict`, while `eye_smile` and `blush` use `seam`. Use
`import-expressions JOB [DIR] --protected-check strict|seam` for a temporary
override. Alignment and provenance remain mandatory. In `seam`, whole-outside
mean has limit 18; p99 with reference limit 80 is diagnostic only. Both 3-native-pixel boundary bands use radius-1 blurred
RGB residuals against the original outside and the PSD underlay inside (source
eye/mouth removal is intentional), with mean/p95 limits 6/20. Inner 4x4 tile means have limit 12; outer tile
means and worst locations are diagnostic only because extraction keeps original
artwork outside the mask. `diagnostics.outerTiles` reports its limit comparison
without gating import. Adjacent
inside/outside residual jumps have p95 limit 12. Only opaque reference pixels
are sampled; missing band support fails. Reports identify failed bands and tiles.
Permanent layers in front of the expression can exclude fully covered pixels
from seam metrics. Coverage uses finalized PSD order, offsets, layer opacity 1,
and alpha exactly 255; absent expressions use layer-map insertion order. Hidden,
translucent, masked, clipped, non-normal and animated expression layers do not
establish coverage. Covered residuals are zeroed before blurring. Reports include
the PSD hash, contributors and ignored boundary-pair fraction; fewer than 64
visible boundary pairs fails (coverage fraction is diagnostic). Historical layer snapshots retain the
full check without borrowing the current PSD coverage.

Smiling-eye requests preserve the source white/lash alpha union, including faint
tips, with at least 4 native pixels of lateral margin (or the larger dilation).
This eye envelope takes precedence over front-hair protection; eyebrow protection
remains. Cheek edits stop 4 native pixels inside the face contour.

After restoration, the first three inside pixels fade from one-third to full
extracted alpha, including soft blush; no outside pixels are imported.

Use `--read-only` to evaluate archived results without changing job files.
Optional `--preview-dir .still2rig-psd/review` writes accepted input/art/composite
crops and full-canvas artwork outside the source job. Inspect these crops before
repair. Do not relax limits solely to force an import pass. No import pass
establishes natural expression art or motion quality.

Import removes matching skin using the same RGB comparison where both result
and underlay are nearly opaque, and premultiplied RGBA elsewhere. It removes
tiny components at native scale and restores artwork with soft alpha edges. Read
`generated-expressions/report.json`, including measured protected-pixel errors.
If layers changed, regenerate the requests and results. If protected pixels
changed too much, request a corrected image rather than increasing tolerances
just to obtain a pass. Requests without the underlay must be regenerated. Color
drift above the extraction threshold may still leave skin; existing mouth QA
must still reject unsuitable patches. Inspect face crops and
both full-canvas expression states for color, alignment and edge seams after
repair. Import does not set `productionReady`; existing QA remains authoritative.
Closed-eye registration uses the per-side eyelash/eyewhite alpha union, with iris
fallback and the same 8-pixel horizontal tolerance. Mouth limits and the mouth
request mask share face-bbox-relative settings, with separate closed/open limits.

## Separate arms in a finished PSD

For a full-body source, prepare `arm-requests JOB --landmarks FILE.json` with
one shoulder point and one sleeve-and-hand box per arm. `arm_right` and
`arm_left` use the character's perspective. See the [landmark format and
checks](../../../docs/quality-gates.md#separate-arms-in-a-finished-psd).
With the image owner's approval, use the returned input, mask and prompt to
draw the body without its arms. Run `arm-import JOB --result FILE.png` and
inspect both transparent arms, `arms.jpg` and `arms-hidden.png`. Check the
shoulders, armpits and skirt edges for missing paint or leftover sleeve art.
After visual review passes, run `repair JOB --arm-layers`. The new output
retains the previous PSD and its expressions. The neutral comparison verifies
the layer split at rest. Check the arms moving in `npm run preview` and run
`motion-qa JOB --detail-motion` once at the end.

To add a drawn front pose, use `arm-requests JOB --front` after separating the
original arms. With the owner's approval use its armless image to draw bent
arms at the same shoulder roots. Trace the visible arms on the generated PNG
using the [contour format](../../../docs/quality-gates.md#add-a-front-arm-pose).
Run `arm-import JOB --front --result FILE.png --contours FILE.json`. Review
`arms-front.jpg` and `arms-front.png` for shoulder alignment, fingertips, and
sleeve details. Run `repair JOB --arm-front-layers` after the review. It keeps the
previous PSD and creates a new one with both arm poses. The front layers are
hidden in the PSD's default pose.

## Motion QA

Run `npm run still2rig-psd -- motion-qa <job>` after the PSD is final. It records
the contract captures in the built-in preview renderer and scores them. Run it
again with `--negative-fixture` when the checks themselves changed; that run must
FAIL. Only a passing `motion-qa` report for the current PSD SHA-256 supports a
motion, seam, or hair-motion claim, and only for the built-in renderer.

If the PSD includes visible `eye_smile` or `blush` artwork, motion QA also
captures strengths 0, 0.5, and 1 and checks changes inside the expression region
and stability outside it. Smiling eyes capture every 0.05 step from 0 to 1 plus
0.48 and 0.52. Strengths 0.5, 0.75 and 0.95 must still differ from strength 1,
so an immediate jump to the final drawing fails. Half and fully closed blinks at strength 1
must stay identical. These optional checks
use an RGB delta greater than 1 for faint blush; the regular eye/mouth threshold
remains 24. Missing optional artwork adds no capture requirement and does not
change expression production readiness. Inspect the full strength strip and
adjacent switch frames: automated pixel checks cannot establish natural-looking
intermediate faces or an unobtrusive drawing switch.

The preview and stream page support both strengths (0..1, default 0). In
**細かい設定 → 目・眉**, **笑い目** and **頬の赤らみ** are disabled with a reason
when the PSD has no matching artwork. Below strength 0.5, the lower lid rises
toward a shallow smile contour detected at PSD load. The upper lash retains
its ink band; lower-lash fragments are suppressed before they collapse, and the
white-eye stencil hides the iris from below. Closed-eye artwork stays hidden.
At 0.5 only the smile drawing appears, initially matched to the narrowed eye's
position and width with a thin, shallow curve. Its mesh continuously restores
the original artwork at strength 1. The upper crease keeps its separation;
detached outer marks are hidden while displaced. Drawings never overlap in
opacity, including without closed-eye artwork. Inspect adjacent captures for
remaining differences in lash tips or highlights before accepting the artwork.
Blink-driven brow motion decreases toward the threshold. Smiling eyes follow eye/head controls;
blush follows the head with opacity only. Selecting either part in
**重なりを直す** reveals it.

### Expression combinations

`configs/expression-presets.json` defines the nine faces in the **表情** buttons.
Selection updates only expression sliders over 250 ms; manual changes show
**自分で調整中**. Pose, gaze, normal blinking and voice input stay independent.
An expression that lacks its required artwork is disabled with a reason. Final
eye and mouth shapes use the supplied or generated drawings; neutral-feature
deformation is limited to the brief handoff between drawings. Each side shows
one eye drawing, with only blink closure allowed to overlap. Whole-eye drawings
for anger, sadness, surprise, shyness, fluster and half-closed eyes share the same
retargetable slot and blink-safe transition. Missing optional blush is ignored.
Camera mouth form and brow height add to expression values (clamped to -1..1);
other tracking values keep their existing weighted blend.
All values reach the stream in validated live settings; old profiles use zero
for new controls. Motion QA captures parts, preset blink states and representative
transitions. It checks coverage and wink-side isolation, not visual naturalness.
Inspect every 0.05 strength step, endpoints and representative transitions on
PSDs both with and without optional artwork, and retain close-up evidence.

## Completion report

Report the method used, job id, input SHA-256, See-through revision if used, PSD path and
SHA-256, contact sheet, structural QA result, expression readiness (including
any `previewExpressions`), and the `motion-qa` result or that it was not run. A structurally valid PSD is not automatically a
Live2D- or renderer-ready rig.

Tell the user that `npm run preview` starts the built-in local PSD preview. It
lists finalized outputs and opens the newest PSD without exposing internal job
details in the UI. Do not launch a browser automatically.

For failure modes and the exact trust model, read
`../../../docs/codex-workflow.md` and `../../../docs/security.md` only when they
are relevant.

## Optional mouth artwork

`mouth_laugh` and `mouth_round` use the approved character's masked request and
repair workflow. They are optional; never replace missing art with a claim of
verified generated artwork. Transparent mouth results contain only lip ink,
cavity and tongue. Import validates alpha/placement/skin contamination and
registers their centroid to the closed mouth with a recorded translation of
at most 12 native pixels. It rechecks the mask after registration.

For an archived request, use `import-expressions JOB --read-only --preview-dir
DIR` against its recorded layer snapshot. Inspect the isolated artwork and
composite, retain the report, and pass the validated full-canvas mouth images
with the preceding expression files to `repair JOB --expressions DIR`. Do not
rewrite recorded hashes or silently attach a result to a newer request.

Verify one visible mouth drawing, 0.05 shape steps, 0.01 opening steps around
handoffs, resting/voice/camera opening, both transition directions and at least
two seconds of 30fps speech. Keep pale skin/highlight pixels out of narrow-mouth
recoloring. Test both artwork-present and artwork-missing PSDs and the stream
view. The surprised fallback uses a separate resting-opening floor, not an
overwrite of the speech slider. Neutral and camera closure clear/suppress the
resting floor. Motion capture coverage alone does not establish naturalness.
