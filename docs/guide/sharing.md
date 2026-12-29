# Sharing and showing

**Share**, at the right of the flow tabs, has all of these for the flow that's open. So does a right-click on any
flow's tab, and its menu under **Flows** in the sidebar.

| To | Use | They need |
|---|---|---|
| let someone play it | **Copy player link** | a browser |
| send it as a file | **Export player file…** | a browser and the internet |
| let someone change it | **Export flow file…** or **Copy flow JSON** | LATCH |
| leave it running somewhere | **[Export App…](../EXPORT_APP.md)** | nothing else |
| run an installation from LATCH | **[Kiosk mode](../KIOSK.md)** | the desktop app |

The player items are there when a flow can be played, and Export App in the desktop app when the flow
has a Main Output.

## Links

A player link holds the whole flow. It isn't uploaded: the flow is in the part of the address after the
`#`, which browsers don't send. That makes long flows long links, and some chat apps cut those. LATCH
says when a file is the safer choice.

Files from your asset library don't fit in a link. LATCH names the nodes that would go without theirs.

## Into another app on the same computer

**Syphon / Spout Out** sends a texture to Resolume, MadMapper, OBS, TouchDesigner and other apps while the flow plays,
and **Syphon / Spout In** brings one of theirs into a flow. They use Syphon on a Mac and Spout on Windows, in the
desktop app and in exported apps. If a picture is upside down, turn on **Flip**.

## Passwords and keys

Player links and files always go without the passwords and keys in your flow's settings. **Export flow file**
and **Export App** list what they found and let you choose. A flow file never has your connections in it;
an exported app does, so its list has theirs too.

LATCH can't find a key typed into the code of a Function or Shader node. Keep those out of flows
you share.

## Flows you get from others

A flow can hold code, and it can use a camera or a device you've already allowed LATCH: the browser may
not ask again. LATCH says what a file can do when you open it, and nothing starts until you press Play.
Open flows from people you trust.
