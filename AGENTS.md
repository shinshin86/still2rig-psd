# Still2Rig PSD agent guide

Treat this folder as a future public repository.

## Operating rules

- For a new PSD, follow the conversion skill in
  `.agents/skills/still2rig-psd/SKILL.md`. If the user hasn't chosen a method,
  explain See-through and Codex image generation and ask which to use before
  starting either workflow.
- Use `npm run still2rig-psd -- ...` for job creation, Colab cells, import, PSD
  assembly, and QA. Do not replace manifest-backed steps with scratch scripts.
- Keep source images, Colab bundles, PSDs, contact sheets, tokens, logs, and
  generated cells under the ignored `.still2rig-psd/` directory.
- Never add API keys, cookies, Google account details, personal images, chat
  transcripts, local absolute paths, or model weights to tracked files.
- Before sending character images or face crops to an image generation service,
  get the user's approval. An expression request copied from the preview's Codex option
  states that the user already agreed to Codex image generation; treat that as
  approval for Codex imagegen only. Otherwise, explain which images and service
  will be used and wait. Preparing local `expression-requests` files alone does
  not send images.
- Do not run `git init`, commit, push, publish a package, or create a release
  unless the user explicitly asks for that separate action.
- Do not change `~/.codex/config.toml`. This project uses its own trusted
  `.codex/config.toml`.

## Google Colab

- Use the repository skill at `.agents/skills/still2rig-psd/SKILL.md`.
- Use Colab MCP Go only. Never use Chrome control, browser automation, or
  Computer Use for this workflow.
- The user chooses the Chrome profile, signs in, approves the MCP connection,
  and selects the L4 runtime.
- Never disconnect or delete the user's runtime unless the user explicitly
  requests that action in the current turn.

## Quality claims

- See-through separates visible and inferred layers; it does not create a
  trustworthy blink or opposite mouth state from a neutral image.
- Missing or placeholder expression layers must keep `productionReady=false`.
- Body layers must remain behind neck and face in back-to-front PSD order.
- 振り向きの途中でも、目の形と鼻・口・顎の位置関係がその子らしく見えること。
  左右に振り向く動画で、正面から横を向くまで顔の各部が輪郭と一緒に自然に動くかを確認する。
- Do not claim paper-slip, seam, or hair-motion quality without a passing
  `npm run still2rig-psd -- motion-qa JOB` report for the current PSD. The
  report covers the built-in preview renderer only.
- Expression art from `derive-expressions` is a stopgap preview. Use it only
  when neither drawn nor image-generated expression files are available, pass
  it only with `--preview-expressions`, and never describe it as drawn blink or
  lip-sync art.

## Expression transitions

- Every expression strength from 0 to 1 must look like a natural face, not
  only the end points. Inspect a strip of intermediate strengths (for example
  every 0.05) before reporting a transition as done.
- Never show two eye or mouth drawings at once. Avoid half-transparent
  crossfades between drawings whose shapes or positions differ.
- Follow how a real face moves. For example, smiling eyes narrow as the lower
  lid rises; they do not close from the top like a blink first.
- A transition must not pass through an unrelated expression such as a closed
  blink, and switching between drawings must not be noticeable.
- Build every expression's final shape from drawn expression artwork (supplied
  or image-generated). Never fake an expression such as angry, sad or
  half-closed eyes by bending the neutral eyes, brows or mouth; that lowers the
  avatar's quality. Mesh deformation is only for the brief switch between
  drawings. When a PSD lacks the artwork, disable that expression and say why.

## Working pace

- When a user asks for expression artwork, finish every requested expression in
  one run without stopping for per-item approval. Generate one candidate per
  drawing and accept it when the import checks pass and it visibly matches the
  expression and the original style. Regenerate a failing drawing at most twice,
  skip it with a reason if it still fails, and end with one overview of all
  results. The user asks for redos afterwards.
- When changing the tool itself, show visual candidates for a new art
  direction before building on it. If a gate rejects artwork that looks right,
  stop and ask instead of redesigning the gate.
- If the same problem fails twice, stop and report the cause and options
  instead of starting a third round of tuning.
- Keep verification proportional: close-ups of the final result and a short
  strip of intermediate states, with tests and `motion-qa` run once at the end.

## Local PSD preview

- Use `npm run preview` to inspect finalized PSDs. The built-in WebUI lists
  files under the ignored `.still2rig-psd/jobs/*/output/` directories.
- Do not copy private PSDs or generated screenshots into `webui/`.

## User-facing language

- Write UI labels, status messages, and help text for people using the tool for
  the first time. Prefer plain, natural Japanese whose meaning is clear without
  prior technical knowledge.
- Avoid exposing implementation terms such as `job`, `WebGL`, `parameter`,
  `runtime`, `manifest`, or internal QA names in the UI. If a technical term is
  unavoidable, explain it in plain language at the point where it appears.
- Name controls by what the user can do or what will change, rather than by the
  underlying implementation. For example, prefer 「細かい設定」 over
  「上級パラメーター」 and 「最初の値に戻す」 over 「既定値へ戻す」.
- When changing visible wording, review nearby labels for the same problem and
  verify the rendered screen before reporting completion.
