# Still2Rig PSD

Turn a character illustration into a layered PSD with See-through or Codex image
generation. Open the PSD in the built-in WebUI to check how the avatar moves.

[日本語版](README.ja.md)

![Still2Rig PSD WebUI showing a layered character and motion controls](docs/assets/still2rig-psd-webui-preview.webp)

Load a generated PSD in the built-in WebUI to check eye and mouth states,
automatic blinking, hair and full-body motion, positioning, and zoom.
While working in OBS, you can also switch expressions from Stream Deck,
Shortcuts, or curl. See [external expression controls](webui/README.md#switching-expressions-from-other-apps).

Attach an image and ask your agent to “make a PSD avatar from this image.”
If you haven't specified a method, the agent explains the two options and asks
which you want before sending the image anywhere.

| Method | How it separates the layers | What you need |
| --- | --- | --- |
| See-through | Separates the illustration into parts on a GPU. | An approved Google Colab L4 session or your own See-through installation on a GPU. |
| Codex image generation | Uses the source image and generated drawings to reconstruct hidden parts. | An agent with access to Codex image generation and your approval to send the image and crops to it. No Colab setup or local GPU is required. |

Both methods use local tools to assemble the PSD and check the result.

> **Status: v0.1 alpha.** A single neutral image cannot reliably provide real
> closed-eye and alternate-mouth artwork. Still2Rig PSD reports missing
> expression art instead of presenting a placeholder as production-ready.

## What it uses

- Codex image generation for drawing hidden parts and mapping visible layers
- [See-through](https://github.com/shitagaki-lab/see-through) for semantic
  single-image layer decomposition
- [Colab MCP Go](https://github.com/shinshin86/colab-mcp-go) for local,
  approval-gated control of a Google Colab notebook
- Local tools for hash verification, layer cleanup, deterministic PSD assembly,
  and structural QA
- A built-in WebUI for blink, mouth, body, hair, drag, and zoom previews, plus
  plain-language front/back overlap repair, before/after comparison, progress
  feedback for slower PSD rebuilds, and safe export

## Using another agent or a local See-through

- **Agents other than Codex (Claude Code, for example):** the workflow is
  written in `.agents/skills/still2rig-psd/SKILL.md` and `AGENTS.md`. Ask your
  agent to read both files and convert your image to a PSD. To use Colab,
  register `scripts/start-colab-mcp.sh` as an MCP server with the same settings
  as `.codex/config.toml`. How you register it depends on the agent.
- **Local See-through:** to run See-through on your own GPU instead of Colab,
  tell the agent not to use Colab and to separate the layers with your local
  See-through. This repository does not ship commands for a local run, so you
  set up and run See-through together with your agent. Once the separated
  layers are imported in this project's format, PSD assembly, QA, and the WebUI
  preview work the same way as with Colab.

## Making a PSD with Codex image generation

Codex draws the parts
hidden behind the front hair and other front parts, and the local tools split
the layers by comparing those drawings with your image.

- **What you need:** Codex with built-in image generation. Other agents can
  follow the same steps only if they can call Codex's image generation.
- **What is sent:** your image and crops of it go to Codex image generation.
  Codex asks before sending anything.
- **How to ask:** attach the image and say, for example, "Make a PSD from this
  image with Codex image generation."

Codex marks a few points by eye (eyes, brows, ears, mouth, nose, chin, hair
part, bang tips, collar, a box for glasses or a hat, and any background showing
between the legs or between an arm and the body). It then generates the
images the split needs, one at a time:

1. The image with the front hair, glasses and hats removed
2. The head with all hair removed, showing the hidden skin, neck and clothing
3. The back hair hidden behind the face
4. A flat color map showing which part each visible pixel belongs to
5. A flat color map of the eyes, brows, nose and mouth
6. Closed eyes and an open mouth (and a closed mouth when the image lacks one)

A typical image takes 7–8 generations. Each image is capped at 12, and every
generated original is kept under the ignored job directory. Each result must
pass the same import checks before it is used. Outside the face, the stacked
layers match the original image; the generated face replaces the original face
skin, eyes, brows, nose and mouth. Finish with `motion-qa` as in the See-through
route.

Limits: front-facing bust-up images work best. Small differences can remain
at the edges of generated parts, such as a one-pixel shift along the mouth line.
Check the preview before you use the PSD.

## Quick start

### Install the shared tools and request a PSD

Install Node.js 20.19 or newer and Python 3.9 or newer. From the project root, run:

```bash
npm install
python3 -m pip install -r requirements-local.txt
```

Open the project in your coding agent. Attach a PNG, JPEG or WebP image, or
provide its local path. In Codex, for example:

```text
Use $still2rig-psd to make a layered PSD avatar from this image. Check the
result and tell me how to open the preview.
```

You can name a method in the request or choose one when the agent asks. For
Codex image generation, approve the images to be sent and follow the
[generation steps](#making-a-psd-with-codex-image-generation).

### If you choose See-through on Google Colab

You need Go 1.25 or newer and a Google Colab account with an L4 runtime.

```bash
go install github.com/shinshin86/colab-mcp-go/cmd/colab-mcp-go@v0.0.0-20260824110853-5c9e997958bf
npm run doctor
```

Make sure `$(go env GOPATH)/bin` is on `PATH` before starting Codex.
The install command pins the Colab MCP Go revision tested by this project.

Open the project root in Codex and trust the repository-scoped
`.codex/config.toml`. Restart Codex once if the Colab MCP tools do not appear in
the current session. The project does not require changes to your global Codex
configuration. Its bridge selects an available localhost port automatically,
so it can coexist with a Colab MCP process started by another Codex project.

Colab MCP Go itself is not bundled in this repository. The project configuration
starts the separately installed `colab-mcp-go` command when needed. It does not
discover or attach to an already-running global process; it starts a dedicated
process on an available port. Other Colab MCP processes can remain running. A
Codex restart is needed only when loading a changed MCP configuration into the
current session, not for every PSD conversion.

Once Colab is set up, the agent:

1. Copies the image into the Git-ignored work area and records its SHA-256 hash.
2. Generates the exact upload, setup, inference, and download cells.
3. Shows a tokenized Colab URL and waits for your connection approval.
4. Runs a pinned See-through revision on the approved L4 runtime.
5. Verifies the downloaded bundle, cleans the layers, assembles the PSD, and
   runs structural QA.
6. Reports the PSD path, QA result, and any expression or motion work still
   required.

When Colab downloads the result ZIP in your browser, Codex may ask for its local
path if it cannot locate the download automatically.

The Colab URL contains a connection token. Do not publish it, share it, or
include it in screenshots.

### Preview the PSD

Start the built-in local preview:

```bash
npm run preview
```

Open the printed local URL. The WebUI lists generated PSDs from
`.still2rig-psd/jobs/*/output/`, selects the newest result, and also accepts a
local PSD through file selection or drag-and-drop. For a generated PSD,
**Open save location** opens its output folder in the operating system's file manager.

New PSDs open with **Still2Rig PSD Runtime**. You can switch to the original
Anime2.5D motion in the preview or use the [standalone browser package](runtime/README.md)
(try the [interactive demo and copyable code playground](https://shinshin86.github.io/still2rig-psd/) online or with `npm run demo`; see [examples/runtime-demo](examples/runtime-demo/README.md)). To display the avatar on your own site, build the static
player with `npm run preview:build` and place the PSD alongside `embed.html`.
See the [iframe example and deployment instructions](webui/README.md).

A PSD starts its whole-body idle motion as soon as it opens; **Stop** pauses
it. Idle gestures hold a pose, then move quickly to the next with the eyes
leading and the head, torso and arms following. In a PSD with separated arm
layers, the arms turn about the shoulders. Arms drawn held far out rest a little
closer to the body, lift or come in during gestures, and trail body movement.
**Detailed settings → Raise or lower arms** moves them, and **Hands together in
front** switches to the drawn front pose when the PSD contains one.

Before any PSD is open, **画像から新しくPSDを作る** copies a conversion request
for Codex or Claude Code; paste it into the agent and add the image file's
location on the last line. The preview remembers which agent you chose.
The **Fix overlaps** mode supports alpha-aware canvas selection, offers candidates
when multiple parts overlap, moves parts forward or backward, compares the edit
with the source, supports detailed mouse-based drag sorting on desktop, and
downloads a verified copy without overwriting the original PSD. Touch-based layer
sorting on phones is not supported.

### 5. Prepare closed-eye and open-mouth artwork

In the preview, number keys 1–9 (including the numeric keypad) switch expressions in button order; each button shows its number.

For a generated PSD, **表情の絵を作ってもらう** in the preview groups requests by
expression button and shows which drawings are already present. Both the panel
and its expression list start collapsed, with a count of expressions missing art.
Missing artwork is selected initially. Existing expressions offer **作り直す**
with an optional note. Redrawing shared art also changes other expressions that
use it; for example, smiling eyes are shared by joy and wink.
With **Codex**, the panel explains that face crops are sent to Codex image
generation, and copying the request records that agreement. One request covers
all selected expressions: generate one image per drawing, accept the first that
passes import checks and visual review, and retry a failed drawing at most twice.
Skip any drawing that still fails, preserve its previous art, and continue with
the others. Import accepted drawings together and finish with one overview,
retry/skip reasons, and test results. No candidate selection is needed between
expressions. With **Claude Code**, which cannot generate images, the request
prepares all files and explains what to send to an approved image generator and
where to save each result. After those images are available, it performs the same
review and import flow. PSDs opened from your computer do not have the conversion
data this needs, so the panel only explains that.

You can also run the commands directly:

```bash
npm run still2rig-psd -- expression-requests demo --only eyes_sad,mouth_frown
# After consent, generate one image using each input.png, mask.png and prompt.txt.
# Save results/eyes_sad.png and results/mouth_frown.png.
# Check each image without changing the PSD; inspect its exported preview too.
npm run still2rig-psd -- import-expressions demo --only eyes_sad --read-only --preview-dir .still2rig-psd/review/demo/eyes_sad
npm run still2rig-psd -- import-expressions demo --only mouth_frown --read-only --preview-dir .still2rig-psd/review/demo/mouth_frown
# When both pass checks and visual review, import them together.
npm run still2rig-psd -- import-expressions demo --only eyes_sad,mouth_frown
npm run still2rig-psd -- repair demo --expressions .still2rig-psd/jobs/demo/generated-expressions
```

Inspect whether each image reads as the intended expression, matches the original
style, line weight and colors, avoids duplicate eyes/brows/mouths, and adds nothing
outside the requested region. Keep requests and their recorded hashes unchanged
until all images have been reviewed and imported. `--only` limits validation and
replacement to the named drawings, preserving other imported art. If an image
fails after two retries, omit it from the final import list; if none pass, skip
repair and report the reasons. Never weaken checks to accept an image.

`expression-candidates` and `import-expressions --pick` remain available for
optional numbered comparisons and development. Read-only review does not change
the source PSD, manifest, or imported artwork. `--preview-dir` selects a review
directory under `.still2rig-psd/` outside the source data; `--request-dir` selects
archived requests. Passing import checks alone does not establish visual quality.

Requests use a face crop of the current PSD layers, including the latest repair,
with front hair and head accessories hidden. Import removes pixels matching the
face underlay and restores only the new expression artwork to the PSD canvas. It rejects changed
layers, wrong proportions, global misalignment, or excessive changes in the
opaque band around the editable area. Drawn artwork
remains the first choice. Generated art must pass the existing expression QA and
visual review; importing it does not establish readiness.
`repair` automatically reuses layer overrides from the preceding repair and
reports what it inherited. Use `--no-layer-overrides` to deliberately drop them.
If a legacy repair's overrides cannot be found, repair stops and asks for an
explicit directory or removal instead of discarding corrected layers.

## Automation and consent on Google Colab

| Codex handles | You control |
| --- | --- |
| Preparing the local run and generated notebook cells | Choosing the Chrome profile and Google account |
| Running See-through after connection approval | Opening the Colab URL and selecting an L4 runtime |
| Verifying the returned archive and hashes | Approving the Colab MCP connection |
| Cleaning layers, assembling the PSD, and running QA | Deciding when to disconnect or delete the runtime |
| Reporting the output and preview command | Providing real expression artwork when the source image does not contain it |

Still2Rig PSD does not automate Chrome, sign in to Google, select an account,
allocate a runtime, edit global Codex settings, or disconnect a Colab runtime.

## Output structure

Every run is stored under the Git-ignored `.still2rig-psd/jobs/<name>/`
directory:

```text
.still2rig-psd/jobs/<name>/
  input/                 copied source image
  colab/                 generated notebook cells
  raw/imported/          verified layer bundle
  processed/layers/      cleaned full-canvas layers
  output/<name>.psd      assembled PSD
  reports/               contact sheet and QA reports
  job.json               hashes, settings, and provenance
```

Input art, generated PSDs, Colab tokens, logs, screenshots, videos, model
weights, and downloaded archives are ignored by Git by default.

## Quality checks and limitations

The CLI reports the first two cumulative levels below after `finalize` or
`repair`. The third level comes from `motion-qa`, which records the built-in
preview renderer against `configs/motion-qa-contract.json`.

| Level | Meaning |
| --- | --- |
| **Structure checked** | The PSD was written in the configured order and structural QA passed its required layers and critical front/back relationships. Hashes are verified separately by the workflow. |
| **Mouth/closed-eye files checked** | `mouth_open` and `eye_close` are present, are not built-in placeholders, and passed registration and numeric mouth checks. Visual review is still required. |
| **Motion checked by an adapter** | `motion-qa` recorded the built-in preview renderer and every declared motion check passed. Other renderers are not covered. |

The default back-to-front order is `back hair` → lower-body clothing →
`handwear` → `topwear` → optional `arm_right` and `arm_left` → neck → ears →
face → eyes, brows, nose, and mouth → `front hair` → headwear. A hand crossing
in front of the shirt needs separate back and front artwork to represent both
depths.

If the source does not show an open mouth or closed eyes, those states cannot be
determined reliably. `--preview-placeholders` is only for exercising the
controls and is not treated as real expression art. Prefer drawn expression
files, or files made with an image generation tool, passed with
`--expressions`. When neither is available, `derive-expressions` can draw a
stopgap open mouth and closed eyes from the neutral layers; passed with
`--preview-expressions`, they appear in the preview but keep
`productionReady=false`.

See [Understanding the generated PSD](docs/quality-gates.md) for the exact layer
contract, required expression files, and what each reported level proves.
Still2Rig PSD does not claim one-click Live2D production readiness.

## Direct CLI

The repository skill normally runs these commands for you. They are also
available for debugging or manual operation:

```bash
npm run still2rig-psd -- prepare ./character.png --name demo
npm run still2rig-psd -- colab-url
npm run still2rig-psd -- status demo
npm run still2rig-psd -- import demo /path/to/still2rig-psd-demo.zip
npm run still2rig-psd -- finalize demo --expressions /path/to/expression-layers
npm run still2rig-psd -- repair demo --expressions /path/to/repaired-expression-layers
npm run still2rig-psd -- derive-expressions demo
npm run still2rig-psd -- repair demo --preview-expressions .still2rig-psd/jobs/demo/preview-expressions
npm run still2rig-psd -- motion-qa demo
```

`repair` reuses the verified imported result without rerunning Colab. It backs
up the current PSD and reports under the ignored job directory, rebuilds in an
isolated repair directory, runs structural QA, and replaces the previewed PSD
only after the repaired build succeeds. It then replaces the QA report, build
report and contact sheet in `reports/`, so `reports/` always describes the
current PSD. Each repair keeps its own copy under `repairs/<id>/`.

Run `npm run still2rig-psd -- status demo` to see the current results first.
Under `current`, a motion QA entry with `"current": false` was recorded for an
earlier PSD; run `motion-qa` again.

### Separate the arms in a finished PSD

For a full-body character with both arms visible, provide a shoulder point and
a bounding box for each arm. See the [arm landmarks and checks](docs/quality-gates.md#separate-arms-in-a-finished-psd).

```bash
npm run still2rig-psd -- arm-requests demo --landmarks ./arms.json
# With the image owner's approval, use the request to draw the body without arms.
npm run still2rig-psd -- arm-import demo --result ./body-without-arms.png
npm run still2rig-psd -- repair demo --arm-layers
```

Before repairing, inspect the extracted arms and the preview with both arms
hidden. The repair writes a new PSD in the job's output directory and keeps
the previous PSD. The arm layers are named from the character's perspective.

After separating the original arms, add a drawn pose with both hands in front:

```bash
npm run still2rig-psd -- arm-requests demo --front
npm run still2rig-psd -- arm-import demo --front --result ./front-pose.png --contours ./front-arms.json
npm run still2rig-psd -- repair demo --arm-front-layers
```

Use the request's armless image to draw the pose. Trace each drawn arm using the
[front-arm contour format](docs/quality-gates.md#add-a-front-arm-pose), then review
the isolated arms and the composite before repairing. The new arm layers are
hidden by default, so the PSD opens with the original pose.

## Security and privacy

- The Colab MCP bridge listens on localhost and requires a random connection
  token.
- With Codex image generation, the source image and crops go to Codex with your approval.
- With See-through on Colab, the source image and generated cells go to the approved Colab
  runtime for processing. The runtime remains assigned until the user releases
  it.
- The built-in preview listens on `127.0.0.1` and serves only known generated
  PSD files from the ignored output directories.
- Imported ZIP files are treated as untrusted and checked for traversal,
  symbolic links, size limits, and hash mismatches.
- Do not publish source art or generated assets unless you have the necessary
  rights.

See [Security, privacy, and consent](docs/security.md) for the full trust model.

## Licensing

Still2Rig PSD is MIT licensed. See-through and Colab MCP Go are separate
Apache-2.0 projects. The preview redistributes the MIT-licensed Anime2.5DRig
`rigger.js` runtime with its license text. Model weights downloaded by upstream
tools may have additional terms.

See [NOTICE.md](NOTICE.md) for third-party notices.

## Documentation

- [Codex and Colab workflow](docs/codex-workflow.md)
- [Architecture and provenance](docs/architecture.md)
- [Understanding the generated PSD](docs/quality-gates.md)
- [Security, privacy, and consent](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Built-in PSD preview](webui/README.md)
