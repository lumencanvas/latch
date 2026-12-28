# AI Category

> Local machine learning inference nodes in LATCH. Everything runs on your device.

**Category Color:** Purple (`#A855F7`)
**Icon:** `brain`

AI nodes run models locally in the browser on four runtimes:

- [Transformers.js](https://huggingface.co/docs/transformers.js) in two workers (one for long generative jobs): text, captioning and VLA (SmolVLM, LFM2-VL), depth, detection, Segment Anything (SlimSAM), speech recognition, embeddings.
- [WebLLM](https://webllm.mlc.ai) (WebGPU only): the LLM node.
- [MediaPipe](https://ai.google.dev/edge/mediapipe): hands, face, pose, gesture, objects, segmentation, audio classification.
- Raw ONNX Runtime: the YOLO node.

Catalog models are listed in AI Models, where you can pick which one "Default" means for each task. When a flow needs a model that isn't loaded, LATCH asks before downloading it. Models are cached by the browser after the first download.

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Agent

A small AI agent that works on this flow toward a goal you write: it looks at the nodes, and if you let it, adds, wires and sets them, asking you before each change

### Info

Give it a goal in plain words and press Run: it looks at the flow it is in and works toward the goal with LATCH's own agent tools. With Allowed To set to Only look, it reads the flow and answers (what does this flow do, why is nothing coming out). With Change the flow, it can add, wire, set and remove nodes, and asks you before each change; every change is its own undo step and glows on the canvas. It never plays or stops the flow, imports files, switches flows or reads your screen or saved connections. Runs on Chrome's built-in model or your own endpoint; small models manage small, concrete goals.

**Tips:**
- Be concrete: "add an LFO and wire it into the Gain of the Oscillator" works better than "make it nicer".
- Wire a Textbox into Goal to give it new goals while the flow plays: it shows you each goal that comes in on a wire and asks before working on it. A wired Run starts at most 10 s after the last run ended; the Run button always works.
- A flow opened from a file keeps its Agent switched off until you enable it, like a code node.

**Works well with:** [Textbox](./inputs.md#textbox), [Trigger](./inputs.md#trigger), [Monitor](./debug.md#monitor), [LLM (Streaming)](#llm-streaming)

| Property | Value |
|----------|-------|
| **ID** | `agent` |
| **Icon** | `bot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | agent, ai, llm, assistant, automate, build, tools, self-modifying |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `goal` | `string` | Goal: What to do, instead of the Goal written on the node. You are asked to allow each one before it runs. |
| `run` | `trigger` | Run: Starts working on the goal (ignored while it is already working). |
| `stop` | `trigger` | Stop: Stops it; a question waiting for you is withdrawn. |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `say` | `string` | Says: What it said about its work. |
| `done` | `trigger` | Done: Pulses when a run ends, however it ended. |
| `busy` | `boolean` | Working |
| `steps` | `data` | Steps: Each tool it used this run: tool, args, ok, and what it got back. |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `goal` | `text` | *(long text)* |  | Goal |
| `may` | `select` | `read` | `read`, `ask` | Allowed To: Only look: it reads the flow and answers. Change the flow: it can add, wire, set and remove nodes, and asks you before each change (or once for the rest of the run). |
| `engine` | `select` | `chrome` | `chrome`, `endpoint` | Engine: Chrome's built-in model needs no download from LATCH. Your endpoint is a server you choose (Ollama, llama-server, LM Studio or a hosted API); bigger models plan much better. |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `calls` | `number` | `6` | 1 – 20, step 1 | Most Model Calls: It stops after this many replies from the model in one run. |

---

## Audio Classifier

Classify audio using MediaPipe YamNet model

### Info

Classifies audio input using the MediaPipe YamNet model, identifying sounds like speech, music, and environmental noise (521 kinds). Outputs the top category, confidence score, and convenience booleans for speech and music detection. All Categories lists the top few (Max Results, above Min Score); Scores holds every kind by name, so a sound can be listened for even when it is not the loudest.

**Tips:**
- Raise the min score threshold to filter out low-confidence classifications.
- Use the isSpeech output to trigger speech recognition only when someone is actually talking.
- Listen for one sound: wire Scores into Object Get with its name as the path ("Clapping", "Whistling", "Finger snapping", "Singing", "Laughter") and set Default to 0. The score goes from 0 to 1; Edge turns it into a trigger.

**Works well with:** [Audio Input](./inputs.md#audio-input), [Object Get](./data.md#object-get), [Edge](./logic.md#edge), [Smooth](./math.md#smooth), [Speech to Text](#speech-to-text), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-audio` |
| **Icon** | `audio-waveform` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | audio classification, mediapipe, yamnet, sound, audio, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `category` | `string` | Category |
| `confidence` | `number` | Confidence |
| `categories` | `data` | All Categories |
| `scores` | `data` | Scores |
| `isSpeech` | `boolean` | Is Speech |
| `isMusic` | `boolean` | Is Music |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `classifyInterval` | `number` | `500` | 100 – 5000, step 100 | Interval (ms) |
| `maxResults` | `slider` | `5` | 1 – 20, step 1 | Max Results |
| `scoreThreshold` | `slider` | `0.3` | 0 – 1, step 0.05 | Min Score |

<!-- notes: mediapipe-audio -->
### Implementation
Uses YamNet model via MediaPipe Tasks Audio to classify 521 audio categories including speech, music, environmental sounds, and more. The `isSpeech` and `isMusic` outputs are derived by checking if any of the top classifications match known speech or music category patterns.

**Note:** The `maxResults` and `scoreThreshold` controls are applied when the model is first loaded. Changing them after the model has loaded requires restarting the flow.
<!-- /notes -->

---

## Caption Image

Generate captions for images

### Info

Generates a natural language description of an image using a vision-language model. Takes a picture (a Webcam, an image, any texture) and produces a text caption. The frame interval control limits how often captioning runs on video streams. Set Engine to Your endpoint to caption with a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B on llama-server, Gemma 4 or Qwen 3.5 on Ollama).

**Tips:**
- Increase the frame interval when processing live video to reduce CPU and memory usage.
- Feed the caption output into Text Generate or Sentiment Analysis for further language processing.

**Works well with:** [Webcam](./inputs.md#webcam), [Classify Image](#classify-image), [Text Generate](#text-generate), [Sentiment](#sentiment)

| Property | Value |
|----------|-------|
| **ID** | `image-captioning` |
| **Icon** | `image` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | image captioning, caption, describe, vision, smolvlm, endpoint, ollama, janus, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `image` | `texture` | Image: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs. |
| `trigger` | `trigger` | Caption |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `caption` | `string` | Caption |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `engine` | `select` | `local` | `local`, `endpoint` | Engine: On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `interval` | `number` | `60` | 1 – 300 | Frame Interval |
| `model` | `select` | `""` | ``, `HuggingFaceTB/SmolVLM-500M-Instruct`, `onnx-community/LFM2-VL-450M-ONNX`, `onnx-community/Qwen3.5-0.8B-ONNX-OPT`, `onnx-community/Qwen3.5-2B-ONNX`, `onnx-community/gemma-4-E2B-it-ONNX`, `onnx-community/Janus-Pro-1B-ONNX`, `Xenova/trocr-base-handwritten` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). Shown when `engine` is `local`. |

<!-- notes: image-captioning -->
### Implementation
Uses image-to-text model to generate natural language descriptions of image content. Useful for accessibility or content analysis.
<!-- /notes -->

---

## Classify Image

Classify images using Vision Transformer

### Info

Classifies images using a Vision Transformer model and returns ranked labels with confidence scores. Outputs the top K predictions along with the highest-scoring label and its score. Useful for sorting, filtering, or reacting to visual content.

**Tips:**
- Lower the Top K value to reduce noise when you only care about the most likely class.
- Connect the topLabel output to a Gate node to trigger actions only when a specific class is detected.

**Works well with:** [Webcam](./inputs.md#webcam), [Detect Objects](#detect-objects), [Caption Image](#caption-image), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `image-classification` |
| **Icon** | `scan` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | image classification, classify, recognition, vit, vision, label, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `image` | `texture` | Image: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs. |
| `trigger` | `trigger` | Classify |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `labels` | `data` | Labels |
| `topLabel` | `string` | Top Label |
| `topScore` | `number` | Top Score |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `topK` | `number` | `5` | 1 – 10 | Top K |
| `interval` | `number` | `30` | 1 – 120 | Frame Interval |
| `model` | `select` | `""` | ``, `Xenova/resnet-50`, `onnx-community/mobilenetv4_conv_small.e2400_r224_in1k` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: image-classification -->
### Implementation
Uses ViT (Vision Transformer) model for ImageNet classification. Returns sorted list of labels with confidence scores.
<!-- /notes -->

---

## Clone Voice

Makes a voice from a recording of someone who agreed to it, for Text to Speech to speak with, on your machine

### Info

Listens to a recording of someone speaking and makes a voice of it, which Text to Speech speaks with: wire Voice into Text to Speech's Voice, set its Engine to Zonos3 mini, and it reads any text, in 44 languages, sounding like them. It all happens on your machine (Zyphra's ZONOS3 Mini: 0.9 GB downloaded once, and it needs WebGPU). Only clone your own voice, or that of someone who said yes, and tell people when what they hear is a clone.

**Tips:**
- Ten to thirty seconds of one person speaking plainly, with no music or room echo, works best. It listens to the first minute.
- The voice is kept in this browser with the flow, by recording, so it's there when you come back without cloning again. It isn't in the flow's file: whoever you send the flow to doesn't get it. Forget deletes it.
- Pick another recording and Clone it to have two: going back to the first brings its voice back.
- An app you export makes the voice again on its own computer: wire a Constant of 1 into Clone, which fires once as the flow starts.

**Works well with:** [Text to Speech](#text-to-speech), [Record Audio](./outputs.md#record-audio), [Speech to Text](#speech-to-text), [LLM (Streaming)](#llm-streaming), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `clone-voice` |
| **Icon** | `mic-vocal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Also listed in** | [audio](./audio.md) |
| **Tags** | clone voice, voice cloning, voice, speaker, embedding, zonos, tts, text to speech, ai, audio |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: An audio file on the web; overrides the file |
| `clone` | `trigger` | Clone |
| `forget` | `trigger` | Forget: Deletes the voice made from this recording |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `voice` | `data` | Voice: Into Text to Speech's Voice (its engine set to Zonos3 mini) |
| `progress` | `number` | Progress: 0–1, while the model downloads (once) |
| `done` | `trigger` | Done |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Recording |
| `url` | `text` | `""` |  | or URL |
| `permission` | `toggle` | `false` |  | They agreed to this: The person speaking said yes to having their voice cloned, or it's your own. Clone does nothing until this is on |

---

## Depth Estimation

Estimate a per-pixel depth map from any image/video feed (Depth-Anything).

### Info

Runs monocular depth estimation in the browser and outputs the depth map as a texture (white = near, black = far). Enable Colorize for a jet-style heatmap. The first run downloads the model; raise Frame Interval if it stutters on live video.

**Tips:**
- Feed the depth texture into a Displacement or Shader node for 2D→3D parallax.
- Use a higher Frame Interval (or the Trigger input) for heavier models on a live feed.

**Works well with:** [Webcam](./inputs.md#webcam), [Displacement](./visual.md#displacement), [Shader](./visual.md#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `depth-estimation` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | depth, depth estimation, midas, depth anything, 3d, parallax, ai, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Depth |
| `depth` | `data` | Depth Data |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `interval` | `number` | `30` | 1 – 120, step 1 | Frame Interval |
| `colorize` | `toggle` | `false` |  | Colorize |
| `model` | `select` | `""` | ``, `Xenova/depth-anything-small-hf`, `Xenova/dpt-hybrid-midas` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

---

## Detect Objects

Detect and locate objects in images

### Info

Detects and locates objects in images using a transformer-based model. Returns a list of detected objects with bounding boxes, labels, and confidence scores. The threshold control filters out low-confidence detections.

**Tips:**
- Lower the threshold to catch more objects at the cost of more false positives.
- Use the count output to trigger logic only when a certain number of objects are in the scene.

**Works well with:** [Webcam](./inputs.md#webcam), [Classify Image](#classify-image), [Object Detection (MediaPipe)](#object-detection-mediapipe), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `object-detection` |
| **Icon** | `box` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object detection, detect, yolo, bounding box, vision, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `image` | `texture` | Image: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs. |
| `trigger` | `trigger` | Detect |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `objects` | `data` | Objects |
| `count` | `number` | Count |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `threshold` | `slider` | `0.5` | 0.1 – 1, step 0.05 | Threshold |
| `interval` | `number` | `30` | 1 – 120 | Frame Interval |
| `model` | `select` | `""` | ``, `Xenova/yolos-tiny`, `onnx-community/dfine_s_coco-ONNX`, `onnx-community/rtdetr_v2_r18vd-ONNX` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: object-detection -->
### Implementation
Uses DETR or similar object detection model. Returns array of objects with `{label, score, box: {xmin, ymin, xmax, ymax}}` format.
<!-- /notes -->

---

## Detect Objects (Live)

Continuously detect objects on a live feed with an annotated texture output

### Info

Runs object detection continuously on a live texture or video feed and outputs an annotated texture with bounding boxes drawn over the source frame. Detection is throttled by Frame Interval while the overlay redraws every frame so the passthrough stays smooth. Also outputs the raw detection list, count, and the highest-confidence label.

**Tips:**
- Wire a webcam or video texture into Source; raise Frame Interval if playback stutters.
- YOLOS Tiny is the fastest; D-FINE-S and RT-DETRv2 are newer NMS-free transformer detectors with higher accuracy; DETR ResNet-50 is the heaviest.
- The model downloads on first run — watch the Loading output until the first detections appear.

**Works well with:** [Webcam](./inputs.md#webcam), [Snapshot](./visual.md#snapshot), [Detect Objects](#detect-objects), [Main Output](./outputs.md#main-output), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `object-detection-live` |
| **Icon** | `box` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object detection, live, detect, yolo, yolos, detr, bounding box, vision, ai, annotate |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `trigger` | `trigger` | Detect Now |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Annotated |
| `detections` | `data` | Detections |
| `count` | `number` | Count |
| `topLabel` | `string` | Top Label |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `model` | `select` | `Xenova/yolos-tiny` | `Xenova/yolos-tiny`, `onnx-community/dfine_s_coco-ONNX`, `onnx-community/rtdetr_v2_r18vd-ONNX`, `Xenova/detr-resnet-50` | Model |
| `threshold` | `slider` | `0.5` | 0.1 – 1, step 0.05 | Threshold |
| `interval` | `number` | `20` | 1 – 120 | Frame Interval |
| `showBoxes` | `toggle` | `true` |  | Show Boxes |
| `showLabels` | `toggle` | `true` |  | Show Labels |
| `boxStyle` | `select` | `box` | `box`, `corners`, `filled` | Box Style |
| `colorMode` | `select` | `class` | `class`, `uniform` | Box Colors |
| `boxColor` | `color` | `#00ff00` |  | Box Color |
| `lineWidth` | `slider` | `0` | 0 – 8, step 1 | Line Width (0 = auto) |

---

## Detect Objects (YOLO)

Live object detection with a raw YOLOv8/v9/v10 ONNX model via onnxruntime-web

### Info

Runs a raw YOLO ONNX detector on a live feed via onnxruntime-web, drawing COCO bounding boxes over the source frame. Defaults to YOLOv10-S — NMS-free (one-to-one head), small (~29 MB), and fast — with YOLOv10-M and the heavier YOLOv9 GELAN models also available. Higher control than the transformers.js path (custom letterbox decode). The model downloads once on first run and is cached; detection is throttled by Frame Interval while the overlay redraws every frame.

**Tips:**
- YOLOv10-S downloads in ~29 MB and needs no NMS; the YOLOv9 models are larger but offered for parity.
- Confidence filters weak detections. IoU only applies to the YOLOv8/v9 models (YOLOv10 is NMS-free, so it ignores it).
- Paste your own yolov8n.onnx / yolov10n.onnx URL into Model for an even smaller/faster model.

**Works well with:** [Webcam](./inputs.md#webcam), [Snapshot](./visual.md#snapshot), [Detect Objects (Live)](#detect-objects-live), [Main Output](./outputs.md#main-output), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `object-detection-yolo` |
| **Icon** | `scan` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object detection, yolo, yolov8, yolov9, onnx, onnxruntime, live, bounding box, vision, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `trigger` | `trigger` | Detect Now |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Annotated |
| `detections` | `data` | Detections |
| `count` | `number` | Count |
| `topLabel` | `string` | Top Label |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `modelUrl` | `select` | *(long text)* | `https://huggingface.co/onnx-community/yolov10s/resolve/main/onnx/model.onnx`, `https://huggingface.co/onnx-community/yolov10m/resolve/main/onnx/model.onnx`, `https://huggingface.co/Xenova/yolov9-onnx/resolve/main/gelan-c.onnx`, `https://huggingface.co/Xenova/yolov9-onnx/resolve/main/yolov9-c.onnx` | Model |
| `threshold` | `slider` | `0.25` | 0.05 – 1, step 0.05 | Confidence |
| `iou` | `slider` | `0.45` | 0.1 – 0.9, step 0.05 | IoU (NMS) |
| `interval` | `number` | `30` | 1 – 120 | Frame Interval |
| `showBoxes` | `toggle` | `true` |  | Show Boxes |
| `showLabels` | `toggle` | `true` |  | Show Labels |
| `boxStyle` | `select` | `box` | `box`, `corners`, `filled` | Box Style |
| `colorMode` | `select` | `class` | `class`, `uniform` | Box Colors |
| `boxColor` | `color` | `#00ff00` |  | Box Color |
| `lineWidth` | `slider` | `0` | 0 – 8, step 1 | Line Width (0 = auto) |

---

## EEG Classify

Learns two of your own brain states from a few labelled minutes of EEG (focus and rest, imagined left and right hand), then says live which one you are in

### Info

Teach it two of your own brain states, then use them live. Wire Muse EEG's EEG (all samples) into EEG, press Play, then Record A while you're in the first state (eyes closed and relaxed, say) and Record B in the second (eyes open, doing mental arithmetic). Record two or three takes of each, alternating, then Train: it learns which pattern of rhythms across the electrodes goes with which state, reports how well that holds on takes it didn't learn from, and from then on says which state you are in, several times a second. The model is saved in the flow.

**Tips:**
- Start with an easy pair: eyes closed against eyes open. Alpha rhythm makes it obvious, and you can see it working before trying subtler states.
- Sit still and relax your jaw while recording: blinks and clenches are bigger than brain signals.
- Accuracy near 0.5 means it found nothing to tell the states apart: record cleaner takes, or pick other Rhythms.
- Wire B Probability through a Smooth node to drive a light, a sound or a shader.

**Works well with:** [Muse EEG](./devices.md#muse-eeg), [Smooth](./math.md#smooth), [Map Range](./math.md#map-range), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `eeg-classify` |
| **Icon** | `brain` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | eeg, brain, bci, muse, classify, train, focus, meditation, motor imagery, neurofeedback, riemannian |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `eeg` | `data` | EEG: A reader's EEG output, every sample: Muse EEG's EEG (all samples). |
| `recordA` | `trigger` | Record A: Records one take of state A, Take Length long. |
| `recordB` | `trigger` | Record B: Records one take of state B. |
| `train` | `trigger` | Train: Learns from every take so far, and saves the model in the flow. |
| `clear` | `trigger` | Clear Takes: Forgets the takes (the saved model stays until the next Train). |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `state` | `string` | State: The name of the state it thinks you are in. |
| `index` | `number` | Index: 0 for A, 1 for B; -1 with no model yet. |
| `confidence` | `number` | Confidence: How sure, 0.5 (a guess) to 1. |
| `probB` | `number` | B Probability: How likely state B is, 0–1: a smooth value to map. |
| `accuracy` | `number` | Accuracy: Cross-validated accuracy of the model, 0–1 (-1 until each state has two takes). |
| `recording` | `number` | Recording: Progress through the take being recorded, 0–1 (0 when not recording). |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `nameA` | `text` | `Rest` |  | State A |
| `nameB` | `text` | `Focus` |  | State B |
| `takeSec` | `number` | `10` | 3 – 60, step 1 | Take Length (s): How long each Record takes. Several short takes of each state train better than one long one. |
| `windowSec` | `select` | `1` | `0.5`, `1`, `2` | Window: How much EEG each answer looks at. Takes effect at the next Train. |
| `bandSet` | `select` | `alpha-beta` | `alpha-beta`, `theta-alpha-beta`, `motor` | Rhythms: Which brain rhythms it compares. Takes effect at the next Train. |
| `notch` | `select` | `0` | `0`, `50`, `60` | Mains Filter: Removes hum from the mains supply. The rhythms used are all below 30 Hz, so it seldom matters. |

---

## Face Mesh

Detect face landmarks and blendshapes using MediaPipe

### Info

Detects 468 face landmarks and blendshapes from a video feed using MediaPipe Face Mesh. Provides head rotation angles, individual expression values like mouth open and eye blink, and multiple visualization styles. Runs in real time in the browser.

**Tips:**
- Use the blendshape outputs like smile or mouthOpen to drive parameters in a Shader node.
- Switch the overlay style to "contours" for a cleaner visualization that highlights facial outlines only.

**Works well with:** [Webcam](./inputs.md#webcam), [Hand Tracking](#hand-tracking), [Pose Estimation](#pose-estimation), [Shader](./visual.md#shader)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-face` |
| **Icon** | `smile` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | face mesh, mediapipe, face, landmarks, blendshapes, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `landmarks` | `data` | Landmarks (468 pts) |
| `blendshapes` | `data` | Blendshapes |
| `headRotation` | `data` | Head Rotation |
| `pitch` | `number` | Pitch: Degrees: + looking down, − looking up |
| `yaw` | `number` | Yaw: Degrees: + turned to the person's left, − to their right |
| `roll` | `number` | Roll: Degrees: + head tilted toward the person's right shoulder |
| `faceBox` | `data` | Face Box |
| `mouthOpen` | `number` | Mouth Open |
| `eyeBlinkLeft` | `number` | Eye Blink L |
| `eyeBlinkRight` | `number` | Eye Blink R |
| `browRaise` | `number` | Brow Raise |
| `smile` | `number` | Smile |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `showOverlay` | `toggle` | `true` |  | Overlay |
| `overlayColor` | `color` | `#00ff00` |  | Color |
| `lineWidth` | `slider` | `1` | 0.5 – 3, step 0.5 | Line Width |
| `meshMode` | `select` | `mesh` | `mesh`, `contours`, `points`, `bbox` | Style |
| `showExpressions` | `toggle` | `true` |  | Show Expressions |

---

## Gesture Recognition

Recognize hand gestures using MediaPipe

### Info

Recognizes hand gestures from a video feed using MediaPipe. Identifies common gestures like thumbs up, open palm, and pointing, and outputs the gesture name, confidence, and hand landmarks. Can track multiple hands simultaneously.

**Tips:**
- Increase the min confidence threshold to reduce false positives in noisy environments.
- Use the gesture string output with a Gate node to trigger different actions for different gestures.

**Works well with:** [Webcam](./inputs.md#webcam), [Hand Tracking](#hand-tracking), [Gate](./logic.md#gate), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-gesture` |
| **Icon** | `hand` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | gesture recognition, mediapipe, gesture, hand, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `gesture` | `string` | Gesture |
| `confidence` | `number` | Confidence |
| `landmarks` | `data` | Landmarks |
| `handedness` | `string` | Hand |
| `handCount` | `number` | Hand Count |
| `allGestures` | `data` | All Gestures |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `showOverlay` | `toggle` | `true` |  | Show Overlay |
| `overlayColor` | `color` | `#00ff00` |  | Overlay Color |
| `lineWidth` | `slider` | `2` | 1 – 5, step 0.5 | Line Width |
| `confidenceThreshold` | `slider` | `0.5` | 0 – 1, step 0.05 | Min Confidence |

<!-- notes: mediapipe-gesture -->
### Implementation
Recognizes predefined gestures like: Thumb Up, Thumb Down, Victory, Pointing Up, ILoveYou, Closed Fist, Open Palm.
<!-- /notes -->

---

## Hand Tracking

Detect and track hand landmarks using MediaPipe

### Info

Tracks hand landmarks in real time from a video feed using MediaPipe. Outputs 21 landmark points per hand, world-space coordinates, handedness, and fingertip positions. Supports multiple visualization modes including skeleton, mesh, and bounding box.

**Tips:**
- Use the fingerTips output to get just the five fingertip positions without parsing the full landmark array.
- Enable "Color by Hand" to visually distinguish left and right hands in the overlay.

**Works well with:** [Webcam](./inputs.md#webcam), [Gesture Recognition](#gesture-recognition), [Pose Estimation](#pose-estimation), [Shader](./visual.md#shader)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-hand` |
| **Icon** | `hand` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | hand tracking, mediapipe, hand, landmarks, gesture, fingers, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `landmarks` | `data` | Landmarks |
| `worldLandmarks` | `data` | World Landmarks |
| `handedness` | `string` | Handedness |
| `confidence` | `number` | Confidence |
| `gestureType` | `string` | Gesture |
| `fingerTips` | `data` | Finger Tips |
| `allHands` | `data` | All Hands |
| `handCount` | `number` | Hand Count |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `handIndex` | `slider` | `0` | 0 – 1, step 1 | Hand Index |
| `showOverlay` | `toggle` | `true` |  | Overlay |
| `vizMode` | `select` | `skeleton` | `skeleton`, `mesh`, `both`, `bbox` | Style |
| `overlayColor` | `color` | `#00ff00` |  | Color |
| `lineWidth` | `slider` | `2` | 1 – 5, step 0.5 | Line Width |
| `pointSize` | `slider` | `4` | 2 – 10, step 1 | Point Size |
| `colorByHand` | `toggle` | `true` |  | Color by Hand |

---

## LLM (Streaming)

Stream text from an LLM: on your GPU (WebLLM), Chrome's built-in model, or your own endpoint

### Info

Streams text from a chat LLM into the Text output as it writes. Engine picks where it runs: on your GPU via WebLLM (MLC; weights download once), Chrome's built-in model, or your own endpoint (an AI Endpoint connection: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab such as Janus-Pro 7B, Gemma 4 E4B or Qwen 3.5 9B; wire an Image in to ask its vision model about a picture). Press Generate or pulse the Generate input. This GPU needs WebGPU (Chrome/Edge desktop, or other WebGPU-capable browsers); without it, or without Chrome's built-in model, the Supported output is false. Weights download once (~1–4 GB) and are cached.

**Tips:**
- Start with Llama 3.2 1B — it is the smallest/fastest; larger models need more VRAM.
- Wire a Retrieve node’s Context into the Prompt (or System) to ground answers in your own documents (RAG).
- Watch the Generating output to drive a "thinking" indicator; Done pulses when the stream finishes.

**Works well with:** [Retrieve](#retrieve), [Vector Memory](#vector-memory), [Text Embed](#text-embed), [Template](./code.md#template)

| Property | Value |
|----------|-------|
| **ID** | `llm` |
| **Icon** | `sparkles` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | llm, language model, chat, webllm, gpt, generate, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `prompt` | `string` | Prompt |
| `system` | `string` | System |
| `trigger` | `trigger` | Generate |
| `image` | `texture` | Image: With Engine: Your endpoint, a picture for its vision model to answer about (Janus-Pro 7B, Gemma 4, Qwen 3.5…) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |
| `generating` | `boolean` | Generating |
| `done` | `trigger` | Done |
| `supported` | `boolean` | Supported |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `engine` | `select` | `gpu` | `gpu`, `chrome`, `endpoint` | Engine: This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `model` | `select` | `Llama-3.2-1B-Instruct-q4f16_1-MLC` | `Llama-3.2-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, `Qwen3-0.6B-q4f16_1-MLC`, `Qwen3.5-0.8B-q4f32_1-MLC`, `SmolLM2-360M-Instruct-q4f16_1-MLC`, `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC`, `OLMo-2-0425-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-1.5B-Instruct-q4f16_1-MLC`, … (29) | Model Shown when `engine` is `gpu`. |
| `prompt` | `text` | `""` |  | Prompt |
| `system` | `text` | `""` |  | System Prompt |
| `maxTokens` | `number` | `512` | 16 – 4096 | Max Tokens |
| `temperature` | `slider` | `0.7` | 0 – 2, step 0.1 | Temperature |

<!-- notes: llm -->
### Implementation
Backed by `services/ai/WebLLMService.ts` (one shared engine + per-node streaming state) and a dedicated `webllm.worker.ts`. `@mlc-ai/web-llm` is dynamic-imported (kept out of the main bundle) and WebGPU-gated via `services/ai/webgpu.ts`. Generation is fire-and-latch: the executor starts it without awaiting and reads accumulated tokens each frame. OpenAI-compatible streaming API under the hood.
<!-- /notes -->

---

## LLM → JSON

Asks a local WebGPU LLM for one JSON object of the shape you give: a schema or an example

### Info

Turns words into data you can wire: a local LLM answers with one JSON object of the shape you give, so its fields can drive colours, speeds, scenes or messages. Give the shape as an example object ({"mood": "calm", "speed": 0.5}) or as a JSON Schema (for choices, use "enum"). The model is held to the shape as it writes; Valid says whether every field came back with the right type. Runs on your GPU through WebLLM (WebGPU); weights download once and are cached.

**Tips:**
- Wire JSON into Object Get to pull out one field.
- For a fixed set of answers, use a schema: {"type":"object","properties":{"mood":{"enum":["calm","wild","sad"]}},"required":["mood"]}.
- A low Temperature (0–0.3) gives steadier answers; raise Max Tokens if Valid is false because the reply was cut off.
- Feed Speech Recognition into the Prompt to turn spoken requests into settings.

**Works well with:** [LLM (Streaming)](#llm-streaming), [Object Get](./data.md#object-get), [Router](./data.md#router), [Speech to Text](#speech-to-text), [Template](./code.md#template)

| Property | Value |
|----------|-------|
| **ID** | `llm-json` |
| **Icon** | `braces` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | llm, json, structured output, schema, json schema, extract, classify, webllm, ai, grammar |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `prompt` | `string` | Prompt |
| `system` | `string` | System |
| `shape` | `any` | Shape: A JSON Schema or an example object (text or object); overrides the control |
| `trigger` | `trigger` | Generate |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `json` | `any` | JSON |
| `valid` | `boolean` | Valid |
| `text` | `string` | Text |
| `error` | `string` | Error |
| `generating` | `boolean` | Generating |
| `done` | `trigger` | Done |
| `supported` | `boolean` | Supported |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `engine` | `select` | `gpu` | `gpu`, `chrome`, `endpoint` | Engine: This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `model` | `select` | `Llama-3.2-1B-Instruct-q4f16_1-MLC` | `Llama-3.2-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, `Qwen3-0.6B-q4f16_1-MLC`, `Qwen3.5-0.8B-q4f32_1-MLC`, `SmolLM2-360M-Instruct-q4f16_1-MLC`, `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC`, `OLMo-2-0425-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-1.5B-Instruct-q4f16_1-MLC`, … (29) | Model Shown when `engine` is `gpu`. |
| `prompt` | `text` | `""` |  | Prompt |
| `shape` | `text` | *(long text)* |  | Shape |
| `system` | `text` | `""` |  | System Prompt |
| `maxTokens` | `number` | `256` | 16 – 4096 | Max Tokens |
| `temperature` | `slider` | `0.3` | 0 – 2, step 0.1 | Temperature |

---

## Object Detection (MediaPipe)

Detect objects in video using MediaPipe EfficientDet

### Info

Detects objects in a video stream using the MediaPipe EfficientDet model. Returns bounding boxes, labels, and confidence scores for each detected object. Includes a label filter to focus on specific object categories.

**Tips:**
- Use the label filter to restrict detections to only the categories you care about, like "person" or "car".
- Connect the topBox output to a Shader node to highlight the most confident detection visually.

**Works well with:** [Webcam](./inputs.md#webcam), [Detect Objects](#detect-objects), [Classify Image](#classify-image), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-object` |
| **Icon** | `scan` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | object detection, mediapipe, detect, realtime, vision, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `detections` | `data` | Detections |
| `count` | `number` | Count |
| `filtered` | `data` | Filtered |
| `topLabel` | `string` | Top Label |
| `topConfidence` | `number` | Top Confidence |
| `topBox` | `data` | Top Bounding Box |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `minConfidence` | `slider` | `0.5` | 0 – 1, step 0.05 | Min Confidence |
| `maxResults` | `slider` | `10` | 1 – 20, step 1 | Max Results |
| `labelFilter` | `text` | `""` |  | Label Filter |
| `showOverlay` | `toggle` | `true` |  | Overlay |
| `overlayColor` | `color` | `#00ff00` |  | Color |
| `lineWidth` | `slider` | `2` | 1 – 5, step 0.5 | Line Width |
| `showLabels` | `toggle` | `true` |  | Show Labels |

---

## Pose Estimation

Detect body pose landmarks using MediaPipe

### Info

Detects 33 body pose landmarks from a video feed using MediaPipe Pose. Provides both normalized and world-space coordinates, per-landmark visibility scores, and convenient outputs for key body points like shoulders, elbows, and hips.

**Tips:**
- Enable "Fade by Visibility" to make occluded or low-confidence landmarks less prominent in the overlay.
- Use the individual joint outputs like leftWrist directly instead of parsing the full landmarks array.
- For several people, raise Max People and read the People output: Object Get with the path "[0].worldLandmarks" is the first person in view, ready for Body → Avatar.

**Works well with:** [Webcam](./inputs.md#webcam), [Hand Tracking](#hand-tracking), [Face Mesh](#face-mesh), [Shader](./visual.md#shader)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-pose` |
| **Icon** | `accessibility` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | pose estimation, mediapipe, pose, body, skeleton, landmarks, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `landmarks` | `data` | Landmarks (33 pts) |
| `worldLandmarks` | `data` | World Landmarks |
| `visibility` | `data` | Visibility |
| `nose` | `data` | Nose |
| `leftShoulder` | `data` | Left Shoulder |
| `rightShoulder` | `data` | Right Shoulder |
| `leftElbow` | `data` | Left Elbow |
| `rightElbow` | `data` | Right Elbow |
| `leftWrist` | `data` | Left Wrist |
| `rightWrist` | `data` | Right Wrist |
| `leftHip` | `data` | Left Hip |
| `rightHip` | `data` | Right Hip |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |
| `people` | `data` | People: Everyone in view, up to Max people: a list of { id, landmarks, worldLandmarks, x, y, size }. An id stays with its person |
| `count` | `number` | Count: How many people are in view |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `maxPeople` | `slider` | `1` | 1 – 6, step 1 | Max People: How many bodies to follow; each one more costs frame time. The People output lists them all, the other outputs follow one |
| `showOverlay` | `toggle` | `true` |  | Overlay |
| `vizMode` | `select` | `skeleton` | `skeleton`, `points`, `bbox` | Style |
| `overlayColor` | `color` | `#00ff00` |  | Color |
| `lineWidth` | `slider` | `2` | 1 – 5, step 0.5 | Line Width |
| `pointSize` | `slider` | `4` | 2 – 10, step 1 | Point Size |
| `showVisibility` | `toggle` | `true` |  | Fade by Visibility |

---

## Retrieve

Rank pre-embedded documents by similarity to a query embedding (RAG)

### Info

Ranks a corpus of pre-embedded documents by cosine similarity to a query embedding and returns the top-K. This is the retrieval step of in-browser RAG: it lets a small, short-context LLM answer over far more text than fits in its window. Pure and offline — no model call here.

**Tips:**
- Feed Corpus as an array of { vector, text } objects — embed each document once with Text Embed.
- Embed the user question with Text Embed and wire it to Query.
- Wire the Context output into a Template / Text Generation prompt to ground the model in the retrieved text.

**Works well with:** [Text Embed](#text-embed), [Text Generate](#text-generate), [Template](./code.md#template), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `retrieve` |
| **Icon** | `search` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | retrieve, rag, search, vector, similarity, memory, context, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `corpus` | `data` | Corpus |
| `query` | `data` | Query |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `matches` | `data` | Matches |
| `context` | `string` | Context |
| `bestText` | `string` | Best |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `topK` | `number` | `3` |  | Top K |

<!-- notes: retrieve -->
### Implementation
Pure cosine-similarity ranking via `services/ai/VectorStore.ts` (`cosineSimilarity`). Robust to malformed inputs — a missing/wrong-dimension vector scores 0 instead of throwing, so a stray embedding can't crash the graph.
<!-- /notes -->

---

## Segment Anything

Cut out whatever is under a point: outputs its mask and the cut-out (SlimSAM, on-device).

### Info

Point at something in an image or video and this cuts it out. Segment Anything (SlimSAM, ~40 MB) finds the object under the point and outputs its mask (white = object) and the cut-out. Wire an XY Pad, a mouse position or a detection box centre into Point X/Y to pick what to cut out live.

**Tips:**
- Point Y counts from the top (0 = top, 1 = bottom).
- On a still image, moving the point is fast: the image is only encoded again when it changes or on Trigger.
- Feed the Mask into Blend or a Shader to composite the object over something else.

**Works well with:** [Webcam](./inputs.md#webcam), [XY Pad](./inputs.md#xy-pad), [Blend](./visual.md#blend), [Detect Objects (Live)](#detect-objects-live), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `segment-anything` |
| **Icon** | `scissors` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | segment, segmentation, sam, slimsam, cut out, mask, matte, background removal, ai, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `x` | `number` | Point X (0–1) |
| `y` | `number` | Point Y (0–1) |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `cutout` | `texture` | Cut-out |
| `mask` | `texture` | Mask |
| `score` | `number` | Confidence |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `x` | `slider` | `0.5` | 0 – 1, step 0.01 | Point X |
| `y` | `slider` | `0.5` | 0 – 1, step 0.01 | Point Y (0 = top) |
| `interval` | `number` | `15` | 1 – 300, step 1 | Frame Interval |
| `background` | `select` | `transparent` | `transparent`, `black`, `white` | Cut-out Background |
| `model` | `select` | `""` | `` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

---

## Segment Everything

Finds every object in a picture: a coloured map of the segments, their list, and any one as a mask (SlimSAM, on-device).

### Info

Finds every object in an image or video frame without being told where to look. It asks Segment Anything (SlimSAM, ~40 MB, the same model as the Segment Anything node) about a grid of points, keeps the confident answers and drops the duplicates. Outputs a coloured map of the segments, the picture with them laid over it, one segment as a mask, and the list (each with its box, score and size).

**Tips:**
- Segments are numbered by size: Mask Index 0 is the largest. Wire a counter or a Cue List into Mask Index to step through them.
- More points per side finds smaller things: 8 asks 64 questions, 16 asks 256 (each new picture is about 2–3 s more on top, on a laptop GPU).
- It is slow on video (seconds per run on most machines): raise Frame Interval, or run it on Trigger.
- The Segment List works where object detections do: each item has a label, a score and a box in pixels.

**Works well with:** [Segment Anything](#segment-anything), [Blend](./visual.md#blend), [Image Loader](./visual.md#image-loader), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `segment-everything` |
| **Icon** | `shapes` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | segment, segmentation, everything, sam, slimsam, automatic mask, objects, mask, regions, ai, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `index` | `number` | Mask Index |
| `trigger` | `trigger` | Trigger |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `segments` | `texture` | Segments |
| `overlay` | `texture` | Overlay |
| `mask` | `texture` | Mask |
| `list` | `data` | Segment List |
| `count` | `number` | Count |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `perSide` | `number` | `8` | 2 – 16, step 1 | Points per Side: A grid of this many points across and down asks the model what is under each: more finds smaller things, but takes longer |
| `minScore` | `slider` | `0.8` | 0.5 – 1, step 0.01 | Min Confidence |
| `minSize` | `slider` | `0.5` | 0 – 20, step 0.1 | Min Size (%): Leave out segments smaller than this share of the picture |
| `maxSegments` | `number` | `32` | 1 – 64, step 1 | Max Segments |
| `index` | `number` | `0` | 0 – 63, step 1 | Mask Index: Which segment the Mask output shows: 0 is the largest |
| `opacity` | `slider` | `0.5` | 0 – 1, step 0.01 | Overlay Opacity |
| `interval` | `number` | `60` | 1 – 600, step 1 | Frame Interval: Look at the picture again every this many frames (a still one is only run again when it changes; Trigger runs it now) |
| `model` | `select` | `""` | `` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

---

## Selfie Segmentation

Segment person from background using MediaPipe

### Info

Separates a person from the background in a video feed using MediaPipe Selfie Segmentation. Outputs a mask that can be used for cutout effects, background blur, or custom compositing. Runs in real time in the browser.

**Tips:**
- Use the "Blur BG" overlay mode for a quick virtual background effect without additional nodes.
- Adjust mask opacity to blend the segmentation visualization with the original video.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](./visual.md#shader), [Pose Estimation](#pose-estimation), [Face Mesh](#face-mesh)

| Property | Value |
|----------|-------|
| **ID** | `mediapipe-segmentation` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | segmentation, mediapipe, selfie, background, mask, matte, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `video` | `video` | Video |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `mask` | `data` | Mask |
| `detected` | `boolean` | Detected |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `enabled` | `toggle` | `true` |  | Enabled |
| `showOverlay` | `toggle` | `true` |  | Show Overlay |
| `overlayMode` | `select` | `mask` | `mask`, `cutout`, `blur` | Overlay Mode |
| `overlayColor` | `color` | `#00ff00` |  | Mask Color |
| `maskOpacity` | `slider` | `0.5` | 0 – 1, step 0.05 | Mask Opacity |

<!-- notes: mediapipe-segmentation -->
### Implementation
Uses MediaPipe Selfie Segmentation for real-time person/background separation. Useful for virtual backgrounds, compositing, and effects.
<!-- /notes -->

---

## Sentiment

Analyze text sentiment (positive/negative)

### Info

Analyzes text and classifies it as positive or negative, outputting both a label and numeric scores. Returns separate positive and negative confidence values. Useful for monitoring tone in chat messages, reviews, or transcribed speech.

**Tips:**
- Connect this after Speech to Text to get real-time sentiment from spoken input.
- Use the score output with an Expression node to create custom thresholds for sentiment-based branching.

**Works well with:** [Speech to Text](#speech-to-text), [Text Generate](#text-generate), [String Template](./string.md#string-template), [Expression](./code.md#expression)

| Property | Value |
|----------|-------|
| **ID** | `sentiment-analysis` |
| **Icon** | `smile` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | sentiment, sentiment analysis, emotion, positive, negative, tone, nlp, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |
| `trigger` | `trigger` | Analyze |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `sentiment` | `string` | Sentiment |
| `score` | `number` | Score |
| `positive` | `number` | Positive |
| `negative` | `number` | Negative |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `model` | `select` | `""` | ``, `Xenova/bert-base-multilingual-uncased-sentiment` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: sentiment-analysis -->
### Implementation
Uses distilled BERT model for binary sentiment classification. Returns both the classification and probability scores.
<!-- /notes -->

---

## Speech to Text

Transcribe audio to text (Whisper or Moonshine) on a trigger, continuously, or as people speak, with barge-in

### Info

Transcribes audio to text in the browser, with Whisper or Moonshine (pick the model; Moonshine Tiny is quick enough for live talk). Manual transcribes on a trigger, Continuous in chunks, VAD when the level drops after speech, and Voice transcribes each whole thing someone says, found by Silero voice detection (or the level), and supports barge-in: wire your voice node's Speaking into Talking and Barge In into its Stop, and it stops talking when someone talks over it.

**Tips:**
- Voice mode is the one for conversations: it waits for the end of a sentence (Pause) and ignores clicks, music and noise that the level-based VAD mode would hear.
- Speech Start pulses as soon as someone starts talking: use it to show the character listening.
- Increase the buffer duration in continuous mode to get longer, more coherent transcription chunks.
- Use headphones or a microphone with echo cancellation, so the voice coming from the speakers is not heard as a person.

**Works well with:** [Audio Input](./inputs.md#audio-input), [Bellows Speak](./audio.md#bellows-speak), [Text to Speech](#text-to-speech), [LLM → JSON](#llm--json), [Text Generate](#text-generate)

| Property | Value |
|----------|-------|
| **ID** | `speech-recognition` |
| **Icon** | `mic` |
| **Version** | 2.0.0 |
| **Platforms** | web, electron |
| **Tags** | speech recognition, stt, whisper, transcribe, voice, audio, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `audio` | `audio` | Audio |
| `trigger` | `trigger` | Transcribe |
| `talking` | `boolean` | Talking: Wire a voice's Speaking here: while on, only clear speech counts, and it fires Barge In. It reads the voice a frame late, so the voice can be one this node stops |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Transcribed Text |
| `partial` | `string` | Partial Text |
| `speaking` | `boolean` | Speaking |
| `loading` | `boolean` | Loading |
| `error` | `string` | Error |
| `speechStart` | `trigger` | Speech Start |
| `bargeIn` | `trigger` | Barge In |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `manual` | `manual`, `continuous`, `vad`, `voice` | Mode |
| `detector` | `select` | `silero` | `silero`, `level` | Detector: Silero hears speech, not music or noise (a 2 MB download); Level needs none Shown when `mode` is `voice`. |
| `bufferDuration` | `number` | `5` | 1 – 30, step 1 | Buffer (s): How much audio to keep for one transcription Shown when `mode` is `manual` or `continuous` or `vad`. |
| `vadThreshold` | `number` | `0.01` | 0.001 – 0.1, step 0.001 | Level Threshold: How loud counts as speech in VAD mode Shown when `mode` is `vad`. |
| `vadSilenceDuration` | `number` | `500` | 100 – 2000, step 50 | Pause (ms): The quiet that ends what someone says Shown when `mode` is `vad` or `voice`. |
| `chunkInterval` | `number` | `3000` | 1000 – 10000, step 500 | Chunk (ms): How often Continuous mode transcribes Shown when `mode` is `continuous`. |
| `model` | `select` | `""` | ``, `onnx-community/whisper-base.en`, `onnx-community/whisper-small.en`, `onnx-community/moonshine-tiny-ONNX`, `onnx-community/moonshine-base-ONNX` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: speech-recognition -->
### Implementation
Uses Whisper model via Transformers.js. Three modes:
- **Manual**: Transcribe on trigger
- **Continuous**: Auto-chunk at fixed intervals
- **VAD**: Voice Activity Detection triggers transcription
<!-- /notes -->

---

## Text Embed

Convert text to embedding vectors

### Info

Converts text into a numeric embedding vector using a transformer model. The resulting high-dimensional vector captures semantic meaning, making it useful for similarity comparisons and clustering. Runs entirely in the browser.

**Tips:**
- Connect the trigger input to control when extraction runs, since it can be computationally expensive.
- Use the dimensions output to verify the embedding size matches what downstream nodes expect.

**Works well with:** [Sentiment](#sentiment), [String Template](./string.md#string-template), [Text Generate](#text-generate), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `feature-extraction` |
| **Icon** | `hash` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | text embed, feature extraction, embedding, embed, vector, similarity, nlp, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |
| `trigger` | `trigger` | Extract |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `embedding` | `data` | Embedding |
| `dimensions` | `number` | Dimensions |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `model` | `select` | `""` | ``, `Xenova/bge-small-en-v1.5`, `Xenova/gte-small`, `nomic-ai/nomic-embed-text-v1.5` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: feature-extraction -->
### Implementation
Uses a sentence-transformer model to convert text into dense vector representations. Forms the embedding step of the in-browser RAG pipeline: **Text Embed → Vector Memory → Retrieve**.
<!-- /notes -->

---

## Text Generate

Generate text using local language models

### Info

Generates text using a local language model running in the browser. Takes a prompt and produces a completion with configurable length and temperature. Good for creative text, dialogue, or data augmentation tasks.

**Tips:**
- Lower the temperature toward 0.1 for more predictable, deterministic outputs.
- Use String Template to build structured prompts from multiple inputs before feeding them in.

**Works well with:** [String Template](./string.md#string-template), [Sentiment](#sentiment), [Speech to Text](#speech-to-text), [Monitor](./debug.md#monitor)

| Property | Value |
|----------|-------|
| **ID** | `text-generation` |
| **Icon** | `message-square` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | text generation, llm, gpt, generate, language model, chat, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `prompt` | `string` | Prompt |
| `trigger` | `trigger` | Generate |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Generated Text |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `prompt` | `text` | `Once upon a time` |  | Prompt |
| `maxTokens` | `number` | `50` | 10 – 200 | Max Tokens |
| `temperature` | `slider` | `0.7` | 0.1 – 2, step 0.1 | Temperature |
| `model` | `select` | `""` | ``, `onnx-community/Qwen2.5-0.5B-Instruct`, `onnx-community/Qwen2.5-1.5B-Instruct`, `onnx-community/Qwen3-0.6B-ONNX`, `onnx-community/Qwen3-1.7B-ONNX`, `HuggingFaceTB/SmolLM2-360M-Instruct`, `HuggingFaceTB/SmolLM2-1.7B-Instruct`, `onnx-community/Llama-3.2-1B-Instruct-ONNX`, … (13) | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: text-generation -->
### Implementation
Uses Transformers.js text generation pipeline. Higher temperature produces more creative/random outputs, lower temperature produces more deterministic outputs.
<!-- /notes -->

---

## Text to Image

A picture from a prompt, made on your GPU (Janus-Pro)

### Info

Makes a picture from a prompt with Janus-Pro 1B (DeepSeek), on your GPU: press Generate and the image appears on the output, 384 by 384 pixels (about half a minute on an Apple M1), with Progress counting up as it draws. Each press gives a new picture for the same prompt. The model downloads once (about 2.4 GB) through the AI Model Manager and is cached. Janus-Pro 7B is not offered: it has no in-browser build and would not fit a tab. Its weights are under the DeepSeek Model License (commercial use allowed, with use restrictions).

**Tips:**
- Wire an LLM (or LLM → JSON) into the Prompt to have a model write prompts for you.
- Feed the Image into Image FX, LUT FX or a Feedback loop, or onto a 3D material.
- Short, concrete prompts work best: a subject, a setting and a style ("…, watercolour").

**Works well with:** [LLM (Streaming)](#llm-streaming), [LUT FX](./visual.md#lut-fx), [Main Output](./outputs.md#main-output), [Material 3D](./3d.md#material-3d), [Speech to Text](#speech-to-text)

| Property | Value |
|----------|-------|
| **ID** | `text-to-image` |
| **Icon** | `image-plus` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Requires** | `webgpu` |
| **Tags** | text to image, image generation, janus, janus-pro, generate, ai art, diffusion, picture, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `prompt` | `string` | Prompt |
| `trigger` | `trigger` | Generate |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Image |
| `generating` | `boolean` | Generating |
| `progress` | `number` | Progress: 0 to 1 through the picture being made |
| `done` | `trigger` | Done |
| `error` | `string` | Error |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `prompt` | `text` | *(long text)* |  | Prompt |
| `model` | `select` | `""` | `` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

---

## Text to Speech

Speak text aloud: the system's voice (no download), Kokoro (natural, opt in) or Zonos3 mini (44 languages, moods, cloned voices)

### Info

Speaks text aloud. The System voice is the browser's own: offline, no download, but the browser plays it, so recordings don't hear it. Kokoro is a natural-sounding voice model that plays through LATCH's master (so Record Audio and Main Output's recording hear it) and gives a Level for a mouth. Kokoro is opt in: its text-to-sound step is GPL-licensed, so LATCH doesn't include it; press Allow Kokoro to load it (about 92 MB, once), in this browser and in flows played natively. Zonos3 mini also plays through the master: a larger model (0.9 GB, once, and WebGPU) that reads 44 languages, takes a Mood, and speaks as a voice you made with Clone Voice, wired into Voice. Trigger to speak once, or turn on Auto Speak to read the text whenever it changes.

**Tips:**
- Pair with Speech to Text or LLM for a full voice loop.
- Auto Speak re-reads only when the text actually changes, so it will not repeat every frame.
- Some browsers require a user interaction on the page before audio will play.
- For barge-in, wire Speaking into Speech to Text's Talking (Voice mode) and its Barge In into Stop.
- Zonos3 mini reads numbers and signs as they're written: spell out what it should say ("twenty past four", "dollars").
- Kokoro runs in its own worker, so a long sentence never stalls the visuals.
- Spoken follows the voice word by word. Some system voices (network ones) report no words: there it's estimated from the time.

**Works well with:** [Speech to Text](#speech-to-text), [Clone Voice](#clone-voice), [LLM (Streaming)](#llm-streaming), [LLM → JSON](#llm--json), [Record Audio](./outputs.md#record-audio), [String Template](./string.md#string-template), [Speech Actions](./characters.md#speech-actions)

| Property | Value |
|----------|-------|
| **ID** | `text-to-speech` |
| **Icon** | `volume-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | text to speech, tts, speech, voice, synthesis, speak, ai, audio, kokoro, zonos, voice cloning, languages, emotion |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Text |
| `trigger` | `trigger` | Speak |
| `stop` | `trigger` | Stop: Stops speaking at once: wire Speech to Text's Barge In here |
| `cloned` | `data` | Voice: A voice from Clone Voice, instead of the one picked (Zonos3 mini) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `speaking` | `boolean` | Speaking |
| `level` | `number` | Level: The voice's loudness, 0–1, for a mouth or a light (not the system voice's) |
| `status` | `string` | Status |
| `spoken` | `number` | Spoken: How many characters of the text the voice has reached; the whole length once it's done. Wire it into Speech Actions' Spoken so an avatar acts as the voice reaches each tag |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | Text |
| `autoSpeak` | `toggle` | `false` |  | Auto Speak |
| `engine` | `select` | `system` | `system`, `kokoro`, `zonos` | Engine: The system voice is offline with no download, but recordings can't hear it; Kokoro and Zonos3 mini sound natural and play through the master. Kokoro is opt in (92 MB, once). Zonos3 mini needs WebGPU (0.9 GB, once), speaks 44 languages with a mood, and as a cloned voice |
| `voice` | `text` | `""` |  | Voice (name match) Shown when `engine` is `system`. |
| `kokoroVoice` | `select` | `af_heart` | `af_heart`, `af_bella`, `af_nicole`, `af_aoede`, `af_kore`, `af_sarah`, `am_fenrir`, `am_michael`, … (13) | Voice Shown when `engine` is `kokoro`. |
| `zonosVoice` | `select` | `English/Savannah_en-American_F_1` | `English/Savannah_en-American_F_1`, `English/Wyatt_en-American_M_1`, `English/Imogen_en-British_F_1`, `English/Rupert_en-British_M_1`, `English/Cillian_en-Irish_M_1`, `English/Jett_en-energetic_M_1`, `English/Thaddeus_en-announcervoice_M_1`, `English/Willow_en-asrm_F_1`, … (27) | Voice Shown when `engine` is `zonos`. |
| `language` | `select` | `en_us` | `en_us`, `en_gb`, `ar`, `bn`, `bg`, `cs`, `da`, `nl`, … (44) | Language: The text's: any voice can read any of them, with its own accent Shown when `engine` is `zonos`. |
| `mood` | `select` | `""` | ``, `happy`, `sad`, `angry`, `calm`, `scared`, `confused` | Mood Shown when `engine` is `zonos`. |
| `rate` | `slider` | `1` | 0.1 – 2, step 0.05 | Rate: Zonos3 mini keeps it between about 0.7 and 1.3 |
| `pitch` | `slider` | `1` | 0 – 2, step 0.05 | Pitch Shown when `engine` is `system`. |
| `volume` | `slider` | `1` | 0 – 1, step 0.05 | Volume |

---

## Text Transform

Transform text - summarize, translate, or rewrite using T5/Flan models

### Info

Transforms text using T5/Flan models for summarization, translation, or paraphrasing. Select a task and the model rewrites the input accordingly. Runs locally in the browser with no external API calls.

**Tips:**
- Increase max tokens for longer summaries or translations.
- Chain with String Template to add task-specific prefixes before the input text.

**Works well with:** [String Template](./string.md#string-template), [Text Generate](#text-generate), [Sentiment](#sentiment), [Speech to Text](#speech-to-text)

| Property | Value |
|----------|-------|
| **ID** | `text-transformation` |
| **Icon** | `refresh-cw` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | text transformation, summarize, translate, rewrite, paraphrase, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Input Text |
| `trigger` | `trigger` | Transform |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `result` | `string` | Transformed Text |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `""` |  | Input Text |
| `task` | `select` | `summarize` | `summarize`, `translate`, `paraphrase` | Task |
| `maxTokens` | `number` | `100` | 10 – 500 | Max Tokens |
| `model` | `select` | `""` | ``, `Xenova/flan-t5-base`, `Xenova/t5-small` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). |

<!-- notes: text-transformation -->
### Implementation
Uses T5/Flan models for text-to-text transformations:
- **Summarize**: Condense long text
- **Translate**: Convert to French
- **Paraphrase**: Rewrite in different words

---

# MediaPipe Vision Nodes

The following nodes use [MediaPipe Tasks Vision](https://developers.google.com/mediapipe/solutions/vision) for real-time computer vision. All MediaPipe nodes include custom overlay visualization.
<!-- /notes -->

---

## Vector Memory

Build a RAG corpus incrementally — store embeddings + text over time

### Info

A stateful, incrementally-built RAG corpus. Pulse Add to store the current Vector + Text; pulse Clear to empty it. The accumulated Corpus output wires straight into the Retrieve node, so a small, short-context LLM can answer over text gathered across a whole session. Pure and offline — no model call here.

**Tips:**
- Embed each document chunk with Text Embed, then pulse Add to remember it.
- Wire the Corpus output into the Retrieve node’s Corpus input to rank by relevance.
- Set Max Size > 0 to cap the corpus (oldest entries are evicted) and bound memory in long-running sets; 0 means unlimited.
- All embeddings must come from the same model — a dimension mismatch is ignored rather than stored.

**Works well with:** [Text Embed](#text-embed), [Retrieve](#retrieve), [Text Generate](#text-generate), [Trigger](./inputs.md#trigger)

| Property | Value |
|----------|-------|
| **ID** | `vector-memory` |
| **Icon** | `database` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | vector memory, rag, store, corpus, embedding, database, memory, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `vector` | `data` | Vector |
| `text` | `string` | Text |
| `add` | `trigger` | Add |
| `clear` | `trigger` | Clear |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `corpus` | `data` | Corpus |
| `count` | `number` | Count |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `maxSize` | `number` | `0` |  | Max Size |

<!-- notes: vector-memory -->
### Implementation
Backed by `services/ai/VectorStore.ts`. Rising-edge detection on `add`/`clear` means a held trigger acts once. The `corpus` output keeps a stable array reference between frames (rebuilt only on mutation), so change-driven (dirty) execution can correctly skip downstream Retrieve when nothing changed. Cleanup is wired via `gcRAGState` (node removal) and `disposeAllRAGState` (stop).
<!-- /notes -->

---

## Vision-Language-Action

Image + instruction → an action/answer, in-browser (SmolVLM)

### Info

Runs a vision-language model (SmolVLM) on an image plus a natural-language instruction and outputs the model’s response — an answer or a chosen action. This is the "VLM-as-policy" pattern: the model reasons over what it sees and the instruction, then emits a short action/command in text. Runs entirely in the browser (WebGPU or WASM); load the model from the AI Model Manager (Vision-Language). A true robotics VLA action head is not yet browser-runnable, so a vision-language model stands in. Set Engine to Your endpoint for a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B, Gemma 4, Qwen 3.5).

**Tips:**
- Wire a Webcam (or any picture) into Image and pulse Run; read the Action output.
- Phrase the Instruction to constrain the output, e.g. "Reply with exactly one of: left, right, forward, stop."
- Wire Action into an LLM, Switch, or expression node to drive behavior; Done pulses when a result lands.
- SmolVLM 256M is fastest; 500M is more capable. Raise Frame Interval on live video to limit cost.

**Works well with:** [Webcam](./inputs.md#webcam), [Caption Image](#caption-image), [LLM (Streaming)](#llm-streaming), [Text Generate](#text-generate)

| Property | Value |
|----------|-------|
| **ID** | `vla` |
| **Icon** | `bot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | vla, vision language, smolvlm, multimodal, vision, endpoint, ollama, janus, ai |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `image` | `texture` | Image: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs. |
| `instruction` | `string` | Instruction |
| `trigger` | `trigger` | Run |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `action` | `string` | Action |
| `loading` | `boolean` | Loading |
| `progress` | `number` | Progress |
| `done` | `trigger` | Done |
| `error` | `string` | Error |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `engine` | `select` | `local` | `local`, `endpoint` | Engine: On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `instruction` | `text` | *(long text)* |  | Instruction |
| `maxTokens` | `number` | `64` | 8 – 256 | Max Tokens |
| `interval` | `number` | `120` | 1 – 600 | Frame Interval |
| `model` | `select` | `""` | ``, `HuggingFaceTB/SmolVLM-500M-Instruct`, `onnx-community/LFM2-VL-450M-ONNX`, `onnx-community/Qwen3.5-0.8B-ONNX-OPT`, `onnx-community/Qwen3.5-2B-ONNX`, `onnx-community/gemma-4-E2B-it-ONNX`, `onnx-community/Janus-Pro-1B-ONNX` | Model: Default uses the model chosen for this task in AI Models (the one named here unless you changed it there). Shown when `engine` is `local`. |

<!-- notes: vla -->
### Implementation
Runs `HuggingFaceTB/SmolVLM-*-Instruct` via transformers.js (`AutoProcessor` + `AutoModelForVision2Seq`): `apply_chat_template` → `processor(text, [image])` → `model.generate` → decode (prompt tokens trimmed). Async fire-and-latch like Caption Image, so the frame never blocks. Browser-validated end to end.
<!-- /notes -->

---
<!-- END GENERATED NODES -->
