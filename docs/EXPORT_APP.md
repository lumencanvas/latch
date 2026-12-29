# Exporting a flow as an app

**Export App** makes a flow a program of its own: open it and the flow plays, with no editor, no
browser and nothing else to install. It's for handing a piece to a gallery, leaving it on a
computer at a venue, or giving it to a friend.

It's in the LATCH desktop app, from the first version after 1.20.1. On the web, use **Export player file** or **Copy player link**,
which open the flow at latch.design.

## Making one

1. Right-click the flow's tab and choose **Export App…**. It's there when the flow has a **Main
   Output**, which is what the app shows.
2. Choose how it shows: **In a window**, **Full screen**, or **Kiosk**, which visitors can't close
   (hold Ctrl+Shift+Q, ⌘⇧Q on a Mac, for two seconds to leave).
3. If the flow or its connections hold passwords or keys, LATCH lists them. None goes along unless
   you tick it: whoever has the app can read the ones in it.
4. Choose a folder.

You get an app on a Mac (`Lobby Wall.app`), or a folder on Windows and Linux with the program in it.
Keep that folder together. LATCH never replaces one that's there: a second export is `Lobby Wall 2`.

Try it with **Play natively** first (the button beside Stop). The app plays the flow with the same
engine, so what works there works here.

## What's in it

Only what the flow uses:

- the flow, and the files it takes from your asset library
- its custom nodes and its connections
- the serial interface, Stream Deck or Bluetooth device you picked this session. A USB interface is
  found wherever it's plugged in.
- the libraries its nodes run on: FFmpeg, MediaPipe, ONNX Runtime, the emulator's cores, Zonos3 mini's engine

A small flow makes an app of about 60 MB, and one that uses all of those about 200 MB.

**AI models aren't in it.** The app downloads the ones it uses the first time it needs them, and keeps
them. Open it once with internet before you take it somewhere without.

## Opening it on another computer

- It runs on the kind of computer it was made on: a Mac with Apple Silicon makes apps for those.
- **On a Mac**, one that arrives by download or AirDrop is held back, since it isn't signed by a
  registered developer. Open it once, then allow it in **System Settings → Privacy & Security → Open
  Anyway**.
- **On Windows**, SmartScreen may ask: **More info → Run anyway**.
- The first time the flow uses a camera, the microphone or Bluetooth, the system asks the person at
  that computer.
- A camera or microphone you picked is looked for by its name. If it isn't there, the app uses that
  computer's own.
- Files it saves go to that person's Downloads.
- What it keeps between runs (a **Store**'s values, what a **Character Chat** remembers) starts empty. It's
  kept for that person, under the flow's id in `latch-shows`, so a newer export of the same flow goes on
  where the last one was. That folder is in `~/Library/Application Support` on a Mac, `%APPDATA%` on Windows
  and `~/.local/share` on Linux. Delete it to start over.
- If it can't play, it says why in a box. A kiosk doesn't, so that whatever restarts it isn't held up:
  open it from a terminal to read what it says.

## From a terminal

`latch`, the native player, makes the same apps:

```bash
latch export my-show --to ~/Desktop --name "Lobby Wall"
```

`my-show` is a flow file, or a folder with a flow and its settings. The
[native README](../native/README.md#play-a-show) lists them.
