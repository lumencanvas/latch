# FFmpeg Category

> Convert, trim and inspect video, audio and GIFs with FFmpeg running in the browser (ffmpeg.wasm), on your device.

**Category Color:** `#0891B2`

The FFmpeg core (about 31 MB, GPL) downloads once on first use and is cached. Jobs run one at a time in a worker; Stop and delete cancel them.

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
| `fps` | `number` | `0` | 0 – 60, step 1 | Frame Rate: 0 keeps it (GIF: 12) |
| `auto` | `toggle` | `true` |  | Run When Source Changes |

---

## FFmpeg Extract Frames

Pulls still frames out of a video: a list of images, and a zip of them.

### Info

Takes still images out of a video with FFmpeg: Frames per Second of them, from Start, up to Most Frames. Frames is a list of image URLs in order (Array Get picks one for Image Loader); File is a zip of them all, for Save File. One frame per second of a minute-long clip is 60 images; a thumbnail is Most Frames 1.

**Tips:**
- Most Frames 1 and Start where you like makes a thumbnail.
- An LFO or Counter into Array Get's index flips through the frames: a stop-motion loop.
- Frames to Video puts a list of frames back together.

**Works well with:** [Array Get](./data.md#array-get), [Image Loader](./visual.md#image-loader), [Save File](./outputs.md#save-file), [FFmpeg Frames to Video](#ffmpeg-frames-to-video), [Record Video](./outputs.md#record-video)

| Property | Value |
|----------|-------|
| **ID** | `ffmpeg-extract-frames` |
| **Icon** | `images` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ffmpeg, frames, extract, stills, thumbnail, images, png, jpeg, video, contact sheet |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `any` | Source: A file (Open File, Record Video's Last take) or a URL |
| `run` | `trigger` | Run: Run now (with Auto on it also runs when Source changes) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `frames` | `array` | Frames: One image URL per frame, in order: Array Get → Image Loader shows one |
| `count` | `number` | Count |
| `file` | `data` | File: A zip of the frames, for Save File |
| `url` | `string` | URL: The zip of the frames |
| `progress` | `number` | Progress: 0–1 |
| `busy` | `boolean` | Working |
| `done` | `trigger` | Done |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `fps` | `number` | `1` | 0.01 – 60, step 0.1 | Frames per Second: How many frames to take for each second of video |
| `start` | `number` | `0` | 0 – …, step 0.1 | Start (s) |
| `max` | `number` | `100` | 1 – 1000, step 1 | Most Frames: Stops after this many (up to 1000) |
| `width` | `number` | `0` | 0 – 3840, step 2 | Width (px): 0 keeps the size |
| `format` | `select` | `png` | `png`, `jpg` | Format: PNG is lossless; JPEG is far smaller |
| `auto` | `toggle` | `true` |  | Run When Source Changes |

---

## FFmpeg Frames to Video

Turns a sequence of images into an MP4: Record Video's PNG sequence, or a list of frames.

### Info

Puts a sequence of still images together into an MP4 (H.264) with FFmpeg. Frames takes a zip of PNG or JPEG images, such as the one Record Video makes in PNG sequence mode, in file-name order; or a list of images (URLs or files) in list order. Frame Rate sets how fast they play: 30 for smooth motion, 12 or less for stop motion. All frames should be the same size and format.

**Tips:**
- Record Video set to PNG sequence records every frame losslessly, even when the computer can't keep up in real time; this makes it a video afterwards.
- Extract Frames, then Frames to Video at a lower Frame Rate, makes a slowed-down, choppy version of a clip.
- Convert turns the MP4 into a GIF.

**Works well with:** [Record Video](./outputs.md#record-video), [FFmpeg Extract Frames](#ffmpeg-extract-frames), [FFmpeg Convert](#ffmpeg-convert), [Save File](./outputs.md#save-file), [Video Player](./visual.md#video-player)

| Property | Value |
|----------|-------|
| **ID** | `ffmpeg-frames-to-video` |
| **Icon** | `clapperboard` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | ffmpeg, frames, image sequence, png sequence, stop motion, timelapse, mp4, video, encode |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `any` | Frames: A zip of PNG or JPEG images (Record Video's PNG sequence, Extract Frames' File), or a list of images |
| `run` | `trigger` | Run: Run now (with Auto on it also runs when Frames changes) |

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
| `fps` | `number` | `30` | 1 – 120, step 1 | Frame Rate: Frames shown per second |
| `auto` | `toggle` | `true` |  | Run When Source Changes |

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
| `fps` | `number` | Frame Rate |
| `video` | `string` | Video Codec |
| `audio` | `string` | Audio Codec |
| `done` | `trigger` | Done |
| `status` | `string` | Status |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `auto` | `toggle` | `true` |  | Run When Source Changes |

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
| `exact` | `toggle` | `false` |  | Exact Cut: Re-encode for a frame-exact start (slower); off cuts instantly at the nearest keyframe |
| `auto` | `toggle` | `true` |  | Run When Source Changes |

---
<!-- END GENERATED NODES -->
