# Changelog

## 1.22.2: Exported apps draw while they look

- **Exported apps and native play don't slow down to look at the camera.** Pose, Face Mesh, Hand Tracking, Gestures and
  Object Detection look on a thread of their own, as they do in the browser, and their models load there too. Merry Main
  Street, following up to four people on a busy Mac, went from about 18 frames a second to 47. Export the flow again to
  have it.

## 1.22.1: Pose follows several people in exported apps

- **Pose follows several people in exported apps and native play.** With Max People above 1, the Pose node looked at a
  camera or a shared screen once and never again, so a flow like Merry Main Street didn't react to anyone. The
  browser was never affected. Export the flow again to have the fix.
- **The tutorials go in smaller steps**, with a picture at nearly every one. Two are new: *Make it move*, which says what
  an LFO is and puts one to work, and *Your first sound*. Their finished flows are in the examples.
- **[Words you'll meet](https://latch.design/docs/guide/words)** explains LATCH's words in plain English.

## 1.22.0: Exported Mac apps open on any Mac

- **Mac apps you export are signed and notarized.** They open like any app from the web, with no trip to System
  Settings. It's one file, from the desktop app or the browser.
- **An exported Mac app asks once before it plays** on a computer that hasn't seen the show, and names the devices
  it uses. The Mac that made it isn't asked.
- **Twelve tutorials for beginners**, step by step with pictures, at
  [latch.design/docs/tutorials](https://latch.design/docs/tutorials/): a glitch mirror, visuals that move to music,
  painting in the air, a synth, a beat, 3D in four parts, and CLASP between two screens, video included. Each one's
  finished flow is in the examples, under **Tutorials**.
- **The docs are at the top of Help**, and start with learning, then guides, explanations and reference. They're
  light unless you choose dark, and a picture opens large when you click it.
- **A link can open an example**: `latch.design/?example=` and its id.
- **CLASP Video Send works again at Medium and High quality.** Chrome had begun to refuse the way it asked for
  those sizes, and the node kept starting over without saying so. When a browser can't encode the video, the node
  now says that, and waits before it tries again.
- **CLASP Video plays again after Stop.** Video Send saved the address it had made up in its own Stream Address, so
  from the second Play on, or in another Room, nobody in the room could find its video. It makes a new one each time
  now, and one you type names it in the room. The old address of a stopped sender is taken off the relay, and a
  receiver with no picture moves to a sender that announces itself.
- **Hand Tracking, Gestures and Face Mesh draw what they find again.** Their skeletons and points had gone missing
  from the nodes' own previews, though the values they send were right.

## 1.21.1: Export App in the browser

- **Export App works in the browser.** Make a flow an app for a Mac, Windows or Linux, whichever you're on. It
  downloads LATCH's player the first time, and your flow isn't uploaded.
- **Exported apps on Windows and Linux can use the camera.** One whose flow had a Webcam went without the part
  that films there.
- **Share, at the right of the flow tabs, has every way to export a flow**: a file, its JSON, a player link, a player
  file, and an app of its own. They were only in a right-click before.
- **Export App says what it needs** when it can't make one, such as a Main Output in the flow. It used to be
  missing from the menu, with no word of why.

## 1.21.0: A Rust core, flows as apps of their own, and your phone as a remote

- **Flows run on a Rust core**, in the browser too, and all 411 nodes are on it. Any node can run in TypeScript
  instead (**Runs in** in Properties), and nodes you write in either language work beside them.
- **Export App:** right-click a flow's tab in the desktop app to make it a program of its own, for a gallery
  computer or a friend. There's no editor, and nothing else to install.
- **Exported apps have LATCH's icon on Windows**, and in the taskbar on Linux.
- **Play a flow natively** from the desktop app (the button beside Stop), or let kiosk mode do it. A Store's
  values and what a character remembers are kept from one time to the next, exported apps included.
- **All of LATCH's examples play natively**, with the OpenCV nodes, the avatars that come with LATCH, moving
  models' shadows, and code that uses 3D objects or draws a scene's background. So do the avatars people make:
  toon (MToon) materials with their outlines, swaying hair with its colliders, and eyes that look, in
  VRM 1.0 files and the older 0.x ones.
- **Your own nodes, in the browser too.** **Custom nodes…** in the sidebar takes a folder or a zip with a node
  in JavaScript, TypeScript or Rust. You see its code and what it uses before any of it runs. In Chrome and Edge,
  **Link a folder** reads a node you're writing again each time you save it, as the desktop app does.
- **New nodes: Syphon / Spout Out and Syphon / Spout In**, in the desktop app. Share a texture with Resolume, MadMapper,
  OBS, TouchDesigner and other apps on the same computer, or bring one of theirs into a flow: Syphon on a Mac, Spout on
  Windows. They work in flows played natively and in exported apps too.
- **Text to Speech speaks with Zonos3 mini**, a third voice beside the system's and Kokoro: 27 voices, 44 languages
  and six moods, starting to speak in a fraction of a second. It runs on your graphics card and needs WebGPU in a
  browser. The first time, it downloads its model (0.9 GB; 1.2 GB natively).
- **New node: Clone Voice.** Give it a recording of someone speaking, up to a minute, and Zonos3 mini speaks in their
  voice. It does nothing until you turn on **They Agreed to This**. The voice stays on your computer among the flow's
  stored values: it isn't in the flow's file when you share it, and it goes when you delete the flow.
- **Text to Speech's Kokoro voices play natively**, and in apps you export. Press **Allow Kokoro…** once more to
  agree to it there: like the browser, the native player fetches the voice and its GPL part the first time.
- **MediaPipe's usage reports to Google are off.** It finds hands, faces and poses, and reported how it was used once
  a minute (never what it saw). LATCH's copy no longer does. The app's font comes with LATCH too, instead of from
  Google each visit, so it looks right offline.
- **Models packed with meshopt open** (glTF and GLB, as gltfpack and glTF Transform make them), in the app and
  natively. 3D Model used to say it had no decoder.
- **Models packed with Draco open too**, in the app and natively. It was the other way files are made small, and 3D
  Model, Avatar and Motion refused them. The browser fetches the decoder the first time it needs it.
- **One model that can't be drawn no longer stops the whole flow's engine.** Render 3D shows the error, and everything
  else carries on where it was. (Its error used to end the Rust core, and the flow started over in TypeScript.)
- **Models that draw one mesh many times play natively** (glTF's GPU instancing: forests, crowds, bricks), with each
  copy's place, turn, size and colour. The native player used to refuse the file.
- **Models with glass, lacquer, velvet and lights play natively.** The native player used to refuse a whole glTF
  for one of these materials, or for a light in the file. The textures that
  shape these effects are drawn too, and glass that splits its colours.
- **OBJ, FBX and USD models play natively**, with their textures, skeletons, morph targets and animations.
- **Characters from Mixamo, Blender and the like play natively**, as GLB, glTF or FBX files, not only VRMs.
- **Motion plays every kind of motion file natively**: VMD, VRMA, FBX and GLB as well as BVH, and an avatar's own
  clips.
- **Avatar lists the expressions of a GLB or FBX character.** The `expressions` output was empty, so Speech
  Actions had no moods to offer.
- **Render 3D's Depth output works.** Turning on Include Depth blanked both of its outputs. Depth is a picture now, white
  at the camera and black at the new **Depth Range**, that any node can take.
- **See-through things look the same natively as in the app**: glass, glows, particles, points, splats and smooth edges.
  They came out brighter in the native player where they overlapped.
- **The native player doesn't stop for a new material.** The first time an avatar or a glass model appeared, everything
  froze for up to a second. It's prepared in the background now, and kept for the next run.
- **Location works natively on Windows and Linux**, as it did on a Mac. Windows has a switch for it in Settings. On Linux
  your desktop asks you; for a computer without one, see `latch` in `/etc/geoclue/geoclue.conf`.
- **Text to Speech speaks natively on Windows and Linux**, as it did on a Mac, with the system's own voices. Linux needs
  Speech Dispatcher and a voice for it, which most desktops have for their screen reader (`speech-dispatcher` and
  `speech-dispatcher-espeak-ng`).
- **Opening a model, a character or a motion file hardly stops the native player's picture.** Its pictures are decoded,
  its file read and a glTF's parts built in the background. A big model used to stop the show for 0.3 s.
- **Big flows play faster in the editor.** Zoomed out, the dashes that move along the wires took up to half the frame
  rate though each was too small to see. They hold still there now, and for anyone whose system asks for less motion.
- **Text Overlay, Tracking Overlay and Blob Tracker cost next to nothing over a shader or an effect.** Each used to read
  the whole picture back from the graphics card, 6 ms or more a frame. So did sending such a picture with CLASP Video Send.
- **The editor shows sooner.** It waits for a fifth less code (0.97 MB), with the 3D library following when it's needed.
  A first visit downloads more in all, about 4.5 MB where it was 2.8: the Rust core is 3.1 of it, and is kept afterwards.
- **Turning off the AI model cache works for text generation too.** Its models were kept in the browser either way.
- **A flow that draws on a canvas and has an output plays faster**: Cookie Clash went from 43 frames a second to 60.
- **Hands, faces, poses, gestures and objects are found beside the picture**, not in its way. Each look used to stop
  the browser's drawing for 10 to 20 ms, every frame. Now what's found comes a frame or two after the camera. The Audio
  Classifier listens there too.
- **Code that builds a 3D scene plays faster in the browser**: comparing the scene with the last frame's takes about a
  third as long.
- **Files over 10 MB open from a web address natively.** The native player gave up on a model, a character or an answer
  bigger than that with "Failed to fetch".
- **Shader's own vertex code plays natively.** A flow with any used to show an error in the native player instead of a
  picture.
- **Splats shine natively as they do in the app.** A scan's colours that change as you move around it are drawn.
- **Ambient Occlusion is drawn natively**, and Depth too.
- **Depth of Field focuses where you set it through an orthographic camera.** It took the distance for a perspective one's.
- **Audio Input hears the microphone you pick.** Source did nothing: every node had the system's own. Two nodes can
  hear two microphones now, and each is let go of when nothing hears it. It used to stay open after Stop, with the
  browser saying so.
- **Two Webcam nodes can show two cameras**, and picking another Device while the flow plays changes the picture. They
  all had whichever camera opened first, until Stop.
- **Device pickers name your cameras and microphones as soon as you allow one**, without a reload, and say so when the one
  you picked isn't there.
- **Audio Input's Beat fires.** The output was there, and nothing was ever sent to it.
- **Webcams work in the native player on Linux and Windows**, not only on a Mac. A camera or microphone is found by its
  name on another computer, and the flow plays on while the system asks whether it may use one.
- **A point cloud's own colours are drawn natively**, so a scan opened as a model looks as it does in the editor.
- **Bump maps, light maps and toon gradient maps are drawn natively**, and see-through surfaces with two sides are lit on both.
- **LATCH fits a phone better.** The starter flows scroll, where their heading and last button were out of reach. The
  status bar keeps to one line, and the AI models' switches and pickers have their full size. The agent button in the
  header can be seen again at any width.
- **LATCH has a docs site**, at latch.design/docs.
- **An HTTP connection has its own headers**, so an API key is typed once. It's sent only to that API's own
  address, and is hidden once saved, as is one in a request template.
- **The desktop app encrypts your connections' passwords and keys.** Those saved before are encrypted when it
  next starts. An older LATCH can't read them after that.
- **HTTP Request works on a connection that isn't set to connect when LATCH starts.** It did nothing, and
  showed why for one frame. The first request goes out at once, and an error stays until the next one.
  MQTT, WebSocket and AI Endpoint connections are connected by the node that uses them as well.
- **Test tries a connection as you've typed it**, and says what's wrong. It used to test the saved one, and
  said Connected for any HTTP address.
- **The code editors don't lose what you've written.** Closing with changes asks first. Escape and Cancel threw
  them away.
- **A Shader's color, vec2 and vec3 controls work.**
- **Graph plots every point it shows**, not only the first.
- **The debug panel's console says what an error is.** It showed `{}`.
- **The Workstation's tracks fill the node's width.**
- **A renamed node shows its name** on every kind of node, and double-clicking a title renames it. Port names
  no longer cover the code in Function and Audio Code.
- **A character with Remember on brings back up to three notes** for a message, as it said. It stopped at two.
- **Search finds what you typed.** It took the letters in any place: "lfo" found 137 nodes, "web socket" none.
- **Keys no longer act behind a dialog**, where Backspace deleted the selected node. ⌘S saves.
- **Pose Estimation follows several people.** Raise **Max People** (1 to 6) and the new **People**
  output lists everyone in view, each with a number that stays theirs while they move around;
  **Count** says how many there are. The other outputs follow one person, as before, and flows
  that leave Max People at 1 work as they did.
- **Four new example flows for a camera and a projector:** Merry Main Street (everyone becomes a
  gingerbread man on a snowy street that plays bells), Cookie Clash (a two-player game), Bubble
  Garden and Snow Angels.
- **One bad frame no longer stops a show.** If a frame can't be drawn, the flow, its output windows and the pictures on its
  nodes carry on with the next one. A single failure used to leave them standing still.
- **Big flows run faster in the editor.** Picture previews are shrunk on the GPU instead of being
  read back at full size, and a node's display wakes for that node only. Merry Main Street, 85
  nodes, went from 8 to 17 frames a second while following two people.
- **The desktop app comes with what it used to download:** ONNX Runtime, MediaPipe and its models,
  FFmpeg and the Emulator's cores, so those nodes work with no network from the first launch.
- **Play the Control Panel from a phone.** **Phone** on the panel's bar shows a code to scan; say yes to
  the phone and it has your sliders, pads and keys in its browser, from anywhere, with nothing to
  install. It never sees the rest of the flow, and what it sends is encrypted.
- **Numbers move under a finger.** On the Control Panel and in Properties, drag a number sideways to
  change it, as a mouse already could; tap it to type.
- **Map the whole Control Panel in one go.** Press **Map**, press a control, move a knob on your MIDI
  controller or press a key, and go on to the next.
- **A tile says what plays it.** A mapped tile shows its MIDI control or key beside its name; press that
  to change it.
- **The Connection Manager's CLASP Bridge download works.** It led to a page that had moved.
- **Tiles can be renamed with the mouse in Edit Layout.** The name's field was under the tile's cover, so
  only the Tab key reached it.
- **A Knob with its own Min and Max works on the Control Panel.** Turning it there set a value far
  outside its range; it now turns as it does on the node, and shows what the node gives.
- **Opening the desktop app twice shows the one that's open.** The second copy used to start with an
  empty library, since the first had it open. `--kiosk` with LATCH already open starts kiosk mode there.
- **Switching tabs no longer loses wires.** It happened between flows whose wires had the same ids,
  as in files written by a language model (`e1`, `e2`): going back to a flow found its wires gone,
  and the change was saved.
- **A flow file whose wires have no ids opens.** One written by hand or by a language model can leave them
  out or repeat them, and the canvas froze on the flow that was open before.

## 1.20.1: More printers, and a way to turn a print over

- **The MXW01 cat printer prints.** It speaks its own language, not the GB01's, which Thermal
  Printer now speaks when the name says MXW. (Darkness does nothing on it: no setting for it is
  known.)
- **The ORGBRO X3 prints over Nordic UART**, where it prints; it used to be sent its picture on
  FF00, which on the X3 only reports status.
- **Flip 180°** on Thermal Printer turns the print over, for a printer that prints upside down.
- Choosing LuckPrinter by hand points Thermal Printer at that printer's own service, and a
  printer with none of the known services is tried on whatever other one takes data.
- The printer chooser lists more printer names, and Pace changes without reconnecting.
- Sliders show the decimals their step has: a whole-number slider reads 50, not 50.00.
- **Six nodes no longer stop on an input of another type:** Feature Extraction, Sentiment
  Analysis and Text Transformation take a number as text; Object Set, Get and Has take a number
  path as an index; Color Ramp reads text or NaN as a number; Gamepad Visual ignores what isn't a
  controller, and no longer marks the Gamepad node's own output as connected.
- A Shadertoy-style shader (`mainImage`) compiles with the Shader node's Shadertoy switch off, as
  it was meant to; the text "void main" in `mainImage` made it look like a shader with its own main.

## 1.20.0: Thermal printers of every common kind, and a photo booth

- **Thermal Printer prints to the common Bluetooth thermal printers**, not only ESC/POS ones:
  cat printers (GB01, GT01, MX, YT), Phomemo M02/T02, YHK / WalkPrint, LuckPrinter rebrands like
  the ORGBRO X3 Print Pods, and ESC/POS BLE-serial printers. It finds whichever service the
  printer has and speaks the language its name and service give away; a printer calling itself
  "YHK D346" now prints. New **Printer**, **Darkness** and **Pace** controls override its guess,
  set how dark it prints, and slow the sending down if the bottom of a print breaks into noise.
  The node says which printer it found and how it's talking to it. A printer paired with an
  earlier version may need pairing again, so the browser lets LATCH use its service.
- **Thermal Photo Booth**, a new example: press Space (or Take a photo) and the screen counts
  down 3, 2, 1, then a high-contrast photo with a caption, the date and its number prints while
  the screen shows it. Pop Main Output out onto a monitor for an event.
- **Snap and Print**, the simplest version: a Take a photo trigger, the webcam, Snapshot and the
  printer, four nodes.
- **Delay no longer swallows a one-frame trigger** when a slow frame makes it come due together
  with the 0 behind it: a countdown started through a Delay never started at 20 fps.

## 1.19.0: An agent inside your flow, your brain states from a Muse, and a depth-camera show

- **Agent** is a small AI agent that lives in your flow and works toward a goal you write on it.
  It looks at the nodes for free; every change it wants to make (adding, wiring, setting) asks you
  first, once or for the rest of the run, and each one is a step you can undo. It runs on Chrome's
  built-in model or on an endpoint you choose (Ollama, llama-server, LM Studio or a hosted API).
  An imported Agent stays off until you edit its goal, and a goal that comes in on a wire asks
  before every run.
- **EEG Classify** learns two of your own brain states (focus and rest, or imagined left and right
  hand) from a few labelled takes with a Muse, then says live which one you're in, with how sure
  it is. Train reports how often it was right on takes it didn't learn from; the model saves with
  the flow. Muse EEG now gives every sample on an EEG output for it. The **Teach It Your Brain States**
  example walks through it.
- **Depth Show**, a new example: your webcam as a depth camera for a live set, in four looks (a
  point cloud of you, a neon wireframe, particles that burst on the kick, and flowing contour
  lines). The number keys pick a look, Space steps on, and every 32 beats it moves on by itself.
- **Depth to 3D's Scatter** breaks the point cloud into drifting particles on the GPU; wire the
  bass into it and the shape bursts on each kick.
- **Key Input's Number Key** gives the digit of a number key the moment it's pressed: into a
  Counter's Set Value, the number keys pick a scene.
- **Counter's Increment, Decrement and Reset take several wires**, so a key, a button and the beat
  can all step the same count.
- **Main Output pops out** into its own window, for a projector or a second screen.
- **Thermal Printer prints on a Phomemo T02**: images go out in blocks of 255 rows with
  Phomemo's own setup, and a T02 that calls itself "Mr.in…" is recognized. (Untested on a T02
  yet: tell us if yours still doesn't print.) A still picture, like a Webcam Snapshot, is no
  longer re-read ten times a second, so its preview holds still until the next capture.
- **An example's steps tick themselves** as you do them (Play, change a setting, add a wire), and
  steps it can't see have a Done button.
- **Searching the node palette puts the node you named first**, ahead of nodes that only mention
  the word.
- Fixed: the Endpoint picker on LLM, LLM to JSON and Character Chat listed WebSocket connections
  and showed a chosen AI Endpoint as blank. Long text no longer stretches a node across the
  canvas: it wraps and stops after four lines. An agent's changes stay in view without the
  canvas zooming in on them.

## 1.18.0: Frames in and out of video, a warning before risky files, and subflow presets

- **Agents can work with subflows** (WebMCP): list them, pack nodes into one, step inside to edit
  it and back out, and unpack a Subflow node, each one undo step.
- **Presets and scenes take a Subflow node's parameters.** Save a Subflow node's settings as a
  preset (kept per subflow, since each has its own parameters), and expose its parameters to the
  Control Panel to capture them in scenes and morph between them.
- **A flow file that can use your camera, devices or the network asks before it opens**, even
  without code: what it can reach (camera or microphone, serial, MIDI, Bluetooth and HID devices,
  your connections, the hosts it names), then Open or Cancel. Once you've allowed this site
  something, the browser doesn't ask again, so this is the only warning. And an imported flow never
  starts by itself: importing while playing stops, and Play runs it.
- **FFmpeg Extract Frames** pulls still images out of a video: so many per second, from a start
  time, as a list of image URLs (Array Get → Image Loader shows one) and a zip for Save File.
  Most Frames 1 makes a thumbnail.
- **FFmpeg Frames to Video** turns a sequence of images into an MP4: Record Video's PNG sequence
  zip, Extract Frames' zip, or a list of images, at the Frame Rate you choose.

## 1.17.0: VR and AR, and every setting in the Properties panel

- **VR and AR.** Render 3D has Enter VR and Enter AR buttons: in a headset's browser (Quest,
  Vision Pro) you step into the scene, standing below the camera and facing where it looks; in AR
  the room shows through. The headset draws at its own rate with your head's latest position, so a
  busy flow slows how things move but never how the view follows your head. The new **XR Input**
  node gives your head, each controller (position, rotation, trigger, squeeze, thumbstick, A/B)
  and each hand (21 joints in Hand Tracking's order, and a pinch; on Vision Pro, look and pinch)
  in the scene's coordinates. The **Knock Them Over (VR)** example makes your right hand a ball
  that knocks a tower of blocks off a table. While you're in VR the flow runs at up to 60 frames a
  second, after each of the headset's frames, so a busy flow can't make the headset drop frames.
- **Stream Deck presses made while stopped no longer fire on Play.** They were kept and all
  arrived on the first frame.
- **Every setting is in the Properties panel again.** Nodes with their own layout showed only
  the settings on their face, so some could never be set: Physics Body's Mass, Friction, Drag,
  Spin Drag, Upright, Fast and Push X/Y/Z; Physics World's Gravity X/Z and Floor Y; Schedule's
  latitude and longitude for sunrise and sunset; the file name and download settings of Record
  Audio, Record Video, MIDI File Recorder and Audio to MIDI; Note Pattern's Steps, Velocity and
  Chance; Live2D's size and smoothing; the SFZ file and Pan; CONDUYT Board's Baud Rate and
  Built-in Pins; GPU Particles' C, D, Speed, Seed and custom kernel; Corner Pin's corners as
  numbers (the kernel applies when you leave its box, not on every key). A test now fails when a
  node leaves a setting out.

## 1.16.0: physics, characters that remember, and gestures over the idle

- **Physics.** Two new 3D nodes put objects under gravity: Physics World makes a world (gravity,
  an invisible floor, Speed for slow motion or a pause, Reset), and Physics Body gives any 3D
  object a body in it. A body Falls (it drops, bounces, tumbles and knocks others over), Stays (a
  wall, a ramp, a table) or Follows its position (a hand-tracked paddle that shoves what falls). Its
  shape is fitted to the object: a box, a ball, its convex outline, or its exact triangles for
  things that stay. Bounce, Friction, Mass, Drag and Spin Drag set how it moves, Push gives it a
  shove, and Hit and Force say when and how hard it ran into something, for sounds as hard as
  the hit. Try the Drop and Bounce example. It runs Rapier, which loads with the first physics node.
- **Character Chat fits long cards on this GPU.** Every WebLLM model holds 4,096 tokens (TinyLlama
  2,048) for the card, the conversation and the reply together, but only the conversation was
  measured, so a long card could fill the model and stop a reply mid-sentence. The card and room
  for Max Tokens now come first and the conversation gets what's left. When a model says the input
  is too long, it sends half of what went (before, a short conversation was sent again unchanged,
  three times), and if even the card with your last message doesn't fit, it says that instead of
  "Reset starts over". It also recognises llama-server's and Chrome's newer wording for too long.
- **Live2D arms stay in front of the character when your elbows come forward.** An upper arm
  pointing at the camera, as at a desk, read as raised, so Natori flung both arms straight out
  sideways at full stretch. It now draws his arms swung in front of him, the forearm folded in.
  A hand raised above your shoulder shows a raised hand he's drawn with (on his right, a hand up
  by his head; on his left, a hand held out), since his arm's joints can't lift it that far, and
  it switches back once your hand is below your shoulder.
- **Gestures go back to the idle.** Motion has a Gesture and a Play Gesture: the clip plays once
  over the one playing, blending in and back out over Crossfade, while that clip goes on under it.
  Speech Actions' Gesture and Play Gesture wire into them, so a character waves as it talks and
  returns to its idle; before, a gesture into Clip replaced the idle and held its last frame.
- **Characters remember earlier conversations.** Turn on Remember in Character Chat and each
  exchange is kept in this browser. When you say something later, after Reset, Stop or a reload,
  up to three that fit come back to the character with your message. It recalls by words, and by
  meaning too while all-MiniLM-L6-v2 is loaded in the AI Model Manager. Off by default. Memories
  are kept per node and per card; Forget deletes them, and so does deleting the flow. Recalled
  shows what came back for the last message. A flow played from a link keeps its own memories,
  apart from your library's; one tab at a time has a memory, and a second tab on the same flow
  says Remember is paused there.
- **Audio Analyzer's Bass is the bass.** It was the bottom tenth of the spectrum, up to about
  2.4 kHz, so a voice or a guitar moved it as much as a kick. A new Bands setting splits
  musically: Bass under 250 Hz (the kick and the bass line), Mid to 4 kHz (voices, chords), High
  to 16 kHz (hats, air). New Audio Analyzers start there. Flows saved before keep the old split,
  Bands on Wide, and so do the four examples tuned to it.
- **Workstation keeps the song New Seed finds.** New Seed writes the new seed into Seed (rain+1,
  rain+2 …), so the flow saves it; Stop and Play used to go back to the typed seed. With a seed
  wired in, it steps from that one until Stop, as before.
- **Thermal Printer prints a press that comes while it's busy.** A wired Print pressed while the
  printer was connecting or printing was dropped; now it prints next, the picture from the press.
  Pressed again before then, the latest press is the one it prints, so a double press prints once.
  Switching the node to another printer drops it.
- **MediaPipe 1.3** runs hand, face, pose, gesture, object and segmentation tracking (it was
  0.10). Its runtime is a 15 MB download the first time, up from 11 MB. The Audio Classifier moves
  to MediaPipe 1.1, not 1.3: from 1.2 the audio runtime carries speech recognition and synthesis,
  three times the download, for nothing the classifier uses. Both need WebAssembly SIMD (Safari
  16.4, Chrome 91, Firefox 89 or later): without it, the node says so before downloading anything.

## 1.15.0: depth as 3D, Gaussian splats, and fixes from testing every node

- **Depth to 3D** (3D): a depth map as a point cloud, or as a solid you can 3D print. Wire Depth
  Estimation's Depth Data into Depth and the picture it looked at into Color. Point Cloud puts
  every pixel where a camera would have seen it, in its own colour, so a photo or a webcam comes
  out with its own perspective; Cut Background drops the wall behind you. Relief makes a closed
  solid in millimetres, nearer things standing up from a base. Export saves the relief as STL, for
  a slicer, and the cloud as PLY. It runs on `@hackbuild/depth-mesh`, a 57 KB core that loads with
  the first Depth to 3D node.
- **Gaussian Splat** (3D): Gaussian splat scans in a 3D scene: .ply, .spz, .splat, .ksplat and
  .sog, what Polycam, Scaniverse, Luma, KIRI Engine, Postshot and 3DGS training export. Load one
  from a URL or your library, or try the new Galaxy sample (31,000 splats, made for LATCH). Splats
  mix with meshes and several sort together in one scene; Flip Upright, Scale, Tint and Opacity
  are on the node. Drawn by Spark (World Labs, MIT), which loads with the first Gaussian Splat
  node. Example: **Splat Galaxy**.
- Two examples: **3D Photo Booth** (you from the webcam, as a cloud of points swaying so you can
  see round it) and **Print Your Face** (from the webcam to an STL).
- **Natori's arms follow yours in Live2D Face Puppet.** His left arm moved a drawing of the arm
  that only one of his idle motions shows, so it stayed still; both arms now move the ones he is
  drawn with, and while you're tracked his motions don't swap them for others. The arms read
  Pose's World Landmarks, so a raised arm keeps its angle on a wide camera (an arm at 45° read as
  about 30°). Face Puppet frames him to the waist, hands in view. His elbows bend both ways now:
  a wave lifts his forearm, where every bend used to fold his hand onto his chest, and a hand on
  your hip is a hand on his. His arm follows yours at your angle as far as he is drawn to go
  (45° out), and an arm raised overhead no longer swings across his body.
- **Pitch Detect hears the right octave.** It heard 220 and 440 Hz as 55 Hz and 880 Hz as 440; it
  now names every note from C2 to B6 within a few cents. Confidence now means what it says, how
  clearly pitched the sound is (a quiet clean whistle reads near 1, noise low), where it used to
  follow loudness. And when the sound stops it holds the last note a moment, then reports none:
  it used to walk down the scale a semitone a frame, which a synth on its MIDI output played.
- **Beat Detect keeps the beat after a silence.** Silence stopped it detecting anything until
  Stop, and a fade-out fired beats. A pause in the music no longer drags the BPM down either.
- **The MediaPipe nodes don't bring back what has left the frame.** Turned off, or with the
  video gone, they hold their last result; that was the last thing they saw rather than nothing,
  so a hand that had left came back. **Gesture's Min Confidence** now applies to its Gesture and
  Confidence outputs too: a guess under it reads None, where only Detected used to drop it.
- **BLE sends numbers.** Its Send input takes a number (one byte), a list of numbers (a byte each)
  and true/false (1/0) as well as text and bytes; a byte array cut from a bigger one sends only its
  own bytes, and 0 is sent rather than skipped. A write that fails says why on Error and isn't
  retried every frame, and so does a characteristic it can't read.
- Neosensory Buzz clears its error once it connects or a send gets through.
- **Shader keeps your edits to a preset.** Code edited after choosing a preset went back to the
  preset's at the next Play or reload; now the preset loads once, when you choose it. A uniform
  you add to a preset's code gets its value, and code that fails to compile is tried once, not
  every frame.
- **Serial keeps characters that arrive in two pieces** (the ° of "25.3°C" came out as two
  unknown characters), and a write that fails says why on Error rather than failing silently
  every frame.
- **Wavetable plays a drawn wave the right way up.** It played the drawing negated and
  backwards: the same tone at audio rates, but at LFO rates a ramp drawn rising fell.
- **Bellows Beatbox plays your Custom Pattern when the wired one is empty** (a cleared Textbox);
  Play did nothing.
- **The Audio Classifier says why it isn't classifying**: a model that didn't load, or audio it
  couldn't listen to, which it used to try again every frame.
- **Granular nodes on seven or more files load each once.** Past six, every node fetched and
  decoded its file again every frame. A file that failed to load is tried again on the next Play
  (it stayed failed until the app was reloaded), and an empty wired URL leaves the typed one.
- **When the bellows sound engine can't start** (a page served without HTTPS has no AudioWorklet),
  the bellows nodes stop trying again every frame; the next Play tries again. Workstation says why
  it is silent, and an empty wired Seed or Style leaves the typed seed and the chosen style (it
  played "latch" in lofi).
- **Thermal Printer prints the picture that arrives with the press.** With Snapshot and Print on
  one button (a photo booth) it printed the photo before, and nothing on the first press. A wired
  number prints as text (a ticket counter stopped the node).
- BLE Characteristic leaves notifications alone on a characteristic that can't send them (it
  tried every 2 s), says why when they couldn't start, and its Properties follow the chosen
  characteristic. Muse EEG no longer shows an old connection error after a later drop.
- Instances 3D frees its copies' positions and colours on the graphics card at Stop and when it
  is deleted (up to 380 KB each time, kept until the page was reloaded).
- **An empty wired value no longer hides a typed setting** (a cleared Textbox, a model not yet
  answered): Store's Name (it wrote to the shared "my-value"), Avatar's Expression (it went
  neutral), LLM → JSON's System prompt (dropped), and the URLs of Audio to MIDI and Split Stems
  (the file underneath was used). For custom-node authors, `wiredOrTyped(ctx, id)` reads a
  setting this way.
- For custom-node authors: the `pure` flag no longer does anything. It marked nodes the engine's
  change-driven mode could skip, and that mode, which never shipped, is gone. Files that set it
  still load.
- The asset library says why a file couldn't be added (storage full, say), where it used to leave
  it out silently, and splat files (.ply, .spz, .splat, .ksplat, .sog) can be picked in its upload
  dialog, not only dropped.

## 1.14.0: Live2D characters, and examples that listen

- **Live2D** (Characters): the 2D characters most VTubers use, drawn as a texture with a
  transparent background. Load a model as a .zip of the folder Cubism exports for the web, or by
  the URL of its .model3.json. It breathes, blinks and plays its idle motions by itself; Face Mesh
  turns its head and moves its eyes, brows and mouth; Lip Sync or a voice's jaw opens its mouth;
  Expression and Motion (with Play) pick from its own, which its outputs list for Speech Actions;
  Params sets any of its parameters by id. Models up to Cubism 5.2 load. Live2D's Cubism Core and
  Web Framework come with LATCH and load with the first Live2D node.
- **Blend has an Over mode**: B laid on top of A wherever B is opaque, so a Live2D character, a
  cut-out or a transparent 3D render goes over a background.
- **The Audio Classifier has a Scores output**: every sound it knows with its score, so a flow can
  react to clapping, whistling or music at once. Max Results and Score Threshold work again.
- **Eight new examples.** Five driven by what the microphone hears: Voice Costume (your voice gets
  a robot, a hall or an echo by what you do), Clap On, Clap Off, Whistle Lift, Quiet When We Talk
  and What the Room Hears. Three with Live2D's
  Natori: Live2D Face Puppet (he copies your face and arms from the webcam), Natori Talks (he says
  what you type, and his eyes follow your pointer) and Natori Hears You (clap and he gestures, play
  music and he sways, laugh and he laughs along).
- A node whose library didn't load (most often a tab left open across an update) now says so,
  "reload the page", instead of failing silently every frame, and tries again after a pause.
- The MediaPipe nodes draw every port they have; a newly added output (the classifier's Scores)
  was missing from the node.

## 1.13.0: kiosk mode for installations

- **Kiosk mode** (desktop app): one flow plays with its Main Output filling a chosen display, the
  machine kept awake, and nothing on screen a visitor can press to quit. Set it up in Settings →
  Kiosk, have it start when LATCH opens (and LATCH open at login, on macOS and Windows), or launch
  with `--kiosk "Flow name"`. Hold Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds to leave it.
- **It restarts itself**: if the page crashes, or the engine makes no frame for ten seconds, the
  flow is reloaded and played again. After five restarts in ten minutes it stops and says why.
- **Remembered devices**: serial and HID devices you pick are remembered by their USB ids, listed
  in Settings → Kiosk where you can forget them, and reopened without a click only while the kiosk
  runs. DMX Out finds its interface again after a restart; outside kiosk mode nothing changes.
- **Projection Mapping** is its own category: Corner Pin, Mesh Warp and Edge Blend, with Test
  Pattern and Output Window listed there too. Three new examples: Two Faces of a Box (two pictures
  pinned to two faces of one object), Warp a Curved Surface, and Two Projectors, One Picture (a
  wide picture split across two projectors with the overlap blended).
- The editor's shortcuts no longer act from the Control Panel: Ctrl/Cmd+A then Backspace there
  deleted the flow's nodes out of sight.
- A soak test (`npm run test:soak`) runs the example flows through simulated hours and checks that
  nothing a leak would grow keeps growing. See [docs/KIOSK.md](docs/KIOSK.md) for the guide.

## 1.12.0: lights over DMX, and a desktop app that updates

- **DMX Out** (Outputs): lights through a USB DMX interface, in Chrome, Edge or the desktop app.
  One universe of 512 channels goes out at a steady rate (40 frames a second by default, as
  fixtures expect) to an ENTTEC DMX USB Pro or compatible, either port of a DMXKing ultraDMX Pro,
  or an ENTTEC Open DMX (up to 30 frames a second). Choose the interface with the node's button;
  Stop and Play reopen it without asking until the page reloads, and a flow from someone else never
  drives your lights without your click. Stop sends a blackout first (it can be turned off). An
  interface unplugged and plugged back in is found again, and it keeps sending while the tab is
  hidden.
- **DMX Fixture** (Outputs): lights by colour, dimmer, pan, tilt and strobe instead of channel
  numbers. Type the fixture's channels as its manual lists them (`d r g b w`), set its address, and
  chain fixtures into DMX Out. A row of identical fixtures (an LED bar's cells) takes a colour each.
- **Breathing light (DMX)**, a new example under Hardware.
- **The desktop app tells you about new versions.** On a Mac it downloads the update and offers to
  restart into it, saving first (if saving fails, it says so and doesn't restart). On Windows and
  Linux it says a new version is out, and Download opens its page. It never restarts by itself,
  and a notice waits until a performance ends. Desktop releases are signed and published again,
  from 1.11.0 on.
- **Character Chat:** when a conversation gets too long for the model (Chrome's built-in model takes
  little), the reply is asked for again with less of the history instead of failing until Reset.
  Card files over 20 MB are refused, and stop downloading at 20 MB.
- **One style for node labels.** About 170 port and control labels were in sentence case, British
  spelling or their own shorthand ("Frames per second", "Background colour", "level1", "0-1 X",
  "Emissive Int."); they now read like the rest ("Frames per Second", "Background Color", "Level 1",
  "X (0–1)", "Emissive Intensity"). Only labels changed: saved flows load as before.

## 1.11.0: characters you can talk to that act as they speak, AI models that load once

- **Character Chat** (Characters): talk with a character from a Character Card, the JSON or PNG
  files character apps share (V1, V2 and V3). Its description, personality and scenario make the
  system prompt, its greeting is the first line, `{{char}}` and `{{user}}` are filled in, and its
  lorebook entries come in when the chat mentions them. It runs on the LLM node's engines (this GPU,
  Chrome's built-in model or your endpoint) and keeps the conversation until Reset or Stop. Cards
  are read, never run. Boxy's card ships as a sample.
- **Speech Actions** (Characters): a model writes `[happy] Hello! *waves*`; the voice says "Hello!"
  and the avatar smiles and waves as the voice reaches each tag. Moods, gestures and postures are
  limited to what the avatar can do (wire its Expressions and Clips), and Prompt tells the model
  which tags it may use.
- **Talk with Boxy**, a new example: Boxy answers from its card, smiles when it's happy and moves
  its mouth with every word.
- **Text to Speech** has a **Spoken** output: how far the voice has got (Kokoro's progress, the
  system voice's word events, or an estimate for voices that send none). A stopped or replaced
  sentence no longer marks the next one as not speaking.
- **Lip Sync** follows a voice it can't hear by its words: wire the text, Spoken and Speaking, and
  the system voice moves the mouth. **Avatar** lists its expressions.
- **Wiring loops say so, and can be closed.** A loop of wires stopped every node on it, and every
  node after it, without a word; Text to Speech's own barge-in tip wired one. Nodes on a loop now
  show why they don't run, and inputs meant to close a loop (Speech to Text's Talking, Speech
  Actions' Spoken) read the previous frame, so those loops run.
- **Janus-Pro loads once.** Text to Image, VLA and captioning share one copy (it loaded twice, ran
  out of memory and broke Generate), take one run at a time, and no longer download a 1.24 GB
  language model they never use. A failed load says why on every rung, and an AI run that runs out
  of memory says to unload models or reload.
- **Caption, Classify, Detect Objects and VLA take a texture,** so a Webcam wires straight in.
- **"LATCH was updated."** A tab left open across an update used to fail quietly when it opened a
  part it hadn't loaded yet. It now says LATCH was updated, with **Reload** (which saves first), or
  that part of LATCH didn't load when the connection is the problem. It never reloads by itself.
- **Control Panel:** a control taken out of a flow no longer comes back on the next load when the
  save right after loading had failed (the one-time upgrade of older panels ran again).
- Under the hood: Vue 3.5.47, Vite 8.4.1, Electron 43.9.1 and other patch updates.

## 1.10.2: pick which secrets an export carries, runtime code checked before it runs, undo that takes back only your edit

- **Choose which secrets go with an export.** Copy and Export asked all or nothing and gave only a
  count. The prompt now lists every value that holds a secret (the node, the control, a password
  field or a key inside text, masked), none ticked, with **Include all**; only what you tick goes.
  Player links still leave every secret out, and AI agents still read them masked.
- **Code LATCH downloads is checked before it runs.** MediaPipe, ONNX Runtime (the AI worker's and
  Kokoro's), every EmulatorJS file and WebLLM's model libraries now come from fixed releases and are
  checked by SHA-256 first; a file that doesn't match is refused and the node says why. WebLLM's
  libraries load from a fixed commit instead of a moving branch. On desktop, no CDN may run scripts.
  MediaPipe, ONNX Runtime, Kokoro, EmulatorJS and WebLLM's libraries download once more after the
  update (checked copies are kept apart), so an offline rig needs the network once.
- **The avatar keeps its head.** Face Mesh read MediaPipe's head matrices wrongly, so every head
  angle was NaN and Face → Avatar made the head vanish. The angles now come through with the right
  signs, and avatars ignore a value that isn't a number instead of breaking. Audio Classifier, which
  never reported anything, now does.
- **Undo takes back only your edit.** Undo put the whole graph back as it was, so it also undid
  scene recalls, MIDI moves, engine write-backs and agent edits made since. Undo and redo now apply
  just the recorded step. Deleting on the canvas or in the Properties panel and drawing a wire are
  undo steps; undoing a removed subflow port brings its wires back in the flows that use it.
- **Importing a flow you already have makes a real copy.** A re-imported flow kept its node ids, so
  the original's Control Panel, scenes, bindings and motions moved to the copy. When an imported
  node id is already in your library, every imported node gets a new id and everything pointing at it follows.
  A backup imported into an empty library keeps its ids.
- **Each flow keeps its own connections.** Renaming a flow in the library, closing its tab, or
  creating or duplicating a flow could save the open flow's connections into it. A flow's writes now
  land in order, a deleted flow can't come back from a write still on its way, and a delete in
  another tab no longer loses edits this tab is still saving.
- **Old exports with a blank Max Tokens run again.** Exports since 1.9.0 and player links since
  1.10.0 left the LLM nodes' Max Tokens blank, which they read as 0; a blank number now loads as its
  default.
- **Control Panel:** XY pad tiles sit where you put them (the pad's own style moved its tile), two
  faders or two XY pads can be played at once, one finger each, a trigger, fader or pad held when
  Edit Layout turns on lets go, and a node deleted from the Properties panel gets its tile back
  when you undo.
- **CLASP:** pressing Stop while a CLASP node was starting no longer leaves a connection
  reconnecting in the background, nor Video Send a sending connection open, until the page is
  reloaded.
- EmulatorJS: Game Boy Color games boot (they asked for a core that doesn't exist), and loading the
  same ROM again works.
- Downloads of flows and player files that start late are no longer cut off. A file whose node
  version is malformed loads it as version 1, as stored flows do.
- Under the hood: the largest files (the flows store, the engine, the editor, the Control Panel, the
  CLASP executors) are split into smaller parts with behaviour unchanged, pinned by new tests.
  Updated: vue-router 5.

## 1.10.1: security, engine and save fixes; links that notice a drop; code editors take Space

- **Security fix: an imported flow can no longer switch its own disabled code back on.** A flow (a
  file, a paste, a share link or an AI agent's import) could carry a Function node with its code
  disabled plus a Control Panel control that turned it back on with one touch. A node's own controls
  can no longer name its internal settings, its code or its type; a control can disable code but
  never enable it (only **Enable code** does), and a code editor never becomes a Control Panel tile.
- **Credentials typed into text are left out too.** Copy and Export without secrets, and what AI
  agents read, now take out logins in URLs, key parameters, webhook addresses and Authorization
  headers, not only password fields (player links already did). A flow whose only credential is in a
  URL now asks before it is exported. Templates such as `{{token}}` and code stay as written.
- **Stop stops.** A frame still running at Stop (waiting on a model or a camera frame) no longer
  carries on and brings back what Stop cleared: a synth after a MediaPipe node kept sounding. One node
  that never finishes can no longer freeze the engine, Stop and Play included.
- **Code editors in Chrome take Space and Enter again.** Since Monaco moved to a new kind of text input
  in Chrome, the canvas took the keys it has no use for, so neither could be typed.
- **Links notice a drop.** An MQTT, WebSocket, OSC or CLASP link the server closes now shows
  "Connection lost" and reconnects when set to, instead of showing connected for good. MQTT:
  Disconnect stays disconnected (it came back 5 seconds later), an unreachable broker fails instead
  of connecting forever, a Last Will works in the browser, and a publish the broker refuses shows on
  the MQTT node's Error. Nodes no longer dial a link that is reconnecting by itself (an error showed
  for the whole outage); WebSocket drops give the server's reason.
- **Body → Avatar stands upright.** Webcam depth reads an upright person as leaning about 40° toward
  the camera, so the avatar bowed and, up close, its face turned down into shadow and looked blacked
  out. The lean is taken out now, at a desk too (hips out of view); a **Lean** toggle brings the old
  behaviour back.
- **Saving:** a node whose upgrade fails no longer stops your flows loading and switches autosave
  off; it stays as saved and upgrades once fixed. Autosave covers every flow with unsaved changes,
  not only the open one (changes made in another flow, such as inside a subflow, were lost on close).
- **Import refuses a broken file and says why** (two nodes sharing an id; a file from a newer LATCH
  says to update) instead of opening nodes with no ports.
- Emulator: EmulatorJS loads from its 4.2.3 release instead of the moving `stable` path, whatever path
  a flow asks for.
- An HTTP connection's headers go only to its own server. latch.design is served with
  `X-Content-Type-Options: nosniff`.
- Updated: Pinia 4, Monaco 0.58 (no known advisories), MediaPipe 0.10.35, mqtt 5.17, Dexie 4.4,
  Electron 43.8.13, icons from `@lucide/vue`. Removed pixi.js and 4,500 lines nothing loaded.

## 1.10.0: characters and avatars, AI voices and models, Segment Everything, GPU Particles, Timeline, the player; 394 nodes

What was planned as 1.10 to 1.13, shipped together.

- **GPU Particles and Points 3D.** Up to a million particles moved on the GPU each frame by a WGSL
  kernel (Swirl, Fountain, Orbit, or your own, like the Shader node's GLSL), drawn in the 3D scene by
  Points 3D through a new **Buffer** port type, lit and filmed like any other object. Needs WebGPU;
  elsewhere the presets run on the CPU, up to 20,000. 394 nodes.
- **New node: Timeline.** Up to four tracks, each a curve drawn over the timeline's length and scaled
  to its own range, played start to end (looped, backwards, or scrubbed from a number): fades, camera
  moves, cues, builds. Play, Stop, Restart and End for chaining. 377 nodes.
- **New node: Duck.** Sidechain ducking: the music drops while another sound plays (a voice over a
  backing track, a kick that makes pads pump), at audio rate, with Depth, Threshold and Release, and
  an Amount output to drive visuals. 378 nodes.
- **New category, Characters; new node: Avatar.** A character from a VRM, GLB or FBX file (your
  library or a URL), brought to one standing pose and size so later character nodes work on any of
  them, with an expression and its strength, parts to hide (glasses, a hat), its clips for a Clip
  Player, and what a VRM file says about its licence. 379 nodes.
- **New node: Alive.** Makes an avatar look present with no animation files: arms down from the T
  pose, breathing, blinking, eyes and head toward a point with natural glances away, and a face that
  rests at a slight smile or eases into a mood. It adds to a clip's pose rather than replacing it.
  380 nodes.
- **New node: Lip Sync.** An avatar's mouth moves with a voice: with Speak, Singer, Vocal Keys or
  Beatbox it follows the jaw, lips and tongue the voice is sounding; with any other audio (a
  microphone, a file) it reads the level and vowel colour. 381 nodes.
- **New nodes: Look At and Reach.** Look At turns anything toward a point or a moving object: a
  model or a light turns its front, an avatar turns its head within a person's limits. Reach puts an
  avatar's hand on a point or an object, elbow bending as an arm does, with a Weight to ease it in.
  Both add to the pose (a clip, Alive) instead of replacing it. 383 nodes.
- **New node: Face → Avatar.** Puppet an avatar with your face, VTuber style: Face Mesh's
  blendshapes become its expressions (smiles, brows, winks, mouth shapes, solved together into the
  VRM presets, or passed through one by one for Perfect Sync avatars) and your head turns its head.
  Mirror, smoothing, and an easy return to rest when your face leaves the camera. 384 nodes.
- New examples with Boxy, a small character made for LATCH: **Reach for the Ball** (it watches a
  drifting ball and touches it), **Talking Head** (type a line and it says it, lips in sync) and
  **Mirror Me** (it copies your face from the webcam). Boxy now has each eye's blink and the five
  vowel shapes.
- Updated the hackbuild libraries: avatar 0.1.8, lipsync 0.1.6 and rig 0.1.4 (finger bones with VRM
  style names are mapped on any rig), models 0.2.4 (the Stable Diffusion image models load from
  checked, pinned files) and weights 0.1.4.
- **New node: Motion.** Plays motion on an avatar, whatever skeleton it was made for: BVH (motion
  capture), VMD (MikuMikuDance), VRMA (VRM animation), FBX and GLB (Mixamo and the like), or the
  avatar's own clips; Clip, Speed, Loop, Crossfade, Travel. New example **Boxy Waves** with a wave made
  for LATCH. Clip Player now says to use Motion when given an avatar. 385 nodes.
- **New node: Body → Avatar.** Your body moves an avatar from the webcam (Pose's world
  landmarks): torso, head, arms and legs, mirrored like a reflection, with what the camera can't see
  left as it is. Our own solver, chosen over kalidokit in a measured spike. **Mirror Me** now copies
  your body as well as your face. 386 nodes.
- **New node: LUT FX.** Colour grading through a 3D lookup table: a .cube file from a colourist or
  camera maker (library or URL), or a built-in look (teal and orange, warm, cool, film, black and
  white, sepia), with Mix. 387 nodes.
- **New node: LLM → JSON.** A local WebGPU model answers with one JSON object of the shape you give,
  an example object or a JSON Schema (choices with `enum`), so its fields can drive the flow. The
  model is held to the shape as it writes; Valid and Error say whether every field came back right,
  and JSON only ever holds a whole object. 388 nodes.
- **Speech to Text: Voice mode, barge-in, Moonshine.** Voice mode transcribes each whole thing
  someone says, found by Silero voice detection (2 MB; it hears speech, not music or noise) or the
  level. Wire a voice's Speaking into the new Talking input: while it talks, only clear speech
  counts, and that fires Barge In; wire it to Speak's or Text to Speech's (new) Stop, and the
  character stops when someone talks over it. Speech Start pulses as someone starts. Two Moonshine
  models join Whisper in the model picker (English, made for live speech).
- **Text to Speech: Kokoro voices.** A natural-sounding voice model as a second engine, with 13
  voices. It plays through LATCH's master (its volume, mute and recordings hear it) and gives a
  Level for a mouth.
  Opt in: its text-to-sound step (eSpeak NG) is GPL-licensed, so LATCH doesn't include it; Allow
  Kokoro… shows what it loads and, once you agree, fetches kokoro-js 1.2.1 from jsDelivr (refused
  unless it matches a known fingerprint) and its weights (about 92 MB) in that browser only. It
  runs in its own worker, so speaking never stalls the visuals.
- **Samples.** Models, motions and sounds to try, listed in the asset library and in the file
  pickers that take them, each with its licence and credit, downloaded only when picked (or when a
  flow uses one, so shared flows with samples just work): a pink and black robot with 21 moves (the
  Quaternius mannequin, CC0), Moheeb (LATCH's maker), his dog, Boxy, a wave motion, a pad sound
  and a MIDI loop. 3D Model gains a file picker, so it loads from the library and the samples too.
- **New models: Gemma 4, Qwen 3.5, Janus-Pro.** Gemma 4 E2B and Qwen 3.5 (0.8B to 9B) in LLM and
  LLM → JSON; Qwen 3.5 (0.8B, 2B), Gemma 4 E2B and Janus-Pro 1B in Image Captioning and
  Vision-Language, where they read images. Janus-Pro 1B also makes pictures in a **new node, Text
  to Image** (a prompt to a 384×384 image on your GPU, with progress; about 2.4 GB, once).
  Precisions follow what hackbuild ran on an Apple M1 (Qwen 3.5 0.8B as q4f32: q4f16 answered
  nonsense there). Janus-Pro 7B has no in-browser build. 389 nodes.
- **Collapsed nodes are just their header.** A collapsed node kept an empty box as tall as its
  ports; it now folds to the header, its wires meeting there.
- **Buttons on nodes that run on a trigger:** Generate and Stop on LLM, LLM → JSON and Text to
  Image, Speak and Stop on Text to Speech, Play and Stop on Motion, Play, Stop and Restart on
  Timeline. Each does what wiring a trigger does.
- Tidier node faces: Speech to Text shows only the settings its mode uses; LLM and LLM → JSON keep
  their system prompt and limits in Properties; Timeline shows every track's curve (the second was
  hidden); shorter labels throughout. In Properties, controls of nodes with their own layout can be
  exposed to the Control Panel again.
- The asset library's ROMs tab is now Files (models, motions, MIDI, LUTs and ROMs).
- **Every message counts.** MQTT, WebSocket, OSC, Serial and CLASP Subscribe kept only the last
  message each frame: a burst within one frame came out as its last message, and the same message
  twice in a row as nothing. They now have a **Received** pulse for every message, a **Messages**
  list of everything that arrived since the last frame (Lines on Serial, Changes on CLASP), and a
  **Deliver** setting: Latest (as before) or Every message, which queues them and gives one every
  other frame (a trigger needs a low frame between pulses, so each one counts), in order, with a
  Dropped count if the queue overflows.
- **Performance view.** Debug → Performance lists the nodes that take the most of each frame, their
  times and a frame-budget bar, while the flow plays; a row selects its node. On nodes shows the
  time on each node that takes more than half a millisecond. (It counts each node's own step, not
  work handed to a worker or the GPU.)
- **Fixes from the 1.12 review.** A colour wired from Color past 1 (an LFO on a channel) saturates
  instead of turning near-black. Unpacking a Subflow node keeps what its unwired ports gave (a
  Constant or Textbox with the node's value, or the subflow's Default). A subflow parameter left from
  when its port had another type isn't used. A parameter with no Default starts empty. A number field
  left empty now goes back to the control's default when you leave it (it used to set 0). The palette no longer offers
  a subflow that contains the one you're in. Gain is a 0–4 slider, so a MIDI knob or key bound to it
  now sweeps 0–4 (it swept 0–127).
- **See what an AI agent changed.** Nodes an agent adds or changes glow for a few seconds; the
  robot menu's Activity has Show, which pans to them. Undo keeps 100 steps while agents may edit.
- **Subflow parameters.** Each Number, Text or On/off input of a subflow is also a setting on every
  Subflow node using it, so two copies can differ without wiring a Constant into each: the wire wins,
  then the node's own value, then the subflow's Default. It changes live while playing. Any control
  whose port is wired now steps aside on the node face, and the Properties panel shows a node's own
  controls too (a Shader's uniforms).
- **Filter response curves.** Filter shows the curve of its settings, and SVF Filter its four (low,
  high, band, notch), computed exactly as the Web Audio filter they run.
- **Your subflows in the palette.** The Subflows section lists the subflows you've made, each with a
  thumbnail of what's inside: drag one onto the canvas, or tap it, for a Subflow node already running
  it. A Subflow (or Replicator) node shows the same thumbnail.
- **Colours you can wire, an LFO phase, and quieter audio.** Material 3D takes Color, Emissive and
  Emissive Intensity from wires, and the four lights take Color (from Color, Color Ramp or a hex
  string). LFO gains a Phase output (0–1 through the cycle). Gain says it multiplies (×, a 0–4
  slider), since Volume elsewhere is in dB. Text to Speech's Kokoro volume, Mixer's master and Video
  Player's routed volume are written only when they change, and a test keeps every node to that.
- **Caption Image and Vision-Language-Action on your endpoint.** Both gain an Engine: On this device
  (as before) or Your endpoint, which sends the picture to an AI Endpoint connection's vision model
  (Janus-Pro 7B on llama-server, Gemma 4 or Qwen 3.5 on Ollama), one request at a time.
- **New node: Segment Everything.** Finds every object in a picture without being told where to
  look: a coloured map of the segments, the picture with them laid over it, any one as a mask (by
  size, 0 = largest) and the list, each with its box in pixels, score and share of the picture (it
  works where object detections do). It runs on Segment Anything's own model (SlimSAM, Apache-2.0),
  asking it about a grid of points. A few seconds a picture, so on video it runs every 60 frames or on
  Trigger. Two Segment Anything nodes on different pictures no longer mix them up when one moves its
  point. 392 nodes.
- **Edited connections apply straight away.** Changing an MQTT broker, a WebSocket or CLASP
  address, an OSC host or an HTTP base URL used to keep the old settings until a reload; now a
  connected one reconnects with the new settings, and the next connect uses them.
- Deleting a flow now also deletes the values its Store nodes kept for This flow (values shared by
  all flows stay). Before, they outlived it and came back if a flow with the same id was imported.
- A PNG sequence recorded to a zip now takes about as much memory as its frames; finishing a long one
  used to need about three times that.
- **Audio to MIDI.** Hears the notes in a recording (Spotify's Basic Pitch, its own 230 KB ONNX
  model, Apache-2.0, run on your machine), drum hits too, and the tempo; gives the notes as an array
  and a .mid added to your files and/or downloaded. MIDI File Player gains a **File** input, so
  Audio to MIDI's File plays straight away.
- **Split Stems: a song into drums, bass, other and vocals.** htdemucs (MIT weights, pinned and
  checksummed, 166 MB or 316 MB for Best) runs on your machine in the AI worker; the four stems play
  together from four audio outputs, to mix, effect or analyse each on its own. Speed says how many
  times faster than real time it ran.
- **LLM engines: your GPU, Chrome's built-in model, or your own endpoint.** LLM and LLM → JSON gain
  an Engine choice. **Your endpoint** is a new **AI Endpoint** connection: an OpenAI-style server
  (Ollama, llama-server, LM Studio, vLLM) or Anthropic's API, for models too big for a tab:
  Janus-Pro 7B, Gemma 4 E4B, Qwen 3.5 9B. Its key stays in the connection (hidden from flows,
  exports and agent tools). Wire an **Image** into LLM to ask the endpoint's vision model about a
  picture; LLM → JSON sends its shape as a JSON schema. Generate and Stop work the same on all three.
- **Bellows Workstation, tidier.** New seed and Export WAV are buttons at the top. On the node each
  track is one line (role, mute, solo, level), its instrument and settings under ▸; in Properties
  the tracks fold the same way (Show all details opens them), instead of a sixty-row list. Hits read
  "auto" when they follow the song, levels read alike (0.80, 1.00), and BPM says 0 follows the style.
- Curve and gradient controls show their editors in the Properties panel (they showed only a label).
- **Player.** Share a flow as a link or as a small HTML file (a flow tab's menu: Copy Player Link,
  Export Player File): it plays without the editor, its Main Output beside its Control Panel. The flow
  travels inside the link and is never uploaded. Nothing runs until the viewer presses Start, code
  nodes stay off unless they choose Trust and run, passwords and keys are left out (in their
  settings, and logins, key parameters and headers in addresses; code travels as written), and the
  player keeps its own storage for each flow, apart from the viewer's library.
- The import prompt (and the player) lists the websites a flow names, and says when it builds
  addresses as it runs or saves files.
- "Start here" examples say what to try: a short numbered card beside the example once it's on the
  canvas, until you close it.
- Build tools: Vite 8, vitest 5, happy-dom 21, electron-vite 6 (Netlify builds on Node 24).

## 1.9.0: subflows run, Replicator, 3D for creative coders, projection mapping, Workstation tracks, record motion; 376 nodes

- **3D Model** (was GLTF Loader) also opens OBJ, FBX and USD/USDZ files, and keeps a model's
  animations, listed in Clips. **New node: Clip Player** plays them: by name or number, with speed,
  looping, crossfades between clips, and Done at the end.
- **New node: Particles 3D** (three.quarks): sparks, embers, smoke, snow and fountains, with Burst
  for beats and Gravity that stays down when the emitter is turned. New example: **Spark Fountain**.
- **Projection mapping:** new nodes **Corner Pin** (four corners), **Mesh Warp** (a grid of points,
  for curved surfaces) and **Edge Blend** (soft edges where projectors overlap). Turn on Edit and drag
  the handles on the projected image itself, in an Output Window or on Main Output; each drag is one
  undo step. New example: **Map a Surface**. 373 nodes.
- **Bellows Workstation has tracks.** Up to eight, each a role (Drums, Bass, Chords, Pad, Lead,
  Harmony a third under the lead, Arpeggio) on the style's instrument or any of bellows' 50 instruments
  and engines, with level, pan, octave, density, reverb, mute, solo and a light that flashes as it
  plays. Every track gets a level inlet; new Style and Tracks inputs and a Track Activity output.
  Saved Workstations keep their parts, as tracks. Like the workbench strips, a track can have its
  own rhythm (Hits spread over the bar, Rotate; on Drums, the hats) with a lamp row showing it,
  a delay send in time with the song, and its instrument's own settings (cutoff, damping, decay …).
- **New nodes: Replicator and Copy Index.** Replicator runs one of your subflows many times at once, each
  copy with its own state; a list wired in is split across the copies, and each output is a list of
  what every copy gave (straight into Scene 3D). Copy Index, inside the subflow, says which copy it is.
  376 nodes.
- **New node: Text 3D:** words as solid 3D letters with depth and bevel, in the built-in JetBrains Mono
  or any TTF, OTF or WOFF by URL (loaded only when used). New examples: **Title in 3D**, and
  **Animated Model**, which plays a small animated model made for LATCH through Clip Player.
- **Copy flow, Export and Export all ask first when a flow holds secrets** (passwords, tokens, API keys
  typed into nodes) and leave them out unless you choose to include them. Left out, they're empty in the copy.
- **MIDI mappings with two LATCH tabs open** are applied once, by the tab you used last (they were
  applied in both, and both saved). The Mappings panel says when another tab has them.
- **Record motion:** right-click a slider, number or switch → **Record motion**, move it, press Stop;
  the movement loops while the flow plays (the saved value comes back on Stop). Pause, re-record or
  clear it from the same menu; motions are listed in the Mappings panel and saved with the flow.
- **Envelope Editor** shows every stage at a usable size: attack, decay and release each get their
  own share of the width on a log time scale, so a 10 ms attack is visible and grabbable and the
  release is drawn at its length, with its own handle. It works with touch and pen, has fields to
  type exact values, fills the panel, and the mouse wheel scrolls the page instead of changing the release.
- **Camera 3D modes:** Orbit (around Target by Yaw, Pitch and Distance, with Auto-rotate for a
  turntable), Follow (trails behind a wired object, turning with it), First person (from Position by
  Yaw and Pitch), and a Shake trigger that jolts the view and dies away. Fixed is still the default,
  so saved flows don't change.
- **New node: Pick 3D.** Finds the 3D object under a point of the camera's view (a Pointer's X and
  Y): Hit, Object, Name, Point and Normal on its surface, Distance, and Changed as you move between
  objects, for hover and click on 3D scenes. New example: **Point at It**.
- **New nodes: Lathe 3D and Line 3D.** Lathe spins a profile of points into a solid (vases, bottles,
  columns); Line draws a path through points, thin or as a tube with a thickness, straight or
  smooth, open or closed. Both take their points from a wire too, to animate them. New example:
  **Vase and Ring**. **Heightfield 3D** lifts a grid by a texture's brightness on the GPU: terrain from an
  image, a camera, a shader or noise, moving live (example **Neon Hills**).
- Delay (Feedback, Wet), Reverb, Distortion and Bitcrusher (Mix), Filter (Q) and Compressor (Ratio)
  take these as inputs too, so an LFO or a fader can move them. Wired values are kept in range
  (a Delay's feedback stays below 0.95, so it can't run away).
- **New nodes: Ramp and Edge.** Ramp climbs from From to To, over and over at a rate (a phasor) or
  once over a duration when started, with a Wrap/Done trigger. Edge fires when a value crosses a
  threshold, going up, down or both, with hysteresis against jitter. New example: **Laps**.
- **Subflows run.** A subflow (select nodes, Ctrl+G) now runs as one node, inside the flow's normal
  loop: timing, async nodes and state work inside it as outside, and each Subflow node keeps its own
  state. Its ports take the types of the ports inside. Editing the subflow updates every node using
  it while playing. Drop a **Subflow** node from the palette and pick a subflow to reuse it. Errors
  inside show on the Subflow node. A subflow that contains itself, or is missing, says so instead of
  failing. A flow saved or copied on its own takes the subflows it uses with it, and
  importing it twice keeps the copies apart.
- Inside a subflow (Ctrl+E, or double-click a Subflow node), a bar over the canvas shows the path
  back (`Main › Scale`); click a step, Back, or Esc to step out. Stepping in or out shows the whole
  subflow, and Ctrl+G lays a new subflow out with its inputs on the left and outputs on the right
  (they used to sit on top of the nodes they connect to).
- Ctrl+Shift+G (Cmd+Shift+G) unpacks a subflow on a Mac too; it opened the "Name the subflow" dialog.
- Wires from ports a node adds itself (a subflow's, a shader's uniforms) show their type's colour.
- Renaming a node in Properties can be undone.
## 1.8.1: MIDI learn and key mapping, MIDI files, 1.8.0 audit fixes; 361 nodes

- **New nodes: MIDI File Player and MIDI File Recorder.** The player plays a .mid file (an asset or
  a URL) as the same outputs MIDI In gives, in time, at the file's tempo or your BPM, looped, one
  track or channel at a time, and can also play it on a MIDI device. The recorder records a MIDI
  controller and/or notes wired in through Gate, and downloads the .mid, keeps it for Save, or adds
  it to your assets for a player. New example: **MIDI File Song**. 361 nodes.
- **MIDI learn and key mapping.** Right-click a control (or a node's button, like Schedule's Fire now)
  on the canvas, in Properties or in the Control Panel → **Learn MIDI** or **Learn key**, then move a
  knob, hit a pad or press a key. Knobs and faders sweep the control's range; keys, notes and pads
  toggle it, hold it while pressed, step a choice or press the button. Mappings are saved with the
  flow (with the MIDI device's name) and listed in the new **Mappings** sidebar tab, where another
  controller can be chosen. Opening a flow never asks for MIDI access; Learn MIDI does.
- MIDI Clock: Start right after a Start or Stop no longer lets a device count the old run's last
  ticks as the new one's (they're dropped where the browser can, otherwise Start waits for them).
- When saving fails (a full disk, blocked storage), the status bar now says **Not saved** with a
  Try again button, and autosave retries less and less often instead of every 2 seconds.
- Saved node data versions: a missing node kept in the browser comes back as itself once its type
  exists, nodes saved by much older LATCH versions are upgraded too, data saved by a newer LATCH
  keeps its version, and the LLM reference gives each node's data version.
- Tabs: a flow deleted in another tab no longer comes back when that tab saved it a moment before,
  and a flow you deleted that another tab kept (it had unsaved edits) comes back with a note saying so.
- Schedule at sunrise/sunset: with an offset that crosses midnight, Days now applies to the day it
  fires, and a sunset shifted past midnight still fires that night.

## 1.8.0: Schedule, MIDI devices and clock, tabs in step, safer saves; 359 nodes

- A flow reloaded from another tab now also takes that tab's Control Panel for it (and drops its
  undo history here), so two tabs no longer undo each other's exposed controls.
- Wire suggestions and keyboard wiring no longer offer ports a node's current mode hides.
- **New node: MIDI Clock.** Follows the tempo and Start/Stop of a DAW, drum machine or DJ software
  (BPM, Beat, Beat #, Phase; wire it into a Metronome to keep LATCH's patterns in time), or sends
  MIDI clock at its BPM, timed ahead for steady timing and kept running with the window hidden.
- **MIDI In and MIDI Out choose their device** (or listen to every input / send to the first
  output), follow it when it's unplugged and plugged back, and any number of nodes can share one
  controller. **MIDI In** gains a Note hit trigger and a Messages choice that adds pitch bend,
  program change, aftertouch, held notes or everything. **MIDI Out** sends notes (from Send for a
  Length, or held by Gate), CC, pitch bend, program change and aftertouch; a note can no longer be
  left hanging by Stop, by changing Channel or Device, or by switching what it sends.
- Nodes with modes can show only the ports the current mode uses (a wired port always shows). The
  CONDUYT Board's five built-in-pin ports now show only with Built-in pins on.
- **New node: Schedule.** Fires at set times while the flow plays: every day at one or more times
  (weekdays or weekends only if you like), at sunrise or sunset shifted by minutes, or on a cron
  pattern. It shows when it fires next, has a Fire now button to try it, and keeps firing with the
  window hidden (holding LATCH awake only around each time). New example: **Hourly Chime**.
- **Tabs stay in step:** with LATCH open in several tabs or windows, a flow saved, renamed, added or
  deleted in one shows up in the others straight away. A tab with unsaved changes to that flow keeps
  them and says so.
- **Fix: a subflow made from nodes with no wires leaving the selection was never saved**, so after a
  reload its instance pointed at nothing (1.7.1 saves only changed flows, and the new subflow wasn't
  marked as changed).
- **Fix: an edit made while a save was being written could be lost on reload.** A failed save also
  keeps the flow marked as changed now.
- CONDUYT: Datastream decodes 8- and 16-bit values the firmware sends by itself; a built-in-pin read
  error on the Board node clears once the pin reads or Built-in pins is off; NeoPixel sends brightness
  and colours together, so a slow link can't apply them in the wrong order.
- **Nodes can now change their settings between versions without breaking saved flows:** each node
  is saved with its data version, and older flows (from a file or from this browser) are upgraded
  as they open.

## 1.7.1: security and data fixes, CONDUYT fixes, palette essentials

- **Security fix: scenes and presets can no longer change code.** A flow file opened with code
  disabled could still carry JavaScript for an Expression node in a scene or preset, and recalling it
  (by hand or from a Scene Morph) replaced the expression and turned the node back on. Scenes and
  presets now never hold or write any code node's source.
- **Fix: with LATCH open in two tabs, Save no longer brings back flows deleted in the other tab** or
  overwrites its newer edits. Save (and saving after an import) now writes only the flows you changed
  in that tab.
- **FFmpeg is checked before it runs:** the FFmpeg download (and the copy kept for offline use) must
  match the exact published files, byte for byte, or it is refused. Stopping a flow while FFmpeg was
  still downloading for the first time no longer leaves a second FFmpeg running in the background or
  runs the cancelled job anyway, and download progress now shows on compressed connections too.
- **CONDUYT fixes (from reading the firmware; not yet tried on a board):**
  - **Encoder** counts and **DHT Sensor** readings are right: the board's reply starts with a byte
    the library read as part of the value (Encoder counts came out 256 times too big).
  - **Stepper**'s Arrived fires on every board (it only did when the stepper was the firmware's
    first module).
  - **Analog In** and **Digital In** show why a pin can't be read instead of giving 0 forever. On an
    Uno, A0 is pin 14: type 14 (the node lists the board's analog pins). Hardware Sketch now reads
    pin 14.
  - **Stop** waits (up to 1.5 s) for each node's last command before closing the board, so steppers
    stop, servos let go, strips go dark and displays clear.
  - **NeoPixel** keeps its colours when Brightness changes (turning it up from 0 left the strip
    black).
  - **Datastream** shows the values the firmware sends by itself; firmware that doesn't answer
    reads no longer makes it show an error.
  - Turning the Board's Built-in pins off stops reading its old input pin.
- Render 3D no longer rebuilds its effects while you drag the camera's near or far distance.
- **Essentials first in the palette:** Inputs starts with Trigger, Audio Input, Knob and Webcam, and
  Outputs with Audio Output and Main Output, tinted in the section's colour and starred. A category
  lists its essentials with `essentials` in its metadata (drop-in categories too).
- **Fix: CONDUYT Board flows from 1.6 lost their built-in pins in 1.7.0.** A board wired to its old
  pin ports, or with one of their settings changed, now opens with Built-in pins on again; the
  Board's "Output as" / "Input as" settings no longer show while Built-in pins is off.

## 1.7.0: CONDUYT gets its own category, Environment light, Render 3D effects; 357 nodes

- **CONDUYT is its own category, with a node for each thing a board can do.** A **Board** node holds
  the USB connection; wire its Board output into **Digital Out**, **PWM Out**, **Digital In** (with
  pressed / released triggers), **Analog In** (0–1, 10- or 12-bit boards, smoothing), **Servo**,
  **NeoPixel**, **OLED Text**, **DHT Sensor**, **Encoder**, **Stepper** and **Datastream**, as many
  as you like. They share one connection, newest value first. Flows from 1.6 keep the Board node's
  built-in pins. **Hardware Sketch** now uses the new nodes and adds a button.
- **New node: Environment.** Lights a 3D scene from every direction like the real world, with
  reflections on shiny materials: a built-in studio, a physical sky whose sun you can move (with
  shadows that follow), or any HDRI photo. Put it between Scene 3D and Render 3D. New example:
  **A Day Goes By**.
- **Render 3D gets a camera look:** Tone Mapping (ACES Filmic, AgX, Neutral) with Exposure, and an
  Effects section with Bloom, Depth of Field, Ambient Occlusion and Vignette, all off by default. They
  run on the GPU next to the scene, so depth of field and occlusion read its real depth. New example:
  **Firefly Bokeh**.

## 1.6.0: Sampler, looper and live-coded patterns, data and files, FFmpeg, hardware; 345 nodes

The node parity release: 94 new nodes since 1.5.1 (251 → 345), across sound (mixer, 3D panner,
sampler, looper, SFZ instruments, analysis, Note Pattern, Audio Code, WAV export), output
(recording, output windows, fullscreen and perform mode, presets and scenes), data and files
(CSV, XML, YAML, HTML, Split/Join/Batch, Open and Save File, Store, Catch Errors), media
(FFmpeg Convert, Trim, Probe) and hardware (CONDUYT boards, Stream Deck), plus 15 new examples.

- **Deleted shader and effect nodes now free their GPU memory.** Each one used to keep its full-resolution render target until the page reloaded.
- Updated the AI model records, weight store and device probe libraries (`@hackbuild/models` 0.2.3, `weights` 0.1.3, `ai-env` 0.1.2) and removed the unused `meyda` dependency.
- **Open-source licences are listed in the app:** Help → Open-source licences shows the licence and notice text of every library LATCH bundles, written by each build. The build now fails if a dependency's licence can't ship inside MIT-licensed LATCH.
- **The node reference covers every node:** `docs/nodes` is now generated from the node definitions (`npm run docs:nodes`), with ports, controls, defaults and ranges for every node, and a test keeps it current.
- **Shaders follow the mouse:** drag or touch Main Output's preview (or the Control Panel's output) and shaders get `iMouse` exactly as on Shadertoy, so pasted Shadertoy code that uses the mouse now works. New example: **Touch the Light**. The preview no longer drags the node; move it by its header.
- Groundwork for the coming texture effects: effect presets can have mode switches, on/off toggles, colour lists, several passes, or no source at all.
- **Desktop app:** screen capture works through a picker of your screens and windows (nothing is shared unless you pick one), WebHID devices such as a Stream Deck get a device chooser, and output windows can ask which display to open on. Nodes can now say when a browser feature they need (motion, screen capture, WebHID, WebXR, file access, recording, wake lock, location) is missing, and why.
- **Smoother output preview:** Main Output and the Control Panel now show every frame at full resolution, copied on the GPU, instead of reading pixels back at up to 30 fps. Scrolling the Output node off the canvas and back keeps its last frame.
- **Keep running when hidden:** a new status-bar switch keeps a flow running while the window is hidden or minimized, for installations whose output isn't on screen (MIDI, DMX, CLASP). Off by default, so hidden flows still pause to save power; saved with the flow.
- New node widgets for upcoming nodes: buttons that can ask for permissions or open pickers, a gradient editor, a curve editor and image previews. Effect colour lists now show a gradient editor.
- **The Control Panel belongs to the flow:** exposed controls and tile positions are now saved with each flow, so they survive exporting, importing and sharing a flow, and a flow opened on another machine keeps its panel. Existing panels move into their flows automatically on first start.
- **New: Feedback FX** — trails, echoes and tunnels: the last frame zoomed, turned, hue-shifted and faded under the source. **New: Frame Delay** — show the source as it was some frames ago (memory-capped, with the delay it used as an output). New example: **Echo Tunnel**.
- **Texture pack:** 17 new effects (Crop, Tile, Mirror, Lens, Levels, Threshold, Luma Key, Color Map, Emboss, Normal Map, Edges, Glow, Zoom Blur, Tilt-Shift, Painterly, CRT, Film Grain) plus **Pixel Sort**; Blend gains difference, subtract, lighten, darken, soft and hard light, colour dodge and burn; new generators **Noise**, **Gradient** and **Shape Texture** and **Test Pattern**; **Analyze Image** (average colour, brightness, brightest point) and **Pixel At** read images without slowing the frame. New example: **Neon Static**.
- **Input pack:** **Clock** (time, date, day phase, sunrise and sunset, second/minute/hour ticks), **Mouse & Touch** (position, buttons, wheel, pen pressure and tilt, every touch, over the output or the whole window), **Phone Motion** (tilt, heading, acceleration, shake; Allow motion for iPhone), **Screen Capture** (a screen, window or tab, with its sound), **Location** (web), and **Keep screen awake** on Main Output (desktop app too). Node buttons now say what they did. New example: **Light Painter**.
- **Control pack:** **Random** gains Walk, Shuffle and Weighted kinds and an Index output; **Counter**'s Step can be wired (an accumulator); **Changed** gains By at least; new **Chance**, **Repeat**, **Histogram** and **Cue List**. Text controls can be multi-line. New example: **Restless Shapes**.
- **Reference for language models:** `docs/LLM_REFERENCE.md`, served at latch.design/llms.txt and /llms-full.txt: the flow format and every node in one file, generated from the code, so an LLM can write flows people paste into LATCH. Docs reorganised: public docs in `docs/`, maintainer and agent notes in `docs/agents/`.
- **Recording:** a **Record** button under Main Output records the output and its sound in one click; new **Record Video** (video or PNG sequence, to a folder or a zip) and **Record Audio** (compressed or lossless WAV) nodes; Video Player's sound now plays through LATCH's output, so recordings include it, and it has an Audio output.
- **Output windows:** new **Output Window** node puts a texture on another screen or a projector, fullscreen, kept awake, and steerable by touch; it keeps running when the editor is covered. Main Output gains **Fullscreen** and **Perform** (the output beside the Control Panel, fullscreen; Esc returns). The Control Panel's Back to Editor button works again.
- **Presets and scenes:** save a node's settings as a named preset (Properties panel) and recall, rename or delete it; save the Control Panel's controls as scenes, recall them with a click, and morph between two with a slider; new **Scene Morph** node automates the morph. Both are saved in the flow and its file.
- **Mixing and space:** new **Mixer** (four channels with level, pan, mute, solo and meters), **3D Panner** (HRTF, heard from a 3D Camera with Audio listener on) and **Noise (audio)** (white, pink, brown).
- **Audio Player / Sampler:** loop points, reverse, scrubbing with Position (and a Position output), pitch without changing speed, and recording from a wired sound.
- **Looper:** record a loop from any sound, then play, overdub layers on top, stop or clear; a Metronome's Bar keeps loops to whole bars.
- **SFZ Instrument:** play SFZ sample instruments from a chosen folder or a URL, on the shared bellows engine.
- **Audio Features, Loudness (LUFS) and Key Detect:** sample-accurate analysis (brightness, noisiness, onsets, timbre; broadcast loudness and true peak; musical key) through a new gap-free audio tap. Audio Analyzer gained Attack and Release on its level.
- **Note Pattern:** write melodies as text in a subset of Tidal's mini-notation (groups, chords, rests, repeats, alternation, chance) and step through them from a Metronome.
- **Workstation WAV export:** Bellows Workstation renders a whole song to a 24-bit WAV offline, faster than real time, without interrupting what's playing.
- **Audio Code:** write your own effect or sound generator in JavaScript, run per sample block in an AudioWorklet, with P1–P4 inputs. Like Function, an imported flow asks before its code runs; output is limited to ±1.
- **CSV, XML, YAML and HTML Select:** read and write the common data formats (spreadsheets, feeds, config files) and pick text or links out of web pages with CSS selectors.
- **Split, Join and Batch:** step through a list one item at a time, gather items back into lists, or group a stream into batches and sliding windows.
- **Open File and Save File:** open a file from your computer as text, JSON, bytes or a URL, and save data back to a file you choose (in place in Chrome, Edge and the desktop app; as a download elsewhere).
- **Store:** remember a value by name across reloads and restarts, per flow or shared by all flows.
- **Catch Errors:** fires once when a node reports an error (and when it clears), with the message and which node, for every node or chosen ones.
- **CONDUYT Board:** drive a microcontroller running CONDUYT firmware over USB: an output pin (on/off or PWM), an input pin or sensor, a servo and a NeoPixel strip.
- **Stream Deck:** Elgato Stream Deck keys as triggers, with colours or a live image shown across the keys.
- **Four new examples:** Pattern Garden (a text melody with visuals that follow the sound and Key Detect naming its key), A Year of Weather (a table of temperatures played as a melody), Crushed Strings (a bitcrusher written in Audio Code) and Loop Station (an arpeggio that records itself into the Looper).
- **FFmpeg nodes (new category):** Convert (MP4, WebM, GIF, MP3, WAV), Trim and Probe, running ffmpeg.wasm in the browser and desktop app; FFmpeg downloads once on first use. Record Video gains a Last take output, and a GIF Maker example records your visuals into a GIF.
- **Five more examples:** Orbiting Sound (noise circling your head through the 3D Panner), Show Guardian (an installation that falls back to generated visuals when the camera fails and remembers when), Show Settings in YAML, Hardware Sketch (a CONDUYT board both ways) and Stream Deck Synth.
- **Palette:** nodes appear in every section they belong to (Audio Output under Outputs and Audio, and so on); the CV nodes that sat under Visual are now under OpenCV.
- **Desktop app top bar** no longer runs off the right edge on macOS: it now narrows by its own width, which leaves room for the window buttons.
- **Webcam** now turns the camera off when the flow stops or the last Webcam node is deleted or turned off (it used to stay on, camera light included).
- Updated three.js to r187 (needed by the coming avatar and camera features).

## 1.5.1: YOLO on WebGPU, a constellation for Inventory of a Room

- **YOLO runs on WebGPU** where the browser has it: YOLOv9-C went from 6.5 s to 0.5 s a frame.
- **YOLO weights download once** through the weight store, resume if interrupted, and show
  "downloading model n%" on the node. Before, every reload fetched the model again with no
  progress, which looked like a hang.
- **Switching YOLO models mid-flow** no longer fails with "Session already started".
- **Inventory of a Room:** everything named becomes a star in a growing constellation; a new
  name ripples through the picture, with an aurora and a bloom pass (replaces the 3D ring).

## 1.5.0: AI agents can build flows (WebMCP), 14 new example flows

### AI agent access (WebMCP)
- **Let an AI agent work in LATCH:** the new robot button in the header offers LATCH's editor to AI
  agents as tools. An agent can read the flow, search nodes, build and wire whole patches in one
  step, set controls, play and stop, read values and errors, and see Main Output. It follows WebMCP
  (`document.modelContext`), with a built-in polyfill where the browser has none.
- **Claude Code, Claude Desktop and Cursor** connect through the WebMCP local relay: turn on “Let
  desktop agents connect” and run the command shown (`claude mcp add latch -- npx -y
  @mcp-b/webmcp-local-relay@6.2.0 --widget-origin https://latch.design`).
- **Off by default, per tab.** Modes: Read only, Ask before changes, Allow edits. LATCH asks before
  an agent plays the flow, reads the output image or imports JSON. Pause, an activity list, and
  **Revert agent changes** live in the same menu. Every agent change is one undo step.
- Agents can't run code: Function and Expression nodes they add or edit, or import, stay disabled
  until you click Enable code. Tokens and passwords are masked in everything an agent reads, and an
  agent can't change where a node holding a saved token connects. See docs/AGENT_ACCESS.md.
- Agent access works on every page (including Controls). Custom shader uniforms an agent writes
  become ports straight away, and Revert agent changes still works after you turn agents off.

### Examples
- 14 new flows: **Inventory of a Room** (a gallery piece: YOLO sees the room and an operatic voice
  sings each new thing as you're redrawn in light), **Frutiger Aero**, Liquid Chrome, Pop Halftone,
  Signal Decay, Ink Mandala, YOLO Object Detector, Say What You See, Motion Ink, Duotone Poster Cam,
  Ghost Presence, Corner Constellations and Narrated Camera.
- Examples are grouped by interest (Start here, Showcase, Shaders & visuals, Camera & tracking, AI &
  voice, Music & sound, 3D & games, Data & network, Hardware) with filter chips. Frutiger Aero joins
  the empty-canvas starters.

- **Frutiger Aero is now a show-piece:** real soap bubbles that refract the sky with a rainbow
  film and a glint, a mirror lake, lens flare, bokeh, and aurora that swells with the music.
  It runs about three times faster than before.
- **Play the Room** replaces Blob Camera among the empty-canvas starters, with Blob Camera's
  inverted look.

### Music
- **New node: Bellows Workstation.** A whole piece of music from one seed: a song form (intro,
  verses, choruses, a break, an outro), Markov chord progressions, melodies built from motifs that
  repeat, vary and answer, Euclidean drums and bass, and several bellows instruments chosen by
  style (Lo-fi, House, Synthwave, Ambient, Folk, Techno, plus the bellows workbench moods Ember,
  Draw, Temper, Billow, Quench and Strike). The same seed always plays the same song,
  and it keeps evolving pass after pass. Energy brings parts in and out live; Kick, Snare, Hat,
  Chord, Section and note outputs follow the music for visuals.
- **New example: Seed Band.** Type a seed and a song plays, with a synthwave horizon that pumps with
  the kick, flashes on the snare and takes its colour from the melody.

### AI models
- **Image Captioning works again:** its old default (BLIP) was removed from Hugging Face. It now
  uses SmolVLM, which it shares with the VLA node, so the model loads once.
- **Depth Estimation** defaults to Depth Anything V2, and like Detect Objects (Live) it now asks
  before downloading its model. D-FINE and RT-DETR join the detection models.
- **Default means your choice:** a node set to "Default" uses the model you picked for that task in
  AI Models.
- Speech Recognition can choose its Whisper model. LLM downloads show in the loading indicator.
  Download progress no longer mixes between models during "Load all".
- transformers.js 4.3.2 (onnxruntime-web 1.31) and WebLLM 0.2.89, which adds newer chat models.
- **Models use your GPU when they can:** each model tries the right devices and precisions for this
  machine in order (for example, Depth now runs on the GPU in fp16) and falls back to the CPU on its
  own. "Use GPU" in AI Models is on by default; turn it off to stay on the CPU.
- **AI Models shows whether each model will run here** and why not ("needs WebGPU", "over memory"),
  where a loaded model runs, and each model's licence, with a badge when it limits use
  (non-commercial, terms apply). The "model needed" prompt shows the licence before downloading.
- Agents can list models, sizes, licences and fit (`latch_list_models`); loading stays with you.
- **New node: Segment Anything.** Point at something in an image or video and get its mask and a
  cut-out (SlimSAM, ~40 MB, on-device). Moving the point on a still image is fast.
- **LFM2-VL** joins Image Captioning and VLA: a faster GPU vision-language model (its licence limits
  commercial use above a revenue threshold, shown as a badge).
- Depth Estimation also outputs the raw depth values; live detection boxes glide between updates.
- **AI Models lists every model in one place** (MediaPipe too), filterable by what it does, with
  which flows use each one and what is already downloaded. A "Downloaded models" list shows sizes
  and last use, and frees space from models no flow uses.
- **Model downloads resume:** an interrupted download picks up where it stopped, and two tabs
  share one download (`@hackbuild/weights`). Models you already downloaded are kept.
- **Captions and text generation no longer hold up other models:** they run in their own worker, so
  Depth and object detection load and run while a caption is being written. Live AI nodes also pace
  themselves to how long inference takes, and back off further when the flow drops below 24 fps.

### Fixed
- Tidy (auto-arrange) packed nodes with an image preview too tightly when they weren't on screen.
- **Edits could vanish on reload** if you switched tabs within two seconds of changing a flow:
  autosave only wrote whichever flow was open when it fired. It now saves every changed flow, and
  saves the one you leave as you switch.
- **Play and Stop in the Controls view did nothing** (the status said LIVE at 0 fps): they only
  changed the label. They now start and stop the flow.
- Loading LATCH straight on the Controls page left the node catalog empty.
- Audio Analyzer: Smoothing is now capped at 0.99. At 1 the readings froze for good.

## 1.4.3: Flows library, close ≠ delete, share and paste single flows

### Flows
- **Flows button** in the header (next to Examples) opens the flow library, replacing the old Import
  and Export icons, which now live there.
- **Flow library:** a Flows tab in the sidebar lists every saved flow (newest first, searchable) with its
  node count and last edit. Click to open it in a tab; its menu renames, duplicates, exports one flow,
  copies its JSON, closes or deletes it. New / Import / Paste at the top, Export all at the bottom.
- **Closing a tab no longer deletes the flow.** It stays in the library; Delete there (with an
  “Export first” option) is the only way to remove one.
- **Share one flow:** the library and the tab menu export just that flow, and “Copy Flow
  JSON” puts it on the clipboard. **Paste a flow:** ⌘V / Ctrl+V with flow JSON on the clipboard opens it
  as a new tab (or use Paste in the library). Import opens whatever a file holds, one flow or many.
- Save keeps every flow in this browser without downloading a file each time.

### Fixed
- Assets tab: the filter chips wrap instead of running off the edge, the upload box no longer squeezes
  its text, and long file names truncate inside their cards.
- The Equalizer display spaced its bars linearly, so almost all music landed in the first bar (Rule 110
  Garden looked dead): bars are now log-spaced 40 Hz–16 kHz over a finer analysis.

## 1.4.2: Mouth Voice v2, 3D game nodes, model loading prompt, example placement

### Added
- **Load the models a flow needs:** pressing Play on a flow whose AI models aren't loaded shows a card
  naming them (with sizes) and offers to load them; a loading pill at the top lists everything still
  loading (models, trackers, samples) and clicking an entry jumps to its node.
- **Example flows: Insert or Open as New.** Insert now follows your cursor as an outline until you click
  where it goes (Esc cancels); Open as New puts it in its own tab, framed. Cards are one size with long
  descriptions trimmed, and the canvas zooms out further (to 10%) for big flows.
- **Synth preset dials:** the modelled instruments get Tone, Attack, Release, Length and Vibrato dials
  (whichever the instrument responds to), also on Bellows Instrument and Poly Voice in preset mode.
- **Bellows Singer melody modes:** more words than notes now loops the melody; "Make up a melody" writes a
  tune for any incoming text in a chosen key and scale. Sing It Back uses it.

### Fixed
- Speech to Text in voice-detection mode waited forever in a room with steady background noise: it now
  learns the noise floor and transcribes at least every Buffer Duration.
- Air Harp played on a metronome whatever you did; now each string your fingertip crosses plucks, the
  strings are drawn on the video, and the controls are written on screen.
- Hot reloads in development no longer print a duplicate-id warning for every node.


### Mouth Voice v2
- **Calibrate to your face:** new **Mouth Calibrate** node runs a guided minute (relax, then hold ah, ee,
  oo, oh, eh) and saves your shapes in the flow. Wire its Calibration into Mouth Voice and vowels are
  matched against your own mouth instead of an average one.
- Sharper reading from the inner-lip outline (wire Face Landmarks), with a resting mouth width learned
  on the fly. Lip consonants: p (puffed cheeks, then open), b (hum, then open), w, sh, alongside m, v, th.
- Experimental: Read Tongue From Video guesses tongue height from inside the open mouth.
- Two flows: **Mouth to Voice** (basic) and **Mouth to Voice (calibrated)**.

### 3D
- New nodes: **Instances 3D** (one shape hundreds of times in one draw call; grid, ring, spiral, line,
  random or your positions; heights and colours from data), **Point Stream 3D** (endless stream for
  asteroids, stars, rain; speeds up as points pass; optional player hit test), **Collide 3D**,
  **Key Input** (arrow keys / WASD as axes, Space, a custom key) and **Text Overlay** (scores, captions).
- Audio Analyzer has a **Spectrum** output (32 bands, 0 to 1).
- Primitives cast and receive shadows.
- New flows: **Build a 3D Scene**, **Sound City**, **Warp Tunnel**, **Hold It in Your Hand** and
  **Comet Dodge**, a 3D game made only of nodes (now on the empty-canvas starters).

## 1.4.1: Synth on bellows, tracking nodes, example flows, drag fix

### Fixed
- **Dragging a node from the sidebar could lock up the editor** (grab cursor stuck, no clicks until a
  reload). The sidebar no longer uses the browser's drag and drop: the drag is tracked with pointer
  events, shows the node's name under the cursor, and drops where you release over the canvas.
  Releasing anywhere else, or pressing Escape, cancels it. Tap or click still adds at the center.
- **Keyboard to Synth notes could sustain forever.** Holding two keys and letting go left the first
  note ringing: the Synth released only the latest note, its clean-up timer could drop a newer note,
  and the Synth panel ran a second copy of every note straight to the speakers. The keyboard now
  releases everything when the window loses focus, frees the exact note a computer key started, and
  falls back to the key still held when you let go of one.

### Changed
- **Synth now plays bellows underneath.** Same simple panel and the same six instruments, plus twelve
  modelled ones (electric piano, organ, nylon guitar, harp, cello, flute, brass, marimba, kalimba, FM
  bell, choir, analog lead, acid bass, motion pad). Sine, Moog Bass, Warm Pad and Pluck still follow
  the envelope and filter knobs. The Pad's Voices knob is gone (detune sets the width).
- Bellows Instrument and Synth move to the new note when it changes while the gate is held (legato).

### New nodes
- **Blob Tracker:** the blob-tracking look. Boxes, ids, coordinates and connecting lines snap onto
  whatever moves (or bright/dark areas), in outline, corner, invert or tinted styles. Outputs the blobs,
  their count, how much of the frame is moving, the biggest blob's position and a trigger on each new
  blob, so movement can play sound.
- **Tracking Overlay:** draws MediaPipe hand, pose or face tracking over the video as a texture (tech
  HUD with square joints, bracketed tags and fingertip coordinates, neon glow, or dots), with an
  optional big label or note name. MediaPipe Hand gains an **All Hands** output to draw every hand.

- **Mouth Voice:** your mouth shape, read by face tracking, becomes the articulatory voice. How open,
  how rounded and how spread your lips are picks the nearest vowel (ee, ih, ay, eh, a, ah, uh, aw,
  oh, oo), the voice's jaw, lip and tongue settings follow your mouth between vowels, pressed lips hum,
  lower lip under the teeth gives v and the tongue out gives th. The **Mouth to Voice** sample wires it
  up with eyebrow pitch and a HUD that labels the sound you are making.

### Easier to find
- **Header works on small screens:** labels collapse to icons step by step and the flow name truncates
  instead of wrapping; the icon actions and GitHub link stay on desktop and tablet, folding into a More
  menu only at phone widths. Nothing is cut off at any width.
- An **Examples** button (graduation cap) in the header and a **Browse all example flows** button on the empty canvas
  open the full list (the explorer tab is now called Example Flows, unfiltered when opened this way).

### New sample flows
- **Air Harp:** your fingertip plays a harp in the air (hand tracking, notes snapped to D dorian, a
  pad chord that follows your hand each bar, a granular glass cloud scrubbed by moving sideways, ladder
  filter, tape delay and plate), with a tech HUD drawing your hand and the note it plays.
- **Sing With Your Face:** open your mouth and the bellows voice sings the next syllable of the lyrics
  while a choir holds the chord; raise your eyebrows to sing higher. Neon face HUD.
- **Sing It Back:** speech recognition and a sentiment model, both in the browser; a singing voice sings
  your sentence back, with more reverb the sadder it sounds.
- **Depth Mirror:** a depth model turns the webcam into a depth camera that warps the image, pushed by
  the room's bass and highs.
- **Rule 110 Garden:** an L-system kalimba melody and a Rule 110 hi-hat, retuned to just intonation.
- **Blob Tracking Cam**, **Play the Room** (motion strikes a marimba), **Skeleton HUD**.
- For beginners: **Your First Sound**, **Play the Keyboard**, **Type and It Talks**, **See Your Voice**,
  **Endless Melody**.
- The empty-canvas picker now offers Your First Sound, Blob Tracking Cam, Air Harp, Sing With Your
  Face, Rule 110 Garden and Endless Melody.

## 1.4.0: bellows as a node family

Needs bellowsjs 0.5.2 (direct inputs/outputs and the filter effect).

**Breaking for bellows flows:** bellows nodes are now heard only through their Audio output, like
every other LATCH sound source. A flow saved with 1.3.0 is silent until each bellows node's Audio is
wired to an Audio Output (muting that output now silences it). The Reverb Send control is gone (its
shared reverb played past the wire); put a Bellows Reverb in the chain instead. The Chords & Arpeggio
and MIDI Keyboard starters are wired this way.

### New
- **Audio out on every bellows sound node** (Instrument, Chord/Poly Voice, Singer, Speak and all the
  new ones). Its sound goes only down the wire, so bellows runs through any LATCH audio node,
  analyzer or Audio Output.
- **Bellows effects as nodes:** Filter (low/high/band-pass, notch, shelves, bell, Moog-style ladder),
  Reverb (hall, plate), Delay (stereo, tape, multitap), Dynamics (compressor, limiter, gate, transient
  shaper), Modulation (chorus, flanger, phaser, tremolo, auto-pan, ring mod, frequency shifter),
  Saturator, 6-band EQ and Spectral (pitch shift, freeze, blur, robotize, whisper, denoise). They take
  any LATCH audio in (oscillators, the mic, other bellows nodes), and key parameters (cutoff,
  resonance, mix, drive, semitones…) can be wired from LFOs and envelopes.
- **Bellows SoundFont:** play any .sf2 file (upload or URL), choose an instrument by preset number,
  play notes, held notes or whole chords.
- **Bellows Voice Keys:** the singing voice as a keyboard instrument. Lyrics mode sings the next
  syllable of your words on each key (consonants, held vowel, closing consonants on release); Vowel
  mode sings a chosen vowel on every key; optional legato glides.
- **Bellows Beatbox:** eight beatbox grooves or your own step pattern, from the physical voice model.
- **Bellows Granular:** any audio file as a granular instrument (position, grain size, density,
  spray, pitch; wireable for scrubbing and freezing).
- **Bellows Tuning:** retune all bellows sound to N-EDO, 12-note just intonation or a Scala file.
- **Chord Detect**, **Cellular Rhythm** (Rule 30/90/110 drum patterns) and **L-System Melody**.
- Singer and Speak pronounce words with the CMU dictionary by default (shipped in 1.3.0).

### Fixed
- Dragging a node from the sidebar onto an empty canvas did nothing: the starter-flow picker
  covering the canvas refused the drop. It now accepts it.

## 1.3.0

Existing flows open and wire exactly as before: no node, port or control was removed or renamed,
and no control default changed. On desktop, your saved flows, assets, Control Panel layouts and
preferences move to the new app storage automatically on first launch.

### New
- **Voice nodes (bellows-voice):** `Bellows Singer` sings lyrics to notes (with accents) and
  `Bellows Speak` turns text into speech. Both can output mouth shapes (jaw, lips, tongue…)
  to drive visuals. Words are pronounced with the CMU Pronouncing Dictionary by default
  (Dictionary Pronunciation toggle), so vowels, stress and irregular words sound right;
  `/IPA/` between slashes sets a word's sounds directly.
- **12 new starter flows** (20 in total), grouped by who they're for: Spinning Kaleidoscope,
  Audio-Reactive VJ Loop, Webcam Edge Detection, Generative Melody, Chords & Arpeggio,
  Mic Scope & Tempo, Face-Controlled Glitch, Local LLM Poem, Spinning 3D Torus, Fetch Live
  JSON, CLASP Relay Loopback, MQTT Listener, MIDI Keyboard Instrument. Each card says what it
  needs (camera, mic, MIDI, network…).
- **Tidy graph** (Shift+Alt+L): auto-arranges the selection or the whole flow; undoable.
- **Import safety:** opening a flow file that contains code (Function / Expression nodes)
  shows what it contains and opens it with code disabled unless you choose to trust it.
- **Desktop:** Bluetooth and serial now show a real device picker instead of silently
  choosing the first device.

### Improved
- **bellows** updated to 0.5: no more stuck channels, stale preset settings, or zipper noise
  on parameter changes; Stop → Play is reliable.
- **Control Panel:** "Expose to Control Panel" works; layouts are per flow (deleting a node
  in one flow no longer clears controls in another); touch and keyboard support; a
  duplicated flow gets its own independent panel.
- Nodes show at most 8 controls inline, with the rest in Properties.
- Keyboard focus rings are back across the app; many contrast fixes.
- Code and shader edits are undoable.

### Fixed (may change how some flows behave — in the intended direction)
- Inputs that take several wires (e.g. 3D Scene objects) now receive all of them, not just
  the last one.
- Step Sequencer plays step 1 on the first clock after start/reset (it used to skip it).
- Delay, Gate and Metronome pass triggers as pulses — a delayed or gated trigger no longer
  gets stuck high, so downstream nodes fire every time.
- Counter's Set input applies when its value changes (a constantly wired Set used to pin the
  count).
- Envelopes reach sustain; held triggers no longer retrigger synths, timers or AI nodes
  every frame.
- 3D lights, materials and geometry are no longer rebuilt every frame; Texture Display
  displays.
- Deleting an effect no longer silences the oscillator feeding it.
- The first trigger after a network reconnect (MQTT, WebSocket, CLASP) is no longer lost;
  CLASP re-subscribes after reconnecting and no longer leaks connections.
- Spring, Slew, Tween and Integral recover from a bad (NaN) input instead of freezing.
- Quantize keeps full precision on large numbers.
- Flows that use only bellows instruments (e.g. Chords & Arpeggio) are no longer silent.
- Many smaller node fixes across data, math, logic, string, timing, audio, visual and I/O.

### Desktop & platform
- Electron 43 (supports macOS 12 and later), served from a secure `app://` origin with
  sandboxing, a content security policy and a reduced native bridge.
- `npm install` no longer pulls the native ML binaries that blocked Android/Termux (#1) —
  ~300 MB less on every install (they were never used; the browser build stubs them).
- macOS: local/unsigned builds are signed as LATCH itself, so the camera and microphone
  permission prompt appears.
- MediaPipe is pinned to a fixed version instead of `@latest`.
- Dependency security updates.

### Known limitations
- Subflows can be built and grouped but do not execute yet.
- The Control Panel layout is stored in the app, not inside exported flow files.
- AI model downloads cached by the old desktop build are re-downloaded once.
