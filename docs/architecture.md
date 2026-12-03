# Architecture and provenance

Still2Rig PSD separates trust and compute into four boundaries.

1. **Local project**: stores the original image copy, job manifest, generated
   cells, imported bundle, PSD, and QA under the ignored `.still2rig-psd/`
   directory. During processing, the source image and generated cells are sent
   to the user-approved Colab runtime.
2. **Local MCP bridge**: Colab MCP Go listens only on localhost and proxies the
   user-approved Colab tab. Its connection token is ignored and never recorded
   in job reports.
3. **User-managed Colab runtime**: downloads a pinned See-through checkout and
   model dependencies, performs GPU inference, then packages a hash manifest.
   It remains assigned until the user disconnects or deletes it.
4. **Local PSD preview**: binds to `127.0.0.1`, lists only generated PSD files
   from ignored job output directories, and renders a selected PSD in WebGL.

The repository does not vendor See-through, weights, or Colab MCP Go. The
default revision and inference parameters live in `configs/default.json`.
The trusted project configuration starts a dedicated Colab MCP Go process on an
OS-selected free port. It does not reuse or stop an already-running global MCP
process; the processes can coexist.

## Provenance chain

The local job records the source image SHA-256. The upload cell verifies the
same hash after decoding. The Colab run manifest repeats it and hashes each
result artifact. The result importer verifies those hashes. Finally, the PSD
builder records the output SHA-256 and reads the written PSD back to verify
canvas size and layer order.

Paths stored in committed templates are relative. Per-machine absolute paths
may appear only in ignored runtime state or terminal output.

## Extension points

- Alternate decomposition engines can implement the same result-bundle
  manifest.
- Expression generators can provide full-canvas `mouth_open.png`,
  `mouth_close.png`, and `eye_close.png` without changing PSD assembly.
- Renderer adapters can implement `configs/motion-qa-contract.json` and append
  their evidence to a job report.
- The built-in `webui/` can add renderer-specific capture adapters without
  changing PSD assembly or exposing the rest of the job workspace.

## Motion regions in a PSD

To mark a free end on an existing drawing, place `motion-regions.json` in the
job's `input/` directory before running `finalize` or `repair`. The builder
embeds these coordinates in the PSD's XMP resource. The WebUI and the browser
runtime read them from the PSD. Older PSDs use the existing part detection.

```json
{
  "version": 1,
  "canvas": [320, 480],
  "regions": [{
    "layer": "headwear",
    "material": "chain",
    "pivot": [230, 80],
    "tip": [230, 125],
    "outline": [[215, 72], [245, 72], [246, 140], [214, 140]],
    "feather": 6
  }]
}
```

Use canvas pixels measured from the top left. The pivot is the fixed attachment
and the tip is a point on the neutral drawing. Outline the movable paint and
leave room beyond an exposed edge. The effect fades to zero inside the polygon
boundary over `feather` pixels. Painted joints, hands and legs should lie
outside the region. Adjacent panels blend across their shared fold. Leave
transparent space around a free end so the painted edge can travel with it.
Supported combinations are `chain` or `ribbon` on `headwear`, and `hem` on
`topwear`, `bottomwear` or `skirt`. Headwear annotations replace automatic
pendant detection on that layer.

A skirt can use one region across the front and separate regions for its
longer side panels. Turning the torso drives the fabric even if the waist
barely moves sideways. On headwear, a charm attached to a moving ribbon can
set `parent` to the ribbon's zero-based region index on the same layer. List
the ribbon first. The charm swings from the displaced attachment. Each pass
limits local stretching and compression where the mesh carries visible paint.

For ruffles and stacked fabric, a `hem` region accepts a `folds` array. Each
fold uses the same canvas coordinate system, outline and feather convention as
a region. Trace `pivot` to `tip` along the painted crease, then place `lip` on
the loose edge to one side. For example, a vertical crease from `[120, 260]`
to `[120, 300]` with a lip at `[138, 300]` opens on the right. Keep the outline
inside the visible fabric where another tier or a leg touches it. The crease
follows its panel while the projected width and height of the lip respond to
the turn. Shorter creases respond faster. Use optional `stiffness` from 0.4
to 2.5 (default 1) to distinguish soft cloth from stiff trim of the same
length. The PSD can carry up to 32 folds. Folds share the painted surface and
draw order of their panel. Revealing cloth hidden behind an overlap requires
separately drawn backing.

To animate a continuous row of scallops, add a `ruffles` array to the hem.
Trace each uninterrupted row as 3–32 left-to-right `sections`. Each section
is a triple `[x, seamY, edgeY]` in canvas pixels. Mark changes of depth or
direction along the drawn fringe. For example,
`{"sections":[[20,70,80],[35,66,88],[56,70,84]],"feather":6}`
pins the fabric along the upper contour and lets its deeper middle swing for
longer. The feather fades the offset beyond the loose edge and at the ends.
Split the row where another piece of fabric covers it. The runtime follows
each sewn point on the moving cloth and shares tension between neighbouring
sections of the same row. The skirt strength, cloth lag and settling controls
apply to all rows. A drawing can contain up to 128 sections in total.

A `hem` can also carry `bows`. For each bow, mark its `knot` in canvas
coordinates and a fixed `radius` in pixels that covers the knot or brooch.
List the visible `pieces` with a `kind` of `loop` or `tail`, an outer `tip`,
an `outline` and a `feather`. The renderer first poses the fabric under the
bow. The two loops rock around the knot when the wearer turns, while the free
tails bend and settle according to their length. The accessory control
adjusts the bow's own movement independently of the supporting skirt.

When the ownership split puts an exposed accessory across multiple layers,
`split-rig-layers` accepts a canvas-sized binary grayscale
`input/headwear-mask.png`. White transfers the visible drawing into headwear.
Previously hidden paint behind opaque artwork remains available when the
accessory moves. Check the exposed area where the source has no backing.
If the registered input was made by compositing a transparent original on white,
`input/exterior-rgba.png` can supply original edge coverage. It must reproduce
the registered white image exactly. These two optional inputs are recorded by
hash in the ownership report. Rerun `split-rig-layers` before rebuilding the PSD
after changing either file.
