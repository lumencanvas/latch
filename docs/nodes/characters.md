# Characters Category

> Characters nodes in LATCH.

**Category Color:** `#F43F5E`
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

## Alive

Makes an avatar look present: arms down, breathing, blinking, looking around, a mood on its face

### Info

Brings an avatar to life without any animation files: its arms come down from the T pose, its chest breathes, it blinks, and its eyes and head turn toward the Look point with the small glances away people make (more often in Talk and Think mode). Its face rests at a slight smile, or eases into the Mood you choose. Wire an Avatar into it and its output on to Scene 3D.

**Tips:**
- Wire a webcam face position or a moving object into Look X/Y/Z so it follows someone.
- Alive owns the face's moods and blink: set the mood here. The Avatar's Expression still works for mouth shapes (aa, oh…).
- With a Clip Player before Alive, turn Arms down off; breathing and looking still play on top of the clip.
- Blink and Breath are outputs too: drive a light or a sound from them.

**Works well with:** [Avatar](#avatar), [Scene 3D](./3d.md#scene-3d), [Clip Player](./3d.md#clip-player), [Face Mesh](./ai.md#face-mesh)

| Property | Value |
|----------|-------|
| **ID** | `avatar-presence` |
| **Icon** | `heart-pulse` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | alive, presence, idle, blink, breathe, breathing, gaze, look at, eyes, mood, emotion, avatar, character, vtuber, npc |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar node |
| `lookX` | `number` | Look X |
| `lookY` | `number` | Look Y |
| `lookZ` | `number` | Look Z |
| `mood` | `string` | Mood: happy, sad, angry, relaxed, surprised or neutral; overrides the control |
| `amount` | `number` | Amount: How strong the mood is, 0–1 |
| `mode` | `string` | Mode: listen, talk or think; overrides the control |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar: on to Scene 3D |
| `blink` | `number` | Blink: How closed the eyes are, 0–1 |
| `breath` | `number` | Breath: How full the lungs are, 0–1 |
| `averted` | `boolean` | Looking Away |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `armsDown` | `toggle` | `true` |  | Arms Down: Out of the T pose; turn off when a Clip Player moves the arms |
| `breathe` | `toggle` | `true` |  | Breathe |
| `blink` | `toggle` | `true` |  | Blink |
| `look` | `toggle` | `true` |  | Look Around: Eyes and head toward the Look point, with small glances away |
| `lookX` | `number` | `0` |  | Look X: Where it looks, in metres from its feet: sideways (its left is +X) |
| `lookY` | `number` | `1.4` |  | Look Y: Height |
| `lookZ` | `number` | `2` |  | Look Z: In front of it |
| `mode` | `select` | `listen` | `listen`, `talk`, `think` | Mode: How often it looks away: least when listening, most when thinking |
| `mood` | `select` | `neutral` | `neutral`, `happy`, `sad`, `angry`, `relaxed`, `surprised` | Mood: Neutral rests at a slight smile |
| `amount` | `slider` | `0.7` | 0 – 1, step 0.01 | Amount |

---

## Avatar

A character from a VRM, GLB or FBX file, ready to pose and animate, with its expressions

### Info

Loads a character from a file in your library or a URL: VRM (VRoid and most VTuber avatars), GLB or glTF (Blender and most 3D tools) or FBX (Mixamo). Every character is brought to the same standing pose and size, facing the camera with its feet on the floor, so the other Characters nodes work on any of them. Wire Object into Scene 3D. Expression sets a face (happy, sad, surprised, a mouth shape…) with Amount; Hide parts takes off glasses, a hat or anything the Parts output lists. A VRM file says who made it and whether it may be shared: the node shows it.

**Tips:**
- To try it, pick a sample in Model file: the pink and black robot (with 21 moves for Motion), Moheeb (LATCH's maker) or Boxy, a small VRM with a Hat part and happy, aa and blink expressions.
- VRoid Hub and VRoid Studio give free VRM characters; check each one's licence before using it in public.
- A camera at height 1.4 looking at 1.3 frames a face; at 1 looking at 0.9, the whole body.
- A Motion node after it plays the clips in its file, or any BVH, VMD, VRMA, FBX or GLB motion: try /samples/wave.bvh.
- For blinking, breathing and looking around without wiring anything, put an Alive after it; Lip Sync moves the mouth with a voice.

**Works well with:** [Motion](#motion), [Alive](#alive), [Lip Sync](#lip-sync), [Look At](#look-at), [Reach](#reach), [Scene 3D](./3d.md#scene-3d)

| Property | Value |
|----------|-------|
| **ID** | `avatar` |
| **Icon** | `person-standing` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | avatar, character, vrm, vroid, mixamo, humanoid, person, model, glb, fbx, expression, face, puppet, vtuber, 3d |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: Overrides the file and the URL control |
| `expression` | `string` | Expression: An expression name (happy, sad, aa, blink…); overrides the control |
| `amount` | `number` | Amount: How strong the expression is, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Object: The character: on to Scene 3D, a Clip Player or a Transform 3D |
| `ready` | `boolean` | Ready |
| `status` | `string` | Status: The format and rig, Loading…, or what went wrong |
| `licence` | `string` | Licence: What a VRM file says about using and sharing it |
| `warnings` | `string` | Warnings |
| `clips` | `array` | Clips: The animations in the file (a Motion node plays them) |
| `parts` | `array` | Parts: Its wardrobe parts (hair, top, shoes…), by name |
| `expressions` | `array` | Expressions: The expressions it can show (happy, aa, blink…), by name: for Speech Actions |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | File: A .vrm, .glb or .fbx from your library, or a sample |
| `url` | `text` | `""` |  | or URL: A model on the web (used instead of the file) |
| `expression` | `select` | `neutral` | `neutral`, `happy`, `angry`, `sad`, `relaxed`, `surprised`, `blink`, `aa`, … (12) | Expression |
| `amount` | `slider` | `1` | 0 – 1, step 0.01 | Amount |
| `hide` | `text` | `""` |  | Hide Parts: Part names to hide, separated by commas (the Parts output lists them) |

---

## Body → Avatar

A tracked body moves an avatar: torso, head, arms and legs from Pose

### Info

Moves an avatar with your body from a webcam: wire a Webcam into Pose, its World Landmarks in here, and an Avatar into Avatar. Your torso, head, arms and legs drive its skeleton; Mirror makes it move like your reflection. What the camera can't see (your legs at a desk) stays as it is, and when you step away it eases back to rest.

**Tips:**
- Put it right after the Avatar. Alive after it (Arms down off) adds breathing and blinking; Face → Avatar adds your expressions.
- With Face → Avatar too, turn Head off here and let the face turn the head: it reads the head more finely.
- Raise Min visibility if limbs flicker when you're half out of frame; raise Smoothing for steadier movement.

**Works well with:** [Pose Estimation](./ai.md#pose-estimation), [Avatar](#avatar), [Face → Avatar](#face--avatar), [Alive](#alive), [Webcam](./inputs.md#webcam)

| Property | Value |
|----------|-------|
| **ID** | `avatar-pose` |
| **Icon** | `person-standing` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | body tracking, pose, mocap, motion capture, vtuber, puppet, avatar, character, mediapipe, skeleton, mirror |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar |
| `worldLandmarks` | `data` | World Landmarks: From Pose |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar, posed: on to Alive, Face → Avatar or Scene 3D |
| `detected` | `boolean` | Tracking: A body is being followed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mirror` | `toggle` | `true` |  | Mirror: Move like your reflection: turn off if it lifts the wrong arm |
| `torso` | `toggle` | `true` |  | Torso |
| `head` | `toggle` | `true` |  | Head: Turn off when a Face → Avatar after it turns the head |
| `arms` | `toggle` | `true` |  | Arms |
| `legs` | `toggle` | `true` |  | Legs: Legs out of view (sitting at a desk) stay as they are either way |
| `lean` | `toggle` | `false` |  | Lean: Lean toward and away from the camera as tracked. Off keeps the body upright: depth from a webcam reads an upright person as leaning far forward. With your hips out of view, Off also straightens a neck bent toward the desk |
| `minVisibility` | `slider` | `0.5` | 0 – 1, step 0.05 | Min Visibility: How sure Pose must be of a point before it moves a bone |
| `smoothing` | `slider` | `0.5` | 0 – 0.95, step 0.05 | Smoothing: Steadier but slower: 0 follows every jitter |

---

## Character Chat

Chat with a character from a Character Card (JSON or PNG): its persona, greeting and lorebook, on the LLM engines

### Info

A conversation with a character from a Character Card: the JSON or PNG files character apps share (V1, V2 and V3). The card's description, personality, scenario and example lines make the system prompt; its greeting is the first line; {{char}} and {{user}} are filled in; lorebook entries come in when the chat mentions their keys. Replies run on the same engines as the LLM node, and the whole conversation is kept, so the character remembers what was said until Reset or Stop. With Remember on it also keeps each exchange on this computer and, when you say something, brings back up to three that fit into the conversation, after Reset, Stop or a reload. Wire Speech Actions' Prompt into Actions, and Text and Done into Speech Actions, for a character that acts as it speaks.

**Tips:**
- To try it, pick the Boxy sample card and press Send with a message.
- For a spoken conversation: Speech to Text's Transcribed Text into Message, and through a Changed node into Send.
- Reply and History keep the tags; Speech Actions takes them out before the voice.
- Cards from the web are read, never run: their regex lorebook keys run on a matcher that cannot hang the page.
- Long conversations send the newest turns that fit; the greeting and the card are always sent. On this GPU a model holds 4,096 tokens (TinyLlama 2,048) for the card, the conversation and the reply together, so a long card or a high Max Tokens leaves less of the conversation.
- Remember recalls by words, and by meaning too while all-MiniLM-L6-v2 (Text Embed's model) is loaded in the AI Model Manager. Messages under three words aren't kept.
- What it remembers is kept per node and per card, only on this computer (a flow played from a link keeps its own, and so does one played natively or exported), and goes with the flow when you delete it; Forget deletes it now. It never leaves the computer except as part of a message sent to your endpoint. One tab or window at a time has it: in a second one on the same flow, Remember pauses until the first lets go.

**Works well with:** [Speech Actions](#speech-actions), [Text to Speech](./ai.md#text-to-speech), [Speech to Text](./ai.md#speech-to-text), [Avatar](#avatar), [LLM (Streaming)](./ai.md#llm-streaming)

| Property | Value |
|----------|-------|
| **ID** | `character-chat` |
| **Icon** | `message-circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | character, card, persona, chat, roleplay, lorebook, chara, tavern, llm, avatar, companion |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `message` | `string` | Message: What you say (Speech to Text's Text, or a text field); sent on Send |
| `send` | `trigger` | Send: Sends the message. A reply still being written ends where it is |
| `stop` | `trigger` | Stop: Stops the reply; what it had written stays in the conversation |
| `reset` | `trigger` | Reset: Starts the conversation over from the greeting (what it remembers stays) |
| `forget` | `trigger` | Forget: Deletes what this character remembers from earlier conversations |
| `actions` | `string` | Actions: Speech Actions' Prompt: the tags the character may use, added to its system prompt |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `reply` | `string` | Reply: The last whole reply, with its tags |
| `text` | `string` | Text: The reply as it's written (the last whole one between replies): to Speech Actions' Reply |
| `name` | `string` | Name: The character's name |
| `generating` | `boolean` | Generating |
| `done` | `trigger` | Done: Fires when a reply is whole, and when the greeting arrives: to Speech Actions' Done |
| `history` | `array` | History: The conversation, from the greeting: role and content per line |
| `recalled` | `array` | Recalled: With Remember on: what the character remembered for the last message |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `engine` | `select` | `gpu` | `gpu`, `chrome`, `endpoint` | Engine: This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab |
| `endpoint` | `connection` | `""` |  | Endpoint Shown when `engine` is `endpoint`. |
| `model` | `select` | `Llama-3.2-1B-Instruct-q4f16_1-MLC` | `Llama-3.2-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, `Qwen3-0.6B-q4f16_1-MLC`, `Qwen3.5-0.8B-q4f32_1-MLC`, `SmolLM2-360M-Instruct-q4f16_1-MLC`, `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC`, `OLMo-2-0425-1B-Instruct-q4f16_1-MLC`, `Qwen2.5-1.5B-Instruct-q4f16_1-MLC`, … (29) | Model Shown when `engine` is `gpu`. |
| `file` | `asset-picker` | — |  | Card: A Character Card (.json or .png) from your library, or a sample |
| `url` | `text` | `""` |  | or URL: A card on the web (used instead of the file) |
| `user` | `text` | `User` |  | Your Name: Who the character talks to: {{user}} in the card |
| `remember` | `toggle` | `false` |  | Remember: Keeps what was said, on this computer, and brings it back in later conversations: after Reset, Stop or a reload |
| `message` | `text` | `""` |  | Message |
| `maxTokens` | `number` | `256` | 16 – 4096 | Max Tokens |
| `temperature` | `slider` | `0.8` | 0 – 2, step 0.1 | Temperature |

---

## Face → Avatar

A tracked face drives an avatar: its expressions, blinks, mouth and head turn

### Info

Puppets an avatar with your face, VTuber style. Wire a Webcam into Face Mesh, its Blendshapes and Head Rotation into this, and an Avatar into Avatar. Your smile, frown, raised brows, blinks, winks and mouth shapes become the avatar's expressions, and your head turns its head. Mirror makes it move like your reflection. Perfect Sync drives avatars that carry all 52 ARKit face shapes one by one, for the finest detail. Smoothing steadies the tracking; when your face leaves the camera, it eases back to rest.

**Tips:**
- While it follows your face it owns the avatar's face: Alive's mood and blink and the Avatar's Expression come back when you leave the camera.
- Lip Sync after it moves the mouth with your voice instead, which reads better than a camera at a distance.
- If the avatar turns or winks the opposite way, toggle Mirror; if it nods the wrong way, Flip up/down.

**Works well with:** [Face Mesh](./ai.md#face-mesh), [Avatar](#avatar), [Alive](#alive), [Lip Sync](#lip-sync), [Webcam](./inputs.md#webcam)

| Property | Value |
|----------|-------|
| **ID** | `avatar-face` |
| **Icon** | `smile` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | face tracking, vtuber, avatar, puppet, blendshapes, arkit, perfect sync, expressions, head tracking, mirror, character, mediapipe |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar (or Alive) |
| `blendshapes` | `data` | Blendshapes: From Face Mesh |
| `headRotation` | `data` | Head Rotation: From Face Mesh |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar: on to Scene 3D |
| `detected` | `boolean` | Tracking: A face is being followed |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `face` | `toggle` | `true` |  | Expressions: Smiles, brows, blinks, mouth and eyes |
| `perfectSync` | `toggle` | `false` |  | Perfect Sync: For avatars with all 52 ARKit shapes: drive them one by one instead of the VRM expressions |
| `head` | `toggle` | `true` |  | Head Turn |
| `turn` | `slider` | `1` | 0 – 1.5, step 0.05 | Turn Amount: How far the head follows yours |
| `mirror` | `toggle` | `true` |  | Mirror: Move like your reflection: turn off if it turns and winks the other way |
| `flipPitch` | `toggle` | `false` |  | Flip Up/down: If it looks up when you look down |
| `smoothing` | `slider` | `0.5` | 0 – 0.95, step 0.05 | Smoothing: Steadier but slower: 0 follows every jitter |

---

## Lip Sync

Moves an avatar's mouth with a voice: the exact mouth of a bellows voice, or any sound by its level

### Info

Makes an avatar talk or sing. Wire the avatar into Avatar and a sound into Voice. A bellows voice (Speak, Singer, Vocal Keys, Beatbox) gives the exact mouth it is sounding, jaw, lips and tongue; any other sound (a microphone, a music file, text to speech) moves the mouth by its loudness and vowel colour, with Sensitivity for quiet sources. The mouth shapes are the five every VRM has (aa, ih, ou, ee, oh); other avatars map them.

**Tips:**
- Speak → Lip Sync for a talking head: the mouth matches every word, because it reads the voice itself.
- The Voice wire only listens: send the voice to an Audio Output too to hear it.
- Open and Vowel are outputs: light a mouth LED or drive a shader with them.
- Works with Alive: its face keeps the mood while Lip Sync moves the mouth. Between words Lip Sync lets go of the mouth, so a Face → Avatar or the Avatar's Expression shows.
- Text to Speech's system voice can't be heard by the page: wire the text it says into Text, and its Spoken and Speaking, and the mouth shapes each word as the voice reaches it.

**Works well with:** [Avatar](#avatar), [Alive](#alive), [Bellows Speak](./audio.md#bellows-speak), [Bellows Singer](./audio.md#bellows-singer), [Audio Input](./inputs.md#audio-input), [Text to Speech](./ai.md#text-to-speech), [Speech Actions](#speech-actions)

| Property | Value |
|----------|-------|
| **ID** | `lip-sync` |
| **Icon** | `mic-vocal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | lip sync, lipsync, mouth, visemes, talking, speech, avatar, character, vtuber, puppet, voice |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar (or Alive) |
| `audio` | `audio` | Voice: Speak, Singer, Vocal Keys or Beatbox for an exact mouth; any audio by its level |
| `strength` | `number` | Strength: Overrides the control, 0–1 |
| `text` | `string` | Text: What a voice Lip Sync can't hear is saying (the system voice): Speech Actions' Say, or Text to Speech's text. With Spoken and Speaking |
| `spoken` | `number` | Spoken: Text to Speech's Spoken: each word's mouth as the voice reaches it. Needs Speaking |
| `speaking` | `boolean` | Speaking: Text to Speech's Speaking: when the voice starts and stops. Needs Spoken |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar: on to Scene 3D |
| `open` | `number` | Open: How open the mouth is, 0–1 |
| `vowel` | `string` | Vowel: The strongest mouth shape now: aa, ih, ou, ee, oh, or empty when closed |
| `source` | `string` | Source: voice (a bellows voice's own mouth), level (read from the sound), words (from Text and Spoken) or silent |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `strength` | `slider` | `1` | 0 – 1, step 0.01 | Strength: How far the mouth moves |
| `mode` | `select` | `auto` | `auto`, `level` | Read: Auto follows a bellows voice's mouth when the audio is one, and the level otherwise |
| `sensitivity` | `slider` | `4` | 0.5 – 20, step 0.1 | Sensitivity: Level mode: how much a quiet sound opens the mouth |

---

## Live2D

A Live2D character (the 2D models VTubers use), moved by your face, voice and words

### Info

Draws a Live2D Cubism character, the 2D models most VTubers use, as a texture with a transparent background: wire Texture into Main Output, or a Blend over a background. It breathes, blinks and plays its Idle motions by itself. Wire Face Mesh's Head Rotation and Blendshapes and it turns, blinks, raises its brows and talks with your face, and Pose's World Landmarks into Pose to move its arms (on models whose arms LATCH knows, such as Live2D's Natori); Lip Sync's Open moves its mouth with a voice; Speech Actions picks its expressions and motions from what a character says. Load a model as a .zip of the folder Cubism exports for the web, or by the URL of its .model3.json.

**Tips:**
- Live2D's free sample models (Hiyori, Mao, Natori and others) come with the Cubism SDK for Web; their licence is Live2D's Free Material License, so check it before using one in public. The Live2D examples load Natori from Live2D's GitHub.
- Wire Expressions and Motions into Speech Actions, so a language model uses only what this character can do.
- Params moves anything the model has, by the ids the Parameters output lists: { "ParamCheek": 1 } blushes on most models.
- Models made from Live2D's template share parameter ids (ParamAngleX, ParamEyeLOpen, ParamMouthOpenY…), which is how tracking finds them; a model with its own ids moves only through Params.
- It draws at Width × Height (1280 × 720, as the generators) into its own WebGL canvas: give it the size of the background it goes over, or it is stretched to fit, and lower both on a slow machine.
- A 2D character's arms move only across the picture, and only as far as they're drawn: Natori's swing about 45° out and fold in to his chest. Arms reaching toward the camera draw swung in front of him, and a hand raised above your shoulder shows a raised hand he's drawn with.

**Works well with:** [Face Mesh](./ai.md#face-mesh), [Lip Sync](#lip-sync), [Speech Actions](#speech-actions), [Blend](./visual.md#blend), [Main Output](./outputs.md#main-output), [Webcam](./inputs.md#webcam)

| Property | Value |
|----------|-------|
| **ID** | `live2d` |
| **Icon** | `smile` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | live2d, cubism, vtuber, avatar, character, 2d, puppet, face tracking, lip sync, expressions, anime, moc3 |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: A .model3.json (its files beside it) or a .zip; overrides the file and the URL control |
| `expression` | `string` | Expression: One of its expressions, by name (the Expressions output lists them); empty or neutral clears it |
| `amount` | `number` | Amount: Below 0.1 the expression is cleared (Speech Actions sends one with each mood) |
| `motion` | `string` | Motion: A motion, or a group to play any of (the Motions output lists them) |
| `play` | `trigger` | Play: Plays Motion once |
| `mouth` | `number` | Mouth: How open, 0–1: Lip Sync's Open |
| `lookX` | `number` | Look X: Where it looks, −1 (left) to 1 (right) |
| `lookY` | `number` | Look Y: −1 (down) to 1 (up) |
| `headRotation` | `data` | Head Rotation: From Face Mesh |
| `blendshapes` | `data` | Blendshapes: From Face Mesh: eyes, brows and mouth |
| `pose` | `data` | Pose: From Pose's World Landmarks: moves the arms of models whose arms LATCH knows (Live2D's Natori); for others, set their own arm parameters with Params |
| `params` | `data` | Params: Any of its parameters by id, e.g. { "ParamCheek": 1 } (the Parameters output lists them) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture: The character on a transparent background |
| `ready` | `boolean` | Ready |
| `status` | `string` | Status: Its name and what it has, Loading…, or what went wrong |
| `expressions` | `array` | Expressions: Its expressions, by name: for Speech Actions |
| `motions` | `array` | Motions: Its motions, by name: for Speech Actions |
| `parameters` | `array` | Parameters: Its parameter ids, for Params |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | File: A .zip of the model folder Cubism exports (with its .model3.json) |
| `url` | `text` | `""` |  | or URL: A model on the web: its .model3.json, or a .zip |
| `expression` | `text` | `""` |  | Expression |
| `amount` | `slider` | `1` | 0 – 1, step 0.01 | Amount |
| `motion` | `text` | `""` |  | Motion |
| `idle` | `toggle` | `true` |  | Idle Motion: Plays its Idle motions when nothing else is playing |
| `blink` | `toggle` | `true` |  | Blink: Blinks by itself (off while Blendshapes move the eyes) |
| `breath` | `toggle` | `true` |  | Breathe |
| `mirror` | `toggle` | `true` |  | Mirror: Move like your reflection: turn off if it turns and winks the other way |
| `smoothing` | `slider` | `0.5` | 0 – 0.95, step 0.05 | Smoothing |
| `zoom` | `slider` | `1` | 0.25 – 4, step 0.05 | Zoom |
| `x` | `slider` | `0` | -1 – 1, step 0.01 | X: Moves it sideways (1 is half the frame at Zoom 1); Zoom keeps the same part in the middle |
| `y` | `slider` | `0` | -1 – 1, step 0.01 | Y: Moves it up and down: about −0.7 frames the face of a full-length model |
| `width` | `number` | `1280` | 128 – 4096, step 1 | Width (px): Match the background it goes over |
| `height` | `number` | `720` | 128 – 4096, step 1 | Height (px) |

---

## Look At

Turns an object, or an avatar's head, toward a point or another object

### Info

Turns something toward a point or another object, every frame. A 3D model, a light or a camera turns its front toward it; an avatar turns its head, shared between chest, neck and head and never further than a person can turn, and Behind says when the point has gone behind it. Give the point with X/Y/Z in scene metres, or wire an object into Target to follow it.

**Tips:**
- Wire a moving object (a Particles emitter, a ball from Physics) into Target to follow it.
- Use Alive's own Look for an avatar that looks around by itself; Look At is for one that tracks something exactly.
- Amount from an Envelope eases a turn in and out.

**Works well with:** [Avatar](#avatar), [Alive](#alive), [Transform 3D](./3d.md#transform-3d), [Scene 3D](./3d.md#scene-3d), [Spot Light](./3d.md#spot-light)

| Property | Value |
|----------|-------|
| **ID** | `look-at` |
| **Icon** | `scan-eye` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | look at, aim, face, turn, track, follow, head, gaze, avatar, character, orient, point at |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Object: What turns: any 3D object, or an avatar (its head turns) |
| `target` | `object3d` | Target: Look at this object (instead of X/Y/Z) |
| `x` | `number` | X |
| `y` | `number` | Y |
| `z` | `number` | Z |
| `amount` | `number` | Amount: Overrides the control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Object: The same object, turned: on to Scene 3D |
| `yaw` | `number` | Yaw: Radians to the left (+) or right (−) |
| `pitch` | `number` | Pitch: Radians up (+) or down (−) |
| `behind` | `boolean` | Behind: The point is behind the avatar: past where a head can turn |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `x` | `number` | `0` |  | X: The point to look at, in the scene (metres) |
| `y` | `number` | `1.5` |  | Y |
| `z` | `number` | `3` |  | Z |
| `amount` | `slider` | `1` | 0 – 1, step 0.01 | Amount: How far it turns: 0 not at all, 1 all the way |

---

## Motion

Plays motion on an avatar: a BVH, VMD, VRMA, FBX or GLB animation, or the avatar's own clips

### Info

Makes an avatar move: plays a motion file on it, whatever skeleton the motion was made for. BVH (motion capture), VMD (MikuMikuDance dances), VRMA (VRM animation), and FBX or GLB animations (Mixamo and the like) all work; with no file it plays the clips that came in the avatar's own file. Clip picks one by name or number, Speed and Loop as on Clip Player, and changing clip crossfades. A gesture plays once over the clip and blends back to it, so an idle keeps going under a wave. Travel lets a walk walk away; off, it stays on its spot.

**Tips:**
- To try it, pick the Wave sample in File, or put the Robot sample in Avatar and leave File empty: it has 21 moves of its own (Clip: Dance, Walk, Idle…).
- Put Alive after it with Arms down off: the motion keeps the arms, Alive adds breathing, blinking and looking around.
- A Switch or a Cue List into Clip changes dances on cue, blended by Crossfade.
- For a character that gestures as it talks: an idle clip in Clip, and Speech Actions' Gesture and Play Gesture into Gesture and Play Gesture.
- Mixamo: download the animation as FBX ("without skin" is enough) and drop it in your library.

**Works well with:** [Avatar](#avatar), [Alive](#alive), [Look At](#look-at), [Cue List](./timing.md#cue-list), [Scene 3D](./3d.md#scene-3d)

| Property | Value |
|----------|-------|
| **ID** | `avatar-motion` |
| **Icon** | `footprints` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | motion, animation, mocap, motion capture, bvh, vmd, mmd, vrma, mixamo, fbx, dance, retarget, clip, avatar, character |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar |
| `play` | `trigger` | Play: From the start |
| `stop` | `trigger` | Stop |
| `clip` | `any` | Clip: A clip's name or number; overrides the Clip control |
| `speed` | `number` | Speed: Overrides the Speed control |
| `url` | `string` | URL: Overrides the file and the URL control |
| `gesture` | `any` | Gesture: A clip to play once over Clip, then back to it: a name or number (Speech Actions' Gesture) |
| `playGesture` | `trigger` | Play Gesture: Plays Gesture (Speech Actions' Play Gesture) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar, moving: on to Alive, Look At or Scene 3D |
| `time` | `number` | Time: Seconds into the clip |
| `duration` | `number` | Duration |
| `done` | `trigger` | Done: Fires when a clip that doesn't loop reaches its end |
| `playing` | `boolean` | Playing |
| `gesturing` | `boolean` | Gesturing: A gesture is playing over the clip |
| `clipName` | `string` | Clip Name |
| `clips` | `array` | Clips: Every clip in the file |
| `status` | `string` | Status |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Motion File: A .bvh, .vmd, .vrma, .fbx or .glb from your library; empty plays the avatar's own clips |
| `url` | `text` | `""` |  | or URL |
| `clip` | `text` | `""` |  | Clip: A clip's name or number (0 is the first); empty plays the first |
| `speed` | `number` | `1` | -4 – 4, step 0.05 | Speed: 1 is as made; negative plays backwards |
| `loop` | `toggle` | `true` |  | Loop |
| `autoPlay` | `toggle` | `true` |  | Play on Start: Play as soon as the file has loaded or the clip changes; off waits for Play |
| `fade` | `number` | `0.3` | 0 – 5, step 0.05 | Crossfade (s): Blend time when the clip changes |
| `travel` | `toggle` | `false` |  | Travel: Let the hips move across the floor as in the file; off keeps it on its spot |
| `gesture` | `text` | `""` |  | Gesture: A clip to play once over Clip, blending in and back out over Crossfade (Play Gesture plays it) |

---

## Reach

An avatar's arm reaches for a point or an object

### Info

Makes an avatar reach out with one arm: for a point given in metres from its feet (X sideways, its left being +X; Y up; Z in front), or for an object wired into Target, which it follows. The elbow bends down and back as a person's does. Weight blends from the arm's pose to the reach, so an Envelope into Weight makes a reach ease in and out. Reached is false when the point is too far for the arm.

**Tips:**
- A Mouse 3D or hand-tracking point into X/Y/Z makes the avatar reach where you point.
- Two Reach nodes, one per arm, for both hands.
- Put Reach last in the chain, after Alive and Look At: anything that turns the chest after it moves the hand off the point.

**Works well with:** [Avatar](#avatar), [Alive](#alive), [Look At](#look-at), [Envelope (ADSR)](./audio.md#envelope-adsr), [Scene 3D](./3d.md#scene-3d)

| Property | Value |
|----------|-------|
| **ID** | `reach` |
| **Icon** | `hand` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | reach, ik, inverse kinematics, arm, hand, grab, point, touch, avatar, character, wave |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: From an Avatar (or Alive) |
| `target` | `object3d` | Target: Reach for this object (instead of X/Y/Z) |
| `x` | `number` | X |
| `y` | `number` | Y |
| `z` | `number` | Z |
| `weight` | `number` | Weight: Overrides the control, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Avatar: The same avatar: on to Scene 3D |
| `reached` | `boolean` | Reached: The hand gets there (false when it is out of reach) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `arm` | `select` | `right` | `right`, `left` | Arm |
| `x` | `number` | `-0.25` |  | X: Where to reach, in metres from its feet: sideways (its left is +X) |
| `y` | `number` | `1.3` |  | Y: Height |
| `z` | `number` | `0.4` |  | Z: In front of it |
| `weight` | `slider` | `1` | 0 – 1, step 0.01 | Weight: How far it goes from its pose to the reach |

---

## Speech Actions

A character acts as it speaks: tags in a reply ([happy] Hello! *waves*) become moods, gestures and postures that fire as the voice reaches them

### Info

Lets a character act while it speaks. A language model writes tags in its reply, like [happy] Hello! *waves*; Speech Actions takes them out, so Say holds only what to say, and fires each one as the voice reaches it: a mood for the face, a gesture to play once, or a posture to hold. The tags are limited to what this avatar can do: wire the Avatar's Expressions and Clips, and Prompt lists them for the LLM's system prompt, so it uses only those. Tags it can't match are dropped, as stage directions.

**Tips:**
- Chain: LLM Text → Reply, LLM Done → Done; Say → Text to Speech's Text, Ready → its Speak; its Spoken → Spoken.
- Mood and Amount → Alive's Mood and Amount; Gesture and Play Gesture → Motion's Gesture and Play Gesture, which play it over the idle clip and blend back.
- Add Prompt to the LLM's system prompt (a Template node), so it knows which tags it may use.
- Keep the reply with its tags in the chat history, so the model keeps tagging.
- Without Spoken wired, cues fire as the text arrives, not as it is said.

**Works well with:** [LLM (Streaming)](./ai.md#llm-streaming), [Text to Speech](./ai.md#text-to-speech), [Avatar](#avatar), [Alive](#alive), [Motion](#motion), [Template](./code.md#template)

| Property | Value |
|----------|-------|
| **ID** | `speech-actions` |
| **Icon** | `theater` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | speech, actions, tags, emotes, mood, gesture, posture, avatar, character, llm, act, expressions |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `text` | `string` | Reply: The reply with its tags, whole or still streaming (an LLM's Text) |
| `done` | `trigger` | Done: The reply is complete: wire the LLM's Done. Without it, each new text is a whole reply |
| `spoken` | `number` | Spoken: From Text to Speech's Spoken: each cue fires as the voice reaches it. Without it, cues fire as the text arrives |
| `expressions` | `array` | Expressions: The Avatar's Expressions: the moods it can show. Without them: happy, sad, angry, relaxed and surprised |
| `clips` | `array` | Clips: The Avatar's or Motion's Clips: its gestures and postures |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `say` | `string` | Say: The reply without its tags: to Text to Speech's Text |
| `ready` | `trigger` | Ready: Fires when the whole reply is in Say: to Text to Speech's Speak |
| `mood` | `string` | Mood: The mood now (neutral when none): to Alive's Mood or the Avatar's Expression |
| `amount` | `number` | Amount: How strong the mood is, 0–1; it fades after a while |
| `gesture` | `string` | Gesture: The clip to play (its name without Clips): to Motion's Gesture |
| `gestureFired` | `trigger` | Play Gesture: Fires as the voice reaches a gesture: to Motion's Play Gesture |
| `posture` | `string` | Posture: The posture held now (its clip with Clips wired), empty when none |
| `cues` | `array` | Cues: This reply's cues: kind, name and where in Say |
| `prompt` | `string` | Prompt: Lines for the LLM's system prompt: the tags it may use |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `tags` | `tags`, `hybrid` | Mode: Tags only, or also moods and gestures found in what is said (no model: by its words) |

---
<!-- END GENERATED NODES -->
