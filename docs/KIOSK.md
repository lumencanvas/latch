# Kiosk mode (desktop app)

Kiosk mode is for installations: a gallery piece, a lobby wall, a projection that runs all week.
LATCH plays one flow with its Main Output filling a display, keeps the machine awake, and starts
the flow again if it stops. There is nothing on screen a visitor can press to quit it.

It is in the desktop app only. A browser tab can't keep a machine awake, fill a display or
restart itself.

## Setting it up

In **Settings → Kiosk**:

- **Flow**: the flow to play. If it has a Main Output, that fills the screen; without one, the
  flow's Control Panel does, its controls usable but not its layout, Play/Stop or the editor.
- **Display**: which screen it fills. The main display is the default.
- **Play It Natively**: plays the flow in LATCH's native player instead of the editor's page. See
  [below](#playing-it-natively).
- **Start Kiosk Mode When LATCH Opens**: every launch goes straight into the flow.
- **Open LATCH at Login** (macOS and Windows): with the setting above, a machine that is switched
  on comes up playing.
- **Start kiosk mode** tries it now.

From a terminal or a startup script you can also launch it with the flag:

```sh
# macOS
/Applications/LATCH.app/Contents/MacOS/latch --kiosk "Lobby wall"
# Windows
latch.exe --kiosk "Lobby wall"
```

The flag takes a flow's name or id. Without one, it plays the flow chosen in Settings. If LATCH is
already open, kiosk mode starts in that one.

### Playing it natively

The native player is LATCH's engine as a program of its own, with no browser under the flow. The
editor stays loaded but hidden, and comes back when you leave kiosk mode. The way out, the watchdog
and the remembered devices below work the same.

- The flow needs a **Main Output**: the native player has no Control Panel to show.
- Try the flow first with **Play natively**, the button beside Stop. Some nodes look for things only
  the editor's page has; a node that can't run says why on its badge.
- What it keeps between runs (a **Store**'s values, what a **Character Chat** remembers) is apart from what
  the editor keeps, so a visitor count starts from nothing the first time. It outlives restarts, and
  goes when you delete the flow.
- Bluetooth devices aren't reopened, natively or in the page: they need a person to choose them.

## Leaving it

Hold **Ctrl+Shift+Q** (**⌘⇧Q** on a Mac) for two seconds. While kiosk mode runs:

- Quit, close, reload and Escape do nothing, and the editor's shortcuts are off.
- On Windows and Linux, shutting down or logging out still closes LATCH normally.
- On a Mac, kiosk mode also hides the menu bar and turns off Force Quit and the power key's
  Shut Down panel. Leave kiosk mode first, or shut down from a schedule or a script (those still
  quit LATCH normally).

## When something goes wrong

The flow is watched:

- If the page or the native player crashes, or the engine makes no frame for ten seconds, LATCH
  starts it and plays the flow again.
- After five restarts in ten minutes it stops trying, and leaves kiosk mode so the problem can be
  seen. The reason is shown on screen and in Settings → Kiosk.

## Devices

Serial and HID devices you pick in LATCH's device chooser are remembered (by their USB ids) and
listed in Settings → Kiosk, where you can forget them.

Only kiosk mode reopens them after a restart without asking. Outside it, LATCH asks as it always
has, so a flow someone sends you can't use your devices by itself.

- **DMX Out** finds its interface again by the USB ids saved when you chose it. A flow made
  before 1.13 has none saved: choose the interface once with the button.
- **Stream Deck** reopens the one deck it is allowed.
- With two identical interfaces and no serial numbers to tell them apart, choose again.
- Many USB serial adapters share the same chip and USB ids (FTDI's, for one). If the DMX interface
  is missing and another adapter with the same chip is allowed, DMX Out can open that one
  instead: keep only the interfaces the piece uses plugged in.

## Before you leave it running

- Turn off system updates that restart the machine, screen savers and display sleep.
  LATCH keeps the display awake, but the operating system's own schedules still apply.
- Run it for a while first. The flow's own memory use is what most often ends a long run: big
  video files, models loaded and unloaded, growing lists.
