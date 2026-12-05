# Still2Rig PSD built-in preview

This local WebUI is the standard preview surface for PSD files produced by
Still2Rig PSD. It is a first-class project feature rather than a bundled
character demo.

On startup, the local server lists finalized files under the ignored
`.still2rig-psd/jobs/*/output/*.psd` directories and automatically opens the
newest result. The selector can switch between earlier results or refresh the
list while the server remains open.

## Run from the repository root

```bash
npm run preview
```

Open the printed local URL. A production build and automated browser QA are
also available:

```bash
npm run preview:build
npm run preview:qa
```

Node.js 20.19 or newer is required by the WebUI toolchain.

The preview is designed for desktop browsers and listens on `127.0.0.1` by
default. Its narrow layout remains readable and keeps PSD selection before the
canvas, but phone access, touch-based layer sorting, and large-PSD memory use
are not supported. Do not expose the generated-PSD API to a LAN without
reviewing the privacy implications.

## PSD sources

- Generated PSDs: served only from `.still2rig-psd/jobs/*/output/`
- Local file picker: read in the browser with `File.arrayBuffer()`
- Drag-and-drop: read in the browser without uploading the file

The local server returns a generated-file list without absolute paths and maps
opaque IDs back to known PSD files. It does not provide arbitrary filesystem
browsing. Symlinks in output directories are not served.

## Controls

- Generated-PSD selector and list refresh
- Open the selected generated PSD's folder in Finder, File Explorer, or the Linux file manager
- Eye and mouth open/close sliders
- Automatic blinking toggle, independent of the selected motion mode
- Static, hair-motion, and full-body-plus-hair motion modes
- One-click automatic motion check near the top of the controls
- Calm, standard, and active motion presets
- Independent idle body sway, head turns and breathing, plus overall intensity, wind, hair amplitude, softness and
  drag-inertia multipliers
- Expandable advanced parameters for 34 internal baseline values, grouped into
  pose/body, eyes/brows, mouth, and hair/physics controls; each value has a
  slider, exact numeric input, displayed default, and one-click reset
- Canvas drag, wheel zoom, zoom slider, and view reset
- PSD drag-and-drop and file-picker input
- Separate **Check motion**, **Fix overlaps**, and **Camera motion** tabs
- Plain-language front/back fixes for arms, clothing, face, and front hair
- Shoulder-pivoted arm motion and a drawn hands-in-front pose for PSDs with separated arm layers
- Alpha-aware canvas click selection with overlap candidates and visible selection feedback
- One-step front/back movement, desktop drag sorting with a visible insertion target,
  undo, reset, and original/edited comparison
- Preview-local progress feedback for slower PSD rebuild, comparison, and export work
- Safe export to a new `*-重なり修正版.psd` file; the source PSD is never overwritten
- Export round-trip validation before the browser download starts

Motion settings remain active when another PSD is loaded in the same page.
Reloading the page restores the standard preset.

Optional `eye_smile` and `blush` layers add **笑い目** and **頬の赤らみ** under
**細かい設定 → 目・眉**. Both strengths range from 0 to 1 and default to 0.
The slider and numeric input are disabled with an explanation when the PSD has
no corresponding artwork. Smiling eyes replace ordinary open/closed eyes in
proportion to their strength, including during blinking, and follow eye and
head adjustments. Blush follows the head without feature deformation and only
changes opacity. The stream page receives both settings. Selecting either
part in **重なりを直す** reveals it without changing the motion settings.

## Choose how a PSD moves

In **動きを確認**, a new PSD opens with **Still2Rig PSD Runtime** selected under
**動きの方式**. The whole-body idle motion (**全身を動かす** in **待機モーション**) starts as soon as the PSD opens; select **止める** to stop it. Adjust body sway, head turns and breathing independently.
Idle motion holds a pose, then moves quickly to the next one, such as a look
aside, a head tilt or a small lift of the hands. Each move eases in and out, the
eyes lead, and the head, torso and arms follow a moment later.
Choose **従来版（アニメ2.5Dリグ）** to compare the original motion.
The shoulders, upper garment, loose fabric and hair tips respond to breathing
and changes in direction. Adjust the hair and fabric response time, how much
fabric stays attached at the shoulder or waist, and each region's strength under detailed
settings. Idle gaze is optional. Face turns use the original rig.
Loose sleeves and jacket edges follow the torso, and a skirt trails the waist.
For a cropped portrait, motion tapers near the edge of the picture.
Use **このPSDの動きの設定を保存** to remember the selected mode and detail
settings for the same PSD in this browser. The stream view follows the preview's
selection.

Under **細かい設定 → 重心**, shift the character's weight to either side.
Arms drawn on the body layers follow the body in their drawn pose. A cropped bust uses a smaller weight shift.

A PSD with separated `arm_right` and `arm_left` layers turns each arm about its
shoulder. Arms drawn held far out rest part of the way in toward the thighs, and
arms drawn hanging rest as drawn. The arms lift or come in during idle gestures,
trail the body, and overshoot slightly before settling. **細かい設定 → 腕の上げ下げ**
moves them from that resting pose. When the PSD also has the hidden
`arm_right_front` and `arm_left_front` layers, **手を体の前で重ねる** switches to
that drawing while the arms move. The two drawings are never shown together.
See the repository README for how to separate the arms.
When the renderer detects two foot contacts, both feet stay planted as the body leans.
The knee on the loaded side stays closer to its ankle, while the other knee moves inward.
The PSD exporter accepts optional `legwear.png` and `footwear.png` artwork for separate leg and shoe layers.
The automatic weight shift follows the idle rhythm or the camera's estimate of
body lean. Set its strength to zero for a purely manual pose.

The renderer recognizes separate `sleeve`, `skirt`, `earwear`, `hair ribbon`,
`neckwear`, `neck ribbon`, and `necktie` layers when supplied in a PSD.
If a `headwear` layer contains hanging ornaments, the accessory strength also
controls their swing. The attachment setting at 0 uses the detected shape.
At 0.5, the top half of each ornament follows the head and the lower half can
swing. Both settings are available under **細かい設定**.
Accessories painted onto another layer follow that layer. To check the enabled
mode on a finalized PSD, run `npm run still2rig-psd -- motion-qa JOB --detail-motion`.
Its report is saved under `reports/motion-qa-detail/`.

The optional conversation control follows a glance with a head tilt and shoulder
turn. A phrase onset adds a small nod when no tracked pitch is present. The
left, center and right gaze buttons also work without a camera. Tracked lip
width selects the existing rounded or smiling mouth artwork when available.
Selecting an expression takes precedence. Silence from an active microphone
allows the mouth to close during a smile. To check this mode with a local PSD,
run `npm run still2rig-psd -- motion-qa JOB --conversation-motion`.

## Embed a character on a website

Run `npm run preview:build` from the repository root. Copy `embed.html`,
`rigger.js`, and the `assets/` and `licenses/` directories from `webui/dist/` to one
directory on your static site, for example `/characters/`. Place the layered
PSD you want visitors to download in `/characters/models/avatar.psd`. The
browser loads the PSD directly from your site.

```html
<iframe
  src="/characters/embed.html?psd=models/avatar.psd"
  title="Animated character"
  width="360" height="480"
  style="border: 0">
</iframe>
```

The PSD URL is relative to `embed.html`, including when the host page is on
another origin. Serve the player and PSD from the same origin. The player
starts in extended mode with breathing, idle motion, automatic blinking, and
hair, clothing and arm motion where the PSD has the corresponding layers. In extended
mode, move the pointer over the character or touch a spot in the image to turn
the eyes and face toward it. Leaving the image or lifting your finger lets the
character return to its idle pose. Append `&look=off` to disable this interaction.
The background is transparent and the whole PSD fits inside the frame. For a tighter
crop, append `&fit=cover` to the URL. To use the original motion, append
`&runtime=original`. In HTML attributes, write the separator as `&amp;`.

The extended player accepts `weightShift` (−1 to 1, positive towards the
right of the screen) and `weightShiftFollow` (0 to 1). For example,
`&weightShift=0.7&weightShiftFollow=0` holds a pose towards the right.

## Expected PSD structure

The renderer follows Anime2.5DRig layer naming, including `face`, `back hair`,
`front hair`, `eyewhite`, `irides`, `eye_close`, `mouth_open`, and
`mouth_close`. A missing `face` layer is a blocking error. Missing optional
parts reduce available animation states. Optional `arm_right` and `arm_left`
layers enable arm motion, and hidden `arm_right_front` and `arm_left_front`
layers add the hands-in-front pose.

This preview does not replace Still2Rig PSD structural QA. Publication-quality
motion claims still require the capture contract in
`../configs/motion-qa-contract.json`. `scripts/run-motion-qa.mjs` is the
capture adapter for that contract; run it through
`npm run still2rig-psd -- motion-qa JOB` from the repository root.

## Privacy and licensing

No character artwork or sample PSD is included. Browser QA generates synthetic
geometry at runtime and stores all fixtures and captures under the ignored
`.still2rig-psd/webui-qa/` directory.

The automatic rigger and WebGL motion implementation are based on
[Anime2.5DRig](https://github.com/852wa/Anime2.5DRig), Copyright (c) 2026
hakoniwa, MIT License. See `third-party/Anime2.5DRig-LICENSE.txt` and the root
`NOTICE.md`.

---

## 日本語

このWebUIは、Still2Rig PSDで生成したPSDをすぐに確認するための正式なローカル
プレビュー機能です。キャラクターを同梱するデモではありません。

リポジトリ直下で次を実行します。

```bash
npm run preview
```

起動するとGit管理外の`.still2rig-psd/jobs/*/output/*.psd`を検索し、最新のPSDを
自動表示します。セレクトボックスで過去の生成結果へ切り替えられ、サーバーを
起動したまま一覧を更新できます。手元PSDの選択とドラッグ＆ドロップにも対応します。
生成済みPSDを選ぶと、「保存先を開く」からFinder、エクスプローラー、またはLinuxの
ファイルマネージャーで保存フォルダを開けます。手元から読み込んだPSDは、ブラウザが
元の保存場所を開示しないため対象外です。
初期表示はアバターの周囲に余白を取った90%倍率です。PSDを開くとすぐに全身の待機モーションが始まり、「止める」で止められます。待機中は、少し止まってから横を向く、首をかしげる、手を少し持ち上げるといった仕草へ素早く移ります。自動まばたきは、待機モーションの再生・停止とは独立してON/OFFできます。

腕を左右別のレイヤー(`arm_right`、`arm_left`)に分けたPSDでは、腕が肩を中心に動きます。手を大きく広げて描いた絵は少し体に寄せた位置を標準にし、体の動きに少し遅れてついてきます。「細かい設定」の「腕の上げ下げ」で位置を変えられます。手を体の前で重ねた絵も入っている場合は、「手を体の前で重ねる」で切り替えられます。2つの腕の絵が同時に表示されることはありません。

「待機モーション」の「髪を揺らす」を押すと、再生しながら「髪の揺れ幅」を0〜200%で調整できます。バーの中央が標準の100%です。「髪の周期と余韻」を開くと、一往復にかかる秒数と、頭を止めた後に揺れが残る長さを個別に調整できます。この2項目は「このPSDの動きの設定を保存」で保存できます。体の揺れ、顔の向きの変化、呼吸も「待機モーション」で調整できます。「動きの強さを細かく調整」では髪に当たる風や柔らかさを変更できます。さらに「細かい設定」を
開くと、顔や体の向き、目・眉、口、髪の揺れなどを、スライダーと数値入力で
調整できます。「目・眉」の「笑い目」「頬の赤らみ」は0〜1で調整でき、最初の値は0です。
対応する絵がPSDになければ操作できず、理由を表示します。これらの値は配信画面にも反映されます。
「重なりを直す」で部分を選ぶと、その表情の絵を表示します。
各項目には最初の値を表示し、「最初の値に戻す」でまとめて元に戻せます。

「重なりを直す」では、人物上の直したい部分をクリックして選べます。
複数の部分が重なる場所では候補を表示します。PSDの専門用語を使わず「腕・手を服の手前／奥へ」
「前髪を顔の手前／奥へ」のように前後関係を変更できます。変更前との比較、1つ戻す、
今回の変更の取り消し、PCのマウスによる細かいドラッグ並べ替えにも対応します。保存時は元のPSDを上書きせず、
`-重なり修正版.psd`という別ファイルを作成し、再読込で並びを確認してからダウンロードします。
PSDの組み直し、変更前との切り替え、保存準備に時間がかかる場合は、プレビュー上に現在の
処理内容を表示します。短時間で終わる操作では表示を遅らせ、画面がちらつかないようにしています。

このプレビューはデスクトップブラウザ向けで、既定では`127.0.0.1`だけで待ち受けます。
狭い画面でも読み込み導線は表示されますが、スマートフォンからの接続、タッチ操作での
レイヤー並べ替え、大容量PSDのメモリ使用量は対応対象外です。

PSD、合成QA素材、スクリーンショットはすべてGit管理外に保存されます。

## Camera motion

Load a PSD, then open the **カメラで動かす** tab. On first use, press the preparation
button to download the approximately 4 MB face model, or prepare it from the
repository root with `npm run still2rig-psd -- face-model`. Nothing downloads
automatically. The CLI and preview share the same hash-verified local model.

Load a PSD, start the camera, face forward, and register your neutral face.
Mirror motion is enabled by default. Adjust motion size and smoothing as needed;
the optional camera image starts hidden. Controls for face and body direction, gaze, eye and mouth opening, mouth shape,
and brow height, along with the automatic demo, are disabled while the camera
controls the character. Hair, body shape, and eye/mouth position and size remain
adjustable in the **動きを確認** tab without stopping the camera. A small dot
on the camera tab indicates that it is running. Stop the camera to restore the
existing settings. Switching to **重なりを直す** stops it. Camera frames remain in the browser and no microphone is requested.

Face tracking runs in a worker at up to 30 frames per second, preferring GPU
with CPU fallback. When a face is lost for about half a second, the character
returns gradually to its normal motion. Angles are conservatively limited for
flat PSD layers; results still depend on the source artwork. This does not
create missing expression artwork or certify motion quality.

Use the local Vite development or preview server for camera tracking. The
model and pinned installed JavaScript/WASM are served locally in both modes.
A standalone static copy of `dist/` does not provide these local API endpoints.

`npm run preview:qa` checks synthetic camera start/stop, permission and device
errors, cancellation during startup, direct tracking-input pixel changes,
375 px layout, and network isolation. Camera inference is explicitly marked
skipped if the verified model is missing; QA never downloads it. To run the
same suite against a production build, first run `npm run preview:build`, then
`WEBUI_QA_SERVER=preview npm run preview:qa` (set `WEBUI_QA_PORT` if needed).

## Move the mouth with your voice

In **カメラで動かす**, use **声で口を動かす** and press **マイクを開始**.
Allow microphone access when the browser asks. Select **使うマイク** when multiple
microphones are available, and adjust **声への反応の大きさ** while watching
**いまの口の開き**. Quiet sounds below the noise floor keep the mouth closed.

The microphone works without the camera and leaves idle movement and blinking
running. With the camera, the larger mouth opening wins; camera head movement,
expression and tracking fade remain unchanged. The stream view receives the same
mouth opening. Only its numeric value is sent through the local server. Audio
stays inside the browser and is never recorded, saved, played back or transmitted.

**マイクを停止** restores the existing mouth settings. Switching PSDs, entering
**重なりを直す**, or leaving the page also stops capture and releases the microphone.
Sampling uses a worker clock so it continues without page animation frames;
browser or operating-system background restrictions can still affect capture.

## Show the character in OBS

In **カメラで動かす**, choose a background under **配信ソフトに映す**, then
copy the stream URL. In OBS, add a **Browser** source, paste the URL, and set
both width and height to **1080**. Use **配信画面を開く** to check it in a
separate browser window. Only generated PSDs selected from the saved-file list
are available; files opened directly in the browser cannot be used for streaming.

The stream page shows only the character, with transparency by default. Green,
blue, and a custom color are also available. The URL uses a stable opaque PSD
identifier; restarting the server preserves it while that generated file stays
in the same output location. Removing or renaming the PSD invalidates its URL.
The optional `fit=cover` crops to fill the frame; `contain` is the default.

Changes made with **重なりを直す** also appear in the stream view, including
while the preview temporarily shows the original for comparison. The server
keeps the edited order until it stops. After a server restart, reopen the PSD
and reapply the changes, or use a saved corrected PSD.

Camera motion and motion settings are sent to the stream page through the local
server. Camera images are never sent. If updates stop for one second, the
character fades back to its normal idle movement and blinking. Multiple source
pages use a short exclusive lease to avoid alternating poses; close the previous
source page before controlling the same PSD from another page. The connection
count counts open stream pages, including browser previews and OBS sources.

Both `npm run preview` (the development server) and the built preview server
support streaming without development hot reload. Port changes also change the
URL. For a fixed development URL use
`npm run dev --workspace @still2rig-psd/webui -- --port 5173 --strictPort`.
For a built preview run `npm run preview:build` followed by
`npm run preview --workspace @still2rig-psd/webui -- --port 4173 --strictPort`.
Keep the server running while OBS uses its URL.

A worker clock keeps capture and sending independent of page animation frames.
Track processing is used when the browser provides it, with a local video-frame
fallback. Some browsers or operating systems can still slow down minimized
pages; the camera tab displays a notice when background capture falls below
approximately 15 frames per second. Bringing the page forward can restore it.

## Switching expressions from other apps

Switch expressions from Stream Deck or macOS Shortcuts while using OBS or
another app. Select a saved PSD from the list, then open **他のアプリから切り替える**
(switch from other apps) under **表情** (expressions). Copy the destination URL
and access key. Keep the control page and server open. Expression changes sent
to the stream view finish even when the control page is hidden.

### Request format

Send `POST http://127.0.0.1:<port>/__live/expression` using the URL copied from
the control page. Set the headers `Content-Type: application/json` and
`X-Studio-Token: <token>`, with a JSON body such as `{"expression":"joy"}`.
You can also pass the access key as `Authorization: Bearer <token>`.

| Expression | Name | Alias |
|---|---|---|
| Neutral | `neutral` | — |
| Smile | `joy` | `smile` |
| Shy | `shy` | — |
| Angry | `angry` | — |
| Sad | `sad` | — |
| Surprised | `surprised` | `surprise` |
| Flustered | `flustered` | — |
| Unamused | `unamused` | `halfLidded` |
| Wink | `wink` | — |

Sending the current expression again leaves it unchanged. Use `neutral` to
restore the normal face. Numeric values are not accepted. If several control
pages are open, the page currently sending motion to the stream view takes
priority; otherwise, the request reaches only the most recently connected page.
Add the optional `"psd":"<generated-psd id>"` field to target a control page
with that saved PSD open. Its ID is the `psd=` value in the stream URL.

Successful delivery returns `200 {"ok":true,"expression":"joy"}`. Aliases are
returned as their canonical names. A missing or incorrect access key returns
401; an unknown name or invalid body returns 400; a body larger than 4096 bytes
returns 413; and no matching control page returns 409. The control page ignores
expressions with missing artwork. Delivery still returns 200 in that case.

### macOS Shortcuts.app

1. In Shortcuts, open Settings → Advanced and enable **Allow Running Scripts**.
2. Add **Run Shell Script** to a new shortcut and paste the curl example below.
   Replace its URL and access key with the values copied from the control page.
3. Assign a keyboard shortcut in the shortcut's details.
4. Duplicate it for each expression, changing the expression name and key combination.

If the frontmost app prevents the keyboard shortcut from working, send the same
request through Raycast, Hammerspoon, or Stream Deck.

### Stream Deck

Use an action from a plugin that sends web requests in the background. Set its
method to `POST`, its destination to the copied URL, and its headers and JSON
body as shown above. Check that the plugin supports your operating system.
The standard **Website** action opens a browser and is unsuitable for this use.

### curl example

```bash
curl --fail-with-body -X POST 'http://127.0.0.1:<port>/__live/expression' \
  -H 'Content-Type: application/json' \
  -H 'X-Studio-Token: <token>' \
  --data '{"expression":"joy"}'
```

Replace `<port>` and `<token>` with the port from the copied URL and the access
key. Change the expression to `wink` for a wink or `neutral` to restore the
normal face.

### Access key storage and rotation

The access key is saved in `.still2rig-psd/expression-token` and persists across
server restarts. The file is initially created with permissions 0600. Use
**合言葉を作り直す** (create a new access key) to rotate it. The old key immediately
stops working; update the values in Stream Deck and Shortcuts too. Do not leave
the key displayed on screen or include it in public files.

This feature accepts requests from apps on the same computer. Requests from
other computers or unrelated browser sites are rejected. Both the development
server and the built preview server support it. Use the port of the server you
started in the URL.
