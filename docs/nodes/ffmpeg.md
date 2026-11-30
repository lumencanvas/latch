# FFmpeg Category

> FFmpeg nodes in LATCH.

**Category Color:** `#0891B2`
**Icon:** `({ size, strokeWidth = 2, absoluteStrokeWidth, color, class: classes, ...props }, { attrs, slots }) => {
  return vue.h(
    "svg",
    {
      ...defaultAttributes,
      width: size || defaultAttributes.width,
      height: size || defaultAttributes.height,
      stroke: color || defaultAttributes.stroke,
      "stroke-width": absoluteStrokeWidth ? Number(strokeWidth) * 24 / Number(size) : strokeWidth,
      ...attrs,
      class: ["lucide", `lucide-${toKebabCase(iconName)}`],
      ...props
    },
    [...iconNode.map((child) => vue.h(...child)), ...slots.default ? [slots.default()] : []]
  );
}`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## FFmpeg Convert

Converts video and audio: WebM to MP4, any video to GIF, or the sound out as MP3 or WAV.

### Info

Converts a video or sound file with FFmpeg, right in the browser or desktop app: Record Video's WebM into an MP4 that plays everywhere, any clip into an animated GIF (with a proper palette), or just the sound as MP3 or WAV. The first FFmpeg node to run downloads FFmpeg (about 31 MB, once; it is kept for next time). Long or large videos take a while: Progress shows how far it is.

**Tips:**
- Record Video's Last take into Source and File into Save File gives you an MP4 of your piece.
- Width 480 and Frame rate 12 make a GIF small enough to share.
- MP3 pulls the soundtrack out of a video.

**Works well with:** [Record Video](./outputs.md#record-video), [Open File](./inputs.md#open-file), [Save File](./outputs.md#save-file), [Video Player](./visual.md#video-player), [FFmpeg Trim](#ffmpeg-trim)

| Property | Value |
|----------|-------|
| **ID** | `ffmpeg-convert` |
| **Icon** | `file-video` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ffmpeg, convert, transcode, mp4, webm, gif, mp3, wav, h264, export, video, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `any` | Source: A file (Open File, Record Video's Last take) or a URL |
| `run` | `trigger` | Run: Run now (with Auto on it also runs when Source changes) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `file` | `data` | File: The result (a Blob): into Save File, or another FFmpeg node |
| `url` | `string` | URL: The result for Video Player, Audio Player or image nodes |
| `progress` | `number` | Progress: 0–1 |
| `busy` | `boolean` | Working |
| `done` | `trigger` | Done |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `mp4` | `mp4`, `webm`, `gif`, `mp3`, `wav` | Convert to |
| `width` | `number` | `0` | 0 – 3840, step 2 | Width (px): 0 keeps the size (GIF: 480) |
| `fps` | `number` | `0` | 0 – 60, step 1 | Frame rate: 0 keeps it (GIF: 12) |
| `auto` | `toggle` | `true` |  | Run when Source changes |

---

## FFmpeg Probe

Tells you what a video or sound file is: length, size, frame rate and codecs.

### Info

Reads a video or sound file's description with FFmpeg: how long it is, its size and frame rate, and which codecs it uses. Handy before trimming (Duration sets the end) or to check what a recording produced.

**Tips:**
- Duration into FFmpeg Trim's End (minus a few seconds) cuts the tail off.
- Check Video codec before converting: an MP4 that is already H.264 may not need it.

**Works well with:** [FFmpeg Trim](#ffmpeg-trim), [FFmpeg Convert](#ffmpeg-convert), [Open File](./inputs.md#open-file), [Record Video](./outputs.md#record-video)

| Property | Value |
|----------|-------|
| **ID** | `ffmpeg-probe` |
| **Icon** | `file-search` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ffmpeg, probe, ffprobe, duration, codec, metadata, info, video, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `any` | Source: A file (Open File, Record Video's Last take) or a URL |
| `run` | `trigger` | Run: Run now (with Auto on it also runs when Source changes) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `duration` | `number` | Duration (s) |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `fps` | `number` | Frame rate |
| `video` | `string` | Video codec |
| `audio` | `string` | Audio codec |
| `done` | `trigger` | Done |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `auto` | `toggle` | `true` |  | Run when Source changes |

---

## FFmpeg Trim

Cuts a video or sound file down to a start and end time.

### Info

Cuts a clip down to the part between Start and End. By default it copies the video and sound without re-encoding, which is instant but starts at the nearest keyframe; turn on Exact cut for a frame-exact start (re-encoded, slower). The result keeps the source's format.

**Tips:**
- Trim a long recording, then Convert it to a GIF.
- Exact cut matters for short clips: keyframes can be a few seconds apart.

**Works well with:** [FFmpeg Convert](#ffmpeg-convert), [Record Video](./outputs.md#record-video), [Open File](./inputs.md#open-file), [Save File](./outputs.md#save-file)

| Property | Value |
|----------|-------|
| **ID** | `ffmpeg-trim` |
| **Icon** | `scissors` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ffmpeg, trim, cut, clip, video, audio, edit |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `any` | Source: A file (Open File, Record Video's Last take) or a URL |
| `run` | `trigger` | Run: Run now (with Auto on it also runs when Source changes) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `file` | `data` | File: The result (a Blob): into Save File, or another FFmpeg node |
| `url` | `string` | URL: The result for Video Player, Audio Player or image nodes |
| `progress` | `number` | Progress: 0–1 |
| `busy` | `boolean` | Working |
| `done` | `trigger` | Done |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `start` | `number` | `0` | 0 – …, step 0.1 | Start (s) |
| `end` | `number` | `0` | 0 – …, step 0.1 | End (s): 0 = to the end |
| `exact` | `toggle` | `false` |  | Exact cut: Re-encode for a frame-exact start (slower); off cuts instantly at the nearest keyframe |
| `auto` | `toggle` | `true` |  | Run when Source changes |

---
<!-- END GENERATED NODES -->
