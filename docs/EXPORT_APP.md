# Exporting a flow as an app

**Export App** makes a flow a program of its own: open it and the flow plays, with no editor, no
browser and nothing else to install. It's for handing a piece to a gallery, leaving it on a
computer at a venue, or giving it to a friend.

It's in the desktop app (version 1.21 or later) and at latch.design.

## Making one

1. Open **Share**, at the right of the flow tabs, and choose **Export App…**. The flow needs a **Main
   Output**, which is what the app shows.
2. Choose how it shows: **In a window**, **Full screen**, or **Kiosk**, which visitors can't close
   (hold Ctrl+Shift+Q, ⌘⇧Q on a Mac, for two seconds to leave).
3. If the flow or its connections hold passwords or keys, LATCH lists them. None goes along unless
   you tick it: whoever has the app can read the ones in it.
4. Choose a folder. On the web, choose which system it's for instead, and it's saved as a zip: see below.

You get an app on a Mac (`Lobby Wall.app`), or a folder on Windows and Linux with the program in it.
Keep that folder together. LATCH never replaces one that's there: a second export is `Lobby Wall 2`.

Try it with **Play natively** first (the button beside Stop). The app plays the flow with the same
engine, so what works there works here.

## On the web

The web app can make an app for any system, whichever you're on: a Windows one from a Mac, say. It downloads LATCH's
player first (about 30 MB, and more when the flow uses video or AI), and keeps it for next time. Your flow isn't
uploaded: the app is made in the browser.

- **On a Mac**, open the zip and move the app out of it. **On Windows and Linux**, unzip the folder and open the program in it.
- The app uses the camera and microphone of the computer it's on, by name when it has the one you picked.
- If the export says a node won't run on a system, LATCH's player has no library for it there. On an Intel Mac that's
  MediaPipe, the emulator and the AI models.

## What's in it

Only what the flow uses:

- the flow, and the files it takes from your asset library
- its custom nodes and its connections
- the serial interface, Stream Deck or Bluetooth device you picked this session. A USB interface is
  found wherever it's plugged in.
- the libraries its nodes run on: FFmpeg, MediaPipe, ONNX Runtime, the emulator's cores, Zonos3 mini's engine

A small flow makes an app of about 60 MB, and one that uses all of those about 200 MB.

On a Mac the show is inside the app's `Contents/PkgInfo`. Leave the app as it is: change any other file in it
and macOS won't open it. Its icon is LATCH's.

**AI models aren't in it.** The app downloads the ones it uses the first time it needs them, and keeps
them. Open it once with internet before you take it somewhere without.

## Opening it on another computer

- It runs on the kind of computer it was made for. The desktop app makes them for its own kind: a Mac with Apple
  silicon for those. The web app asks.
- **On a Mac**, it opens like any app from the web: macOS says where it came from and asks if you're sure.
  Then the app asks for itself, once: *Play “Lobby Wall”?*, with the devices the show uses. Apple has
  checked LATCH's player, but not the show you put in it, so whoever opens it decides. The Mac that made it
  isn't asked.
- **On Windows**, SmartScreen may ask: **More info → Run anyway**.
- The first time the flow uses a camera, the microphone or Bluetooth, the system asks the person at
  that computer. A Mac knows every exported app as **LATCH Player**, so allowing the camera for one show
  allows it for them all.
- A camera or microphone you picked is looked for by its name. If it isn't there, the app uses that
  computer's own.
- Files it saves go to that person's Downloads.
- What it keeps between runs (a **Store**'s values, what a **Character Chat** remembers) starts empty. It's
  kept for that person, under the flow's id in `latch-shows`, so a newer export of the same flow goes on
  where the last one was. That folder is in `~/Library/Application Support` on a Mac, `%APPDATA%` on Windows
  and `~/.local/share` on Linux. Delete it to start over.
- If it can't play, it says why in a box. A kiosk doesn't, so that whatever restarts it isn't held up:
  open it from a terminal to read what it says.

## Apps made before 1.22

A Mac holds back one that arrives by download or AirDrop. Export it again, or open it once and allow it in
**System Settings → Privacy & Security → Open Anyway**. The same goes for one you make with a `latch` you
built yourself.

## From a terminal

`latch`, the native player, makes the same apps:

```bash
latch export my-show --to ~/Desktop --name "Lobby Wall"
```

`my-show` is a flow file, or a folder with a flow and its settings. The
[native README](../native/README.md#play-a-show) lists them.
