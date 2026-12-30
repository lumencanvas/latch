# LATCH: reference for language models

LATCH (Live Art Tool for Creative Humans) is an open-source, node-based environment for live visuals,
sound, interaction and devices. It runs in the browser at https://latch.design and as a desktop app. A
*flow* is a graph of nodes joined by wires; pressing Play runs it every frame.

This document is generated from LATCH's own node definitions. It describes the flow file format,
how wires and values behave, all 411 built-in nodes, and complete example flows. With it, a
model can write a flow that someone pastes into LATCH and plays.

## How to hand a flow to someone

Write one JSON document in the format below. They can:

- paste it on the LATCH canvas (Ctrl/Cmd+V), or use Flows → Paste flow JSON;
- or save it as `name.latch.json` (Import takes `.json` files; it's what LATCH's own export writes)
  and use Flows → Import.

It opens as a new tab. LATCH shows a summary of anything that runs code or uses the network before
it runs. Then they press Play.

An agent that can call tools can instead build the flow live in the person's open LATCH tab through
its WebMCP tools (search nodes, add and wire them, set controls, play, read values), once the person
turns agent access on: https://github.com/lumencanvas/latch/blob/main/docs/AGENT_ACCESS.md

## Flow file format (version 2)

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "my-flow",
    "name": "My flow",
    "kind": "main",
    "nodes": [
      { "id": "lfo1", "type": "lfo", "version": 1, "controls": { "frequency": 0.5 } },
      { "id": "scope1", "type": "oscilloscope", "version": 1, "controls": {} }
    ],
    "edges": [
      { "id": "e1", "from": "lfo1:value", "to": "scope1:signal" }
    ]
  },
  "layout": {
    "nodes": {
      "lfo1": { "x": 0, "y": 0 },
      "scope1": { "x": 320, "y": 0 }
    }
  }
}
```

Rules:

- `nodes[].type` is a node id from the reference below. `nodes[].id` is yours: unique, and only
  letters, digits, `_` and `-` (no `:`).
- `controls` holds control values by control id. Leave a control out to use its default. Use the
  value types shown (numbers as numbers, toggles as `true`/`false`, selects as one of the listed
  option values, colours as `"#rrggbb"` unless a control shows an `[r, g, b]` default).
- An edge goes from an **output** port to an **input** port: `"from": "<nodeId>:<outputId>"`,
  `"to": "<nodeId>:<inputId>"`. An output can feed many inputs; an input takes one wire unless it
  is marked "takes several wires" (a 3D scene's `objects`).
- A wired input replaces the control of the same id where one exists, every frame.
- `layout.nodes` places each node on the canvas (pixels). About 320 px between columns and 200–400
  px between rows keeps nodes from overlapping. A `label` there renames a node on the canvas.
- `version` is the node's data version: 1, unless the node's entry below gives another.
- Unknown node types are kept as placeholders and wires to unknown ports are dropped, so check every
  id against this reference.

## How values move

- **Every frame** (about 60 times a second while playing) each node runs once, in wire order, and
  reads its inputs' latest values.
- **Triggers** are events: a trigger output is `1` for one frame and `0` otherwise, and trigger
  inputs react to the change from low to high. Two triggers on back-to-back frames read as one.
- **Textures** (images on the GPU) flow between visual nodes; a chain of effects ends in
  `main-output` to be seen. **Audio** ports carry live sound; end audio chains in `audio-output` to
  be heard. **Video** ports carry a playing video element (camera, video file); most visual effects
  take a `texture`, which camera and video nodes also output.
- Numbers flow freely: map ranges with `map-range` or `remap`, smooth with `smooth`, and
  display any value with `monitor`.
- Positions in visuals are 0–1 with the origin at the bottom left, like shader coordinates.

### Port types

`trigger`, `number`, `string`, `boolean`, `audio`, `video`, `texture`, `data`, `array`, `any`, `scene3d`, `object3d`, `geometry3d`, `material3d`, `camera3d`, `light3d`, `transform3d`, `device`, `physics`. An input of type `any` accepts everything.

| Output type | Also connects to (besides the same type) |
|---|---|
| `trigger` | `any` |
| `number` | `string`, `boolean`, `data`, `any` |
| `string` | `data`, `any` |
| `boolean` | `number`, `string`, `data`, `any` |
| `audio` | `any` |
| `video` | `any` |
| `texture` | `any` |
| `data` | `string`, `any` |
| `array` | `data`, `any` |
| `any` | `trigger`, `number`, `string`, `boolean`, `audio`, `video`, `texture`, `data`, `array`, `scene3d`, `object3d`, `geometry3d`, `material3d`, `camera3d`, `light3d`, `transform3d`, `device`, `physics` |
| `scene3d` | `any` |
| `object3d` | `any` |
| `geometry3d` | `any` |
| `material3d` | `any` |
| `camera3d` | `any` |
| `light3d` | `any`, `object3d` |
| `transform3d` | `data`, `any` |
| `device` | `any` |
| `physics` | `any` |

### Nodes with extra ports

- `shader` runs GLSL from its `code` control (Shadertoy-style `mainImage`, with `iTime`,
  `iResolution`, `iMouse`, `iChannel0`–`iChannel3`). Each `uniform float u_name;` in the code
  becomes a number input; list them in the node's controls as
  `"_dynamicInputs": [{ "id": "u_name", "type": "number", "label": "Name" }]` so wires to them load.
- `dispatch` declares its outputs in `"_dynamicOutputs"` the same way.

## Things that commonly go wrong

- Wiring to a control id that has no input port: only the inputs listed for a node can be wired.
- Forgetting the end of a chain: visuals need `main-output`, sound needs `audio-output`.
- Feeding a `video` port into a `texture` input: use the camera's `texture` output instead.
- Expecting a trigger held at 1 to fire every frame: it fires once, on the rise.
- Camera, microphone, MIDI, Bluetooth and network nodes need permission or hardware; say so to the
  person and offer a version without them when you can.

## Example flows

Complete flows from LATCH's example gallery, in the file format above.

### LFO Waveform

Watch a low-frequency oscillator sweep on a live scope — the basis of modulation

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "lfo-scope",
    "name": "LFO Waveform",
    "kind": "main",
    "description": "Watch a low-frequency oscillator sweep on a live scope — the basis of modulation",
    "nodes": [
      {
        "id": "sn-1",
        "type": "lfo",
        "version": 1,
        "controls": {
          "frequency": 0.5,
          "waveform": "sine"
        }
      },
      {
        "id": "sn-2",
        "type": "oscilloscope",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "sn-1:value",
        "to": "sn-2:signal"
      }
    ]
  },
  "layout": {
    "nodes": {
      "sn-1": {
        "x": 0,
        "y": 0
      },
      "sn-2": {
        "x": 300,
        "y": 0
      }
    }
  }
}
```

### Threshold Switch

Drag the slider: a Compare decides whether the Switch passes the value or a fallback 0

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "value-threshold",
    "name": "Threshold Switch",
    "kind": "main",
    "description": "Drag the slider: a Compare decides whether the Switch passes the value or a fallback 0",
    "nodes": [
      {
        "id": "sn-1",
        "type": "slider",
        "version": 1,
        "controls": {
          "value": 0.7
        }
      },
      {
        "id": "sn-2",
        "type": "compare",
        "version": 1,
        "controls": {
          "operator": ">=",
          "b": 0.5
        }
      },
      {
        "id": "sn-3",
        "type": "constant",
        "version": 1,
        "controls": {
          "value": 0
        }
      },
      {
        "id": "sn-4",
        "type": "switch",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-5",
        "type": "monitor",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "sn-1:value",
        "to": "sn-2:a"
      },
      {
        "id": "se-2",
        "from": "sn-2:result",
        "to": "sn-4:condition"
      },
      {
        "id": "se-3",
        "from": "sn-1:value",
        "to": "sn-4:true"
      },
      {
        "id": "se-4",
        "from": "sn-3:value",
        "to": "sn-4:false"
      },
      {
        "id": "se-5",
        "from": "sn-4:result",
        "to": "sn-5:value"
      }
    ]
  },
  "layout": {
    "nodes": {
      "sn-1": {
        "x": 0,
        "y": 0
      },
      "sn-2": {
        "x": 300,
        "y": 0
      },
      "sn-3": {
        "x": 300,
        "y": 200
      },
      "sn-4": {
        "x": 600,
        "y": 0
      },
      "sn-5": {
        "x": 900,
        "y": 0,
        "label": "Passed value"
      }
    }
  }
}
```

### Neon Static

Drifting noise recoloured through an ice palette, blooming with glow on a curved CRT with film grain; Analyze Image reports how bright the screen is

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "neon-static",
    "name": "Neon Static",
    "kind": "main",
    "description": "Drifting noise recoloured through an ice palette, blooming with glow on a curved CRT with film grain; Analyze Image reports how bright the screen is",
    "nodes": [
      {
        "id": "ns-1",
        "type": "noise-texture",
        "version": 1,
        "controls": {
          "u_scale": 3,
          "u_speed": 0.6
        }
      },
      {
        "id": "ns-2",
        "type": "image-fx-color-map",
        "version": 1,
        "controls": {
          "palette": "ice",
          "u_repeat": 2
        }
      },
      {
        "id": "ns-3",
        "type": "image-fx-glow",
        "version": 1,
        "controls": {
          "u_threshold": 0.55,
          "u_intensity": 1.5
        }
      },
      {
        "id": "ns-4",
        "type": "image-fx-crt",
        "version": 1,
        "controls": {}
      },
      {
        "id": "ns-5",
        "type": "image-fx-film-grain",
        "version": 1,
        "controls": {
          "u_amount": 0.08
        }
      },
      {
        "id": "ns-6",
        "type": "main-output",
        "version": 1,
        "controls": {}
      },
      {
        "id": "ns-7",
        "type": "analyze-image",
        "version": 1,
        "controls": {}
      },
      {
        "id": "ns-8",
        "type": "monitor",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "ns-1:texture",
        "to": "ns-2:source"
      },
      {
        "id": "se-2",
        "from": "ns-2:texture",
        "to": "ns-3:source"
      },
      {
        "id": "se-3",
        "from": "ns-3:texture",
        "to": "ns-4:source"
      },
      {
        "id": "se-4",
        "from": "ns-4:texture",
        "to": "ns-5:source"
      },
      {
        "id": "se-5",
        "from": "ns-5:texture",
        "to": "ns-6:texture"
      },
      {
        "id": "se-6",
        "from": "ns-5:texture",
        "to": "ns-7:source"
      },
      {
        "id": "se-7",
        "from": "ns-7:brightness",
        "to": "ns-8:value"
      }
    ]
  },
  "layout": {
    "nodes": {
      "ns-1": {
        "x": 0,
        "y": 0
      },
      "ns-2": {
        "x": 340,
        "y": 0
      },
      "ns-3": {
        "x": 680,
        "y": 0
      },
      "ns-4": {
        "x": 1020,
        "y": 0
      },
      "ns-5": {
        "x": 1360,
        "y": 0
      },
      "ns-6": {
        "x": 1700,
        "y": 0
      },
      "ns-7": {
        "x": 1700,
        "y": 320
      },
      "ns-8": {
        "x": 2040,
        "y": 320,
        "label": "Screen brightness"
      }
    }
  }
}
```

### Light Painter

Drag on the output to paint glowing, colour-shifting trails; the canvas wipes itself every minute and the screen stays awake for an installation

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "light-painter",
    "name": "Light Painter",
    "kind": "main",
    "description": "Drag on the output to paint glowing, colour-shifting trails; the canvas wipes itself every minute and the screen stays awake for an installation",
    "nodes": [
      {
        "id": "lp-1",
        "type": "pointer",
        "version": 1,
        "controls": {}
      },
      {
        "id": "lp-2",
        "type": "shape-texture",
        "version": 1,
        "controls": {
          "u_size": 0.06,
          "u_softness": 0.04,
          "u_fill_color": [
            1,
            0.55,
            0.15
          ]
        }
      },
      {
        "id": "lp-3",
        "type": "feedback",
        "version": 1,
        "controls": {
          "u_amount": 0.97,
          "u_zoom": 1.003,
          "u_hue": 2
        }
      },
      {
        "id": "lp-4",
        "type": "main-output",
        "version": 1,
        "controls": {
          "keepAwake": true
        }
      },
      {
        "id": "lp-5",
        "type": "clock",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "lp-1:x",
        "to": "lp-2:u_pos_x"
      },
      {
        "id": "se-2",
        "from": "lp-1:y",
        "to": "lp-2:u_pos_y"
      },
      {
        "id": "se-3",
        "from": "lp-2:texture",
        "to": "lp-3:source"
      },
      {
        "id": "se-4",
        "from": "lp-3:texture",
        "to": "lp-4:texture"
      },
      {
        "id": "se-5",
        "from": "lp-5:minuteTick",
        "to": "lp-3:reset"
      }
    ]
  },
  "layout": {
    "nodes": {
      "lp-1": {
        "x": 0,
        "y": 0
      },
      "lp-2": {
        "x": 340,
        "y": 0
      },
      "lp-3": {
        "x": 680,
        "y": 0
      },
      "lp-4": {
        "x": 1020,
        "y": 0
      },
      "lp-5": {
        "x": 340,
        "y": 420
      }
    }
  }
}
```

### Restless Shapes

A shape that wanders in fits and starts: Chance thins a pulse, Repeat ratchets it, a random walk moves the shape, and a looping Cue List scripts its size; Histogram shows where it has been

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "restless-shapes",
    "name": "Restless Shapes",
    "kind": "main",
    "description": "A shape that wanders in fits and starts: Chance thins a pulse, Repeat ratchets it, a random walk moves the shape, and a looping Cue List scripts its size; Histogram shows where it has been",
    "nodes": [
      {
        "id": "rs-1",
        "type": "interval",
        "version": 1,
        "controls": {
          "interval": 250
        }
      },
      {
        "id": "rs-2",
        "type": "chance",
        "version": 1,
        "controls": {
          "probability": 0.6
        }
      },
      {
        "id": "rs-3",
        "type": "repeat",
        "version": 1,
        "controls": {
          "count": 3,
          "spacing": 70
        }
      },
      {
        "id": "rs-4",
        "type": "random",
        "version": 1,
        "controls": {
          "kind": "walk",
          "min": 0.1,
          "max": 0.9,
          "step": 0.08,
          "mode": "on-trigger"
        }
      },
      {
        "id": "rs-5",
        "type": "cue-list",
        "version": 1,
        "controls": {
          "autoplay": true,
          "loop": true,
          "length": 12,
          "cues": "# time  name  size\n0:00  calm   0.05\n0:04  busy   0.12\n0:08  burst  0.25"
        }
      },
      {
        "id": "rs-6",
        "type": "shape-texture",
        "version": 1,
        "controls": {
          "u_shape": "polygon",
          "u_sides": 5,
          "u_fill_color": [
            0.3,
            0.8,
            1
          ]
        }
      },
      {
        "id": "rs-7",
        "type": "feedback",
        "version": 1,
        "controls": {
          "u_amount": 0.94,
          "u_zoom": 1.004,
          "u_hue": 1.5
        }
      },
      {
        "id": "rs-8",
        "type": "main-output",
        "version": 1,
        "controls": {}
      },
      {
        "id": "rs-9",
        "type": "histogram",
        "version": 1,
        "controls": {
          "bins": 8,
          "min": 0.1,
          "max": 0.9,
          "window": 200,
          "sample": "on-trigger"
        }
      },
      {
        "id": "rs-10",
        "type": "monitor",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "rs-1:trigger",
        "to": "rs-2:trigger"
      },
      {
        "id": "se-2",
        "from": "rs-2:yes",
        "to": "rs-3:trigger"
      },
      {
        "id": "se-3",
        "from": "rs-3:trigger",
        "to": "rs-4:trigger"
      },
      {
        "id": "se-4",
        "from": "rs-4:result",
        "to": "rs-6:u_pos_x"
      },
      {
        "id": "se-5",
        "from": "rs-5:value",
        "to": "rs-6:u_size"
      },
      {
        "id": "se-6",
        "from": "rs-6:texture",
        "to": "rs-7:source"
      },
      {
        "id": "se-7",
        "from": "rs-7:texture",
        "to": "rs-8:texture"
      },
      {
        "id": "se-8",
        "from": "rs-4:result",
        "to": "rs-9:value"
      },
      {
        "id": "se-9",
        "from": "rs-3:trigger",
        "to": "rs-9:trigger"
      },
      {
        "id": "se-10",
        "from": "rs-9:counts",
        "to": "rs-10:value"
      }
    ]
  },
  "layout": {
    "nodes": {
      "rs-1": {
        "x": 0,
        "y": 0
      },
      "rs-2": {
        "x": 340,
        "y": 0
      },
      "rs-3": {
        "x": 680,
        "y": 0
      },
      "rs-4": {
        "x": 1020,
        "y": 0
      },
      "rs-5": {
        "x": 680,
        "y": 420
      },
      "rs-6": {
        "x": 1360,
        "y": 0
      },
      "rs-7": {
        "x": 1700,
        "y": 0
      },
      "rs-8": {
        "x": 2040,
        "y": 0
      },
      "rs-9": {
        "x": 1360,
        "y": 420
      },
      "rs-10": {
        "x": 1700,
        "y": 420,
        "label": "Where it has been"
      }
    }
  }
}
```

### Endless Melody

A melody that writes itself: a random walk through a scale plays a vibraphone through a tape echo, forever different

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "endless-melody",
    "name": "Endless Melody",
    "kind": "main",
    "description": "A melody that writes itself: a random walk through a scale plays a vibraphone through a tape echo, forever different",
    "nodes": [
      {
        "id": "sn-1",
        "type": "metronome",
        "version": 1,
        "controls": {
          "bpm": 100,
          "subdivision": "1/2"
        }
      },
      {
        "id": "sn-2",
        "type": "melody-walk",
        "version": 1,
        "controls": {
          "root": "F",
          "scaleName": "major pentatonic"
        }
      },
      {
        "id": "sn-3",
        "type": "bellows-instrument",
        "version": 1,
        "controls": {
          "preset": "vibraphone",
          "gain": 0.8
        }
      },
      {
        "id": "sn-4",
        "type": "bellows-delay",
        "version": 1,
        "controls": {
          "effect": "tapeDelay",
          "fx_tapeDelay_mix": 0.35
        }
      },
      {
        "id": "sn-5",
        "type": "audio-output",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "sn-1:beat",
        "to": "sn-2:clock"
      },
      {
        "id": "se-2",
        "from": "sn-2:note",
        "to": "sn-3:note"
      },
      {
        "id": "se-3",
        "from": "sn-2:velocity",
        "to": "sn-3:velocity"
      },
      {
        "id": "se-4",
        "from": "sn-2:trigger",
        "to": "sn-3:trigger"
      },
      {
        "id": "se-5",
        "from": "sn-3:audio",
        "to": "sn-4:audio"
      },
      {
        "id": "se-6",
        "from": "sn-4:audio",
        "to": "sn-5:audio"
      }
    ]
  },
  "layout": {
    "nodes": {
      "sn-1": {
        "x": 0,
        "y": 0
      },
      "sn-2": {
        "x": 300,
        "y": 0
      },
      "sn-3": {
        "x": 600,
        "y": 0
      },
      "sn-4": {
        "x": 900,
        "y": 0
      },
      "sn-5": {
        "x": 1200,
        "y": 0
      }
    }
  }
}
```

### Mic Scope & Tempo

Show a live waveform of the mic and read out the detected tempo

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "audio-reactive",
    "name": "Mic Scope & Tempo",
    "kind": "main",
    "description": "Show a live waveform of the mic and read out the detected tempo",
    "nodes": [
      {
        "id": "sn-1",
        "type": "audio-input",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-2",
        "type": "oscilloscope",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-3",
        "type": "beat-detect",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-4",
        "type": "monitor",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "sn-1:audio",
        "to": "sn-2:audio"
      },
      {
        "id": "se-2",
        "from": "sn-1:audio",
        "to": "sn-3:audio"
      },
      {
        "id": "se-3",
        "from": "sn-3:bpm",
        "to": "sn-4:value"
      }
    ]
  },
  "layout": {
    "nodes": {
      "sn-1": {
        "x": 0,
        "y": 0
      },
      "sn-2": {
        "x": 320,
        "y": -40
      },
      "sn-3": {
        "x": 320,
        "y": 240
      },
      "sn-4": {
        "x": 640,
        "y": 240,
        "label": "BPM"
      }
    }
  }
}
```

### Spinning 3D Torus

Geometry + physical material, rotated by time, rendered through a camera to the main output

```json
{
  "format": "latch-flow",
  "formatVersion": 2,
  "flow": {
    "id": "spinning-torus-3d",
    "name": "Spinning 3D Torus",
    "kind": "main",
    "description": "Geometry + physical material, rotated by time, rendered through a camera to the main output",
    "nodes": [
      {
        "id": "sn-1",
        "type": "time",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-2",
        "type": "expression",
        "version": 1,
        "controls": {
          "expression": "a * 0.6"
        }
      },
      {
        "id": "sn-3",
        "type": "material-3d",
        "version": 1,
        "controls": {
          "type": "physical",
          "color": "#ff4f81",
          "metalness": 0.6,
          "roughness": 0.25,
          "emissive": "#3a0820",
          "emissiveIntensity": 1
        }
      },
      {
        "id": "sn-4",
        "type": "torus-3d",
        "version": 1,
        "controls": {
          "radius": 0.9,
          "tube": 0.32,
          "radialSegments": 32,
          "tubularSegments": 160
        }
      },
      {
        "id": "sn-5",
        "type": "transform-3d",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-6",
        "type": "scene-3d",
        "version": 1,
        "controls": {
          "backgroundColor": "#0d0d14"
        }
      },
      {
        "id": "sn-7",
        "type": "camera-3d",
        "version": 1,
        "controls": {
          "posY": 1,
          "posZ": 4
        }
      },
      {
        "id": "sn-8",
        "type": "render-3d",
        "version": 1,
        "controls": {}
      },
      {
        "id": "sn-9",
        "type": "main-output",
        "version": 1,
        "controls": {}
      }
    ],
    "edges": [
      {
        "id": "se-1",
        "from": "sn-3:material",
        "to": "sn-4:material"
      },
      {
        "id": "se-2",
        "from": "sn-4:object",
        "to": "sn-5:object"
      },
      {
        "id": "se-3",
        "from": "sn-1:time",
        "to": "sn-5:rotY"
      },
      {
        "id": "se-4",
        "from": "sn-1:time",
        "to": "sn-2:a"
      },
      {
        "id": "se-5",
        "from": "sn-2:result",
        "to": "sn-5:rotX"
      },
      {
        "id": "se-6",
        "from": "sn-5:object",
        "to": "sn-6:objects"
      },
      {
        "id": "se-7",
        "from": "sn-6:scene",
        "to": "sn-8:scene"
      },
      {
        "id": "se-8",
        "from": "sn-7:camera",
        "to": "sn-8:camera"
      },
      {
        "id": "se-9",
        "from": "sn-8:texture",
        "to": "sn-9:texture"
      }
    ]
  },
  "layout": {
    "nodes": {
      "sn-1": {
        "x": 0,
        "y": 0
      },
      "sn-2": {
        "x": 300,
        "y": 0
      },
      "sn-3": {
        "x": 0,
        "y": 200
      },
      "sn-4": {
        "x": 300,
        "y": 200
      },
      "sn-5": {
        "x": 600,
        "y": 100
      },
      "sn-6": {
        "x": 900,
        "y": 100
      },
      "sn-7": {
        "x": 900,
        "y": 280
      },
      "sn-8": {
        "x": 1200,
        "y": 100
      },
      "sn-9": {
        "x": 1500,
        "y": 100
      }
    }
  }
}
```

## All nodes by category

- **Debug** (`debug`): `console`, `equalizer`, `graph`, `monitor`, `oscilloscope`
- **Inputs** (`inputs`): `audio-input`, `clock`, `constant`, `device-motion`, `file-open`, `gamepad`, `gamepad-visual`, `key-input`, `keyboard`, `knob`, `location`, `midi-input`, `pointer`, `screen-capture`, `slider`, `stream-deck`, `syphon-spout-in`, `textbox`, `trigger`, `webcam`, `xr-input`, `xy-pad`
- **Outputs** (`outputs`): `dmx-fixture`, `dmx-out`, `file-save`, `main-output`, `output-window`, `record-audio`, `record-video`, `syphon-spout-out`
- **Timing** (`timing`): `arpeggiator`, `cellular-rhythm`, `chord`, `chord-detect`, `cue-list`, `delay`, `euclidean`, `interval`, `lfo`, `lsystem-melody`, `melody-walk`, `metronome`, `midi-clock`, `progression`, `ramp`, `repeat`, `scale-quantize`, `schedule`, `start`, `step-sequencer`, `tap-tempo`, `time`, `timeline`, `timer`
- **Math** (`math`): `abs`, `add`, `atan2`, `clamp`, `derivative`, `divide`, `easing`, `histogram`, `integral`, `lerp`, `map-range`, `max`, `min`, `modulo`, `multiply`, `noise`, `power`, `quantize`, `random`, `remap`, `slew-limiter`, `smooth`, `smoothstep`, `spring`, `step`, `subtract`, `trig`, `tween-to-target`, `vector-math`, `wrap`
- **Logic** (`logic`): `and`, `catch-errors`, `chance`, `changed`, `coalesce`, `compare`, `default-value`, `dispatch`, `edge`, `equals`, `gate`, `in-range`, `is-empty`, `is-null`, `latch`, `match-value`, `not`, `or`, `pass-if`, `sample-hold`, `select`, `switch`, `type-of`
- **Audio** (`audio`): `audio-analyzer`, `audio-bitcrusher`, `audio-code`, `audio-compressor`, `audio-delay`, `audio-distortion`, `audio-duck`, `audio-features`, `audio-noise`, `audio-output`, `audio-player`, `audio-to-midi`, `beat-detect`, `bellows-beatbox`, `bellows-delay`, `bellows-dynamics`, `bellows-eq`, `bellows-filter`, `bellows-granular`, `bellows-instrument`, `bellows-modulation`, `bellows-mouth-voice`, `bellows-reverb`, `bellows-saturator`, `bellows-singer`, `bellows-soundfont`, `bellows-speak`, `bellows-spectral`, `bellows-tuning`, `bellows-vocal-keys`, `bellows-workstation`, `envelope`, `envelope-visual`, `filter`, `gain`, `key-detect`, `looper`, `loudness`, `mixer`, `mouth-calibrate`, `note-pattern`, `oscillator`, `panner-3d`, `parametric-eq`, `pitch-detect`, `poly-voice`, `reverb`, `sfz-instrument`, `stem-split`, `svf-filter`, `synth`, `wavetable`
- **Visual** (`visual`): `analyze-image`, `blend`, `blob-track`, `blur`, `color`, `color-correction`, `color-ramp`, `displacement`, `emulator`, `feedback`, `frame-delay`, `gradient-texture`, `image-fx-chroma-key`, `image-fx-color-map`, `image-fx-crop`, `image-fx-crt`, `image-fx-dither`, `image-fx-edges`, `image-fx-emboss`, `image-fx-film-grain`, `image-fx-glitch`, `image-fx-glow`, `image-fx-kaleidoscope`, `image-fx-lens`, `image-fx-levels`, `image-fx-luma-key`, `image-fx-lut`, `image-fx-mirror`, `image-fx-normal-map`, `image-fx-painterly`, `image-fx-pixel-sort`, `image-fx-pixelate`, `image-fx-posterize`, `image-fx-rgb-shift`, `image-fx-scanlines`, `image-fx-threshold`, `image-fx-tile`, `image-fx-tilt-shift`, `image-fx-zoom-blur`, `image-loader`, `noise-texture`, `pixel-at`, `shader`, `shape-texture`, `snapshot`, `test-pattern`, `text-overlay`, `texture-display`, `tracking-overlay`, `transform-2d`, `video-player`, `webcam-snapshot`
- **OpenCV** (`opencv`): `cv-background-subtraction`, `cv-blur`, `cv-canny`, `cv-contours`, `cv-corners`, `cv-grayscale`, `cv-morphology`, `cv-optical-flow`, `cv-threshold`
- **Data** (`data`): `array-contains`, `array-filter-nulls`, `array-first-last`, `array-get`, `array-join`, `array-length`, `array-push`, `array-range`, `array-reverse`, `array-slice`, `array-sort`, `array-unique`, `batch`, `csv`, `debounce`, `format-number`, `html-select`, `join`, `json-parse`, `json-stringify`, `object-create`, `object-entries`, `object-get`, `object-has`, `object-keys`, `object-merge`, `object-set`, `object-values`, `parse-float`, `parse-int`, `router`, `scene-morph`, `split`, `store`, `texture-to-data`, `throttle`, `to-array`, `to-boolean`, `to-number`, `to-string`, `xml`, `yaml`
- **AI (Local)** (`ai`): `agent`, `clone-voice`, `depth-estimation`, `eeg-classify`, `feature-extraction`, `image-captioning`, `image-classification`, `llm`, `llm-json`, `mediapipe-audio`, `mediapipe-face`, `mediapipe-gesture`, `mediapipe-hand`, `mediapipe-object`, `mediapipe-pose`, `mediapipe-segmentation`, `object-detection`, `object-detection-live`, `object-detection-yolo`, `retrieve`, `segment-anything`, `segment-everything`, `sentiment-analysis`, `speech-recognition`, `text-generation`, `text-to-image`, `text-to-speech`, `text-transformation`, `vector-memory`, `vla`
- **Code** (`code`): `counter`, `expression`, `function`, `template`, `toggle`, `value-delay`
- **3D** (`3d`): `ambient-light-3d`, `box-3d`, `camera-3d`, `clip-player`, `collide-3d`, `cylinder-3d`, `depth-mesh-3d`, `directional-light-3d`, `environment-3d`, `gltf-loader`, `gpu-particles`, `group-3d`, `heightfield-3d`, `instances-3d`, `lathe-3d`, `line-3d`, `material-3d`, `particles-3d`, `physics-body`, `physics-world`, `pick-3d`, `plane-3d`, `point-light-3d`, `point-stream-3d`, `points-3d`, `render-3d`, `scene-3d`, `sphere-3d`, `splat-3d`, `spot-light-3d`, `text-3d`, `torus-3d`, `transform-3d`
- **Connectivity** (`connectivity`): `ble`, `http-request`, `midi-file-player`, `midi-file-recorder`, `midi-output`, `mqtt`, `osc`, `serial`, `websocket`
- **Devices** (`devices`): `ble-characteristic`, `ble-device`, `ble-scanner`, `muse-eeg`, `neosensory-buzz`, `thermal-printer`
- **CLASP** (`clasp`): `clasp-bundle`, `clasp-connection`, `clasp-emit`, `clasp-gesture`, `clasp-get`, `clasp-set`, `clasp-stream`, `clasp-subscribe`, `clasp-video-receive`, `clasp-video-send`
- **Subflows** (`subflows`): `copy-index`, `replicator`, `subflow`, `subflow-input`, `subflow-output`
- **String** (`string`): `string-case`, `string-concat`, `string-contains`, `string-length`, `string-match`, `string-pad`, `string-replace`, `string-slice`, `string-split`, `string-starts-ends`, `string-template`, `string-trim`
- **Messaging** (`messaging`): `receive`, `send`
- **Characters** (`characters`): `avatar`, `avatar-face`, `avatar-motion`, `avatar-pose`, `avatar-presence`, `character-chat`, `lip-sync`, `live2d`, `look-at`, `reach`, `speech-actions`
- **CONDUYT** (`conduyt`): `conduyt-analog-in`, `conduyt-board`, `conduyt-datastream`, `conduyt-dht`, `conduyt-digital-in`, `conduyt-digital-out`, `conduyt-encoder`, `conduyt-neopixel`, `conduyt-oled`, `conduyt-pwm-out`, `conduyt-servo`, `conduyt-stepper`
- **FFmpeg** (`ffmpeg`): `ffmpeg-convert`, `ffmpeg-extract-frames`, `ffmpeg-frames-to-video`, `ffmpeg-probe`, `ffmpeg-trim`
- **Projection Mapping** (`projection`): `corner-pin`, `edge-blend`, `mesh-warp`

## Debug nodes (`debug`)

### `console` (Console)

Prints the incoming value to the browser developer console. Useful for quick debugging when you need to inspect raw data flowing through a connection. Set a label to distinguish logs from different Console nodes.

- Inputs:
  - `value` any
- Outputs: none
- Controls:
  - `label` (text; default `Log`)
  - `logOnChange` (toggle; default `true`)
- Tips:
  - Disable "On Change" to stop continuous logging of high-frequency signals like audio or LFOs.
  - Open the browser DevTools console to see the output since it does not display inside the node itself.

### `equalizer` (Equalizer)

Shows the frequency spectrum of an audio signal as animated bars. Connect any audio source to see a real-time breakdown of low, mid, and high frequencies. Helpful for verifying filter or EQ behavior at a glance.

- Inputs:
  - `audio` audio
- Outputs: none
- Controls:
  - `barCount` (slider; default `16`; 8 to 32)
  - `colorMode` (select; default `gradient`; one of `gradient`, `spectrum`, `solid`)
  - `smoothing` (slider; default `0.8`; 0 to 0.95)
- Tips:
  - Lower the smoothing value to make the bars react faster to transients.
  - Use "spectrum" color mode to map bar color to frequency, making it easier to spot dominant bands.

### `graph` (Graph)

Plots one or more X/Y data points on a 2D chart. Supports line and scatter modes. Use it to visualize the relationship between two signals or to trace a path over time.

Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `x0` number
  - `y0` number
- Outputs: none
- Controls:
  - `pointCount` (number; default `1`; 1 to 8)
  - `displayMode` (select; default `line`; one of `line`, `scatter`)
  - `showGrid` (toggle; default `true`)
  - `autoScale` (toggle; default `true`)
- Tips:
  - Increase the point count control to add more input pairs for comparing multiple data series.
  - Disable auto scale and set manual axis ranges when you need a fixed reference frame.
  - Feed an LFO into X and another into Y to visualize Lissajous figures.

### `monitor` (Monitor)

Displays the current value of any input directly on the node. It also passes the value through to its output, so you can insert it inline without breaking a connection. The simplest way to see what a signal is doing.

- Inputs:
  - `value` any
- Outputs:
  - `value` any
- Tips:
  - Insert a Monitor between two connected nodes to inspect values without rewiring anything.
  - Works with any data type including numbers, strings, booleans, and objects.

### `oscilloscope` (Oscilloscope)

Draws a scrolling waveform of a numeric signal or audio input over time. Use it to inspect the shape and timing of any continuous signal. Accepts both plain number values and audio connections.

- Inputs:
  - `signal` number
  - `audio` audio
- Outputs: none
- Controls:
  - `timeScale` (slider; default `1`; 0.25 to 4)
  - `amplitude` (slider; default `1`; 0.1 to 2)
- Tips:
  - Increase the time scale to see more of the waveform history in the display.
  - Lower the amplitude if the signal clips beyond the visible area.
  - Connect the audio input for Web Audio signals and the signal input for regular numeric streams.

## Inputs nodes (`inputs`)

### `audio-input` (Audio Input)

Listens to a microphone or another of the system's audio inputs. Audio is the sound itself, Level how loud it is in dB, and Beat fires on each beat of the bass. Source picks which input to hear; two of these nodes with different Sources hear two at once. The input is let go of when the flow stops.

Needs a camera or microphone and permission to use it. Also listed under `audio` in the palette.

- Inputs: none
- Outputs:
  - `audio` audio
  - `level` number
  - `beat` trigger
- Controls:
  - `source` (select; default `default`)
- Tips:
  - Wire Beat to a Counter or Toggle for patches that follow the rhythm. For the tempo, or to set how easily a beat is found, use Beat Detect on Audio.
  - Level is in dB: 0 is as loud as it gets, and quiet is far below it. Map Range turns it into a range another node wants.
  - The names of the inputs show in Source once the browser has let LATCH listen.

### `clock` (Clock)

Reads the computer's clock every frame: hour, minute, second, date, and Day phase (0 at midnight to 1). Turn on Sunrise & sunset and enter a latitude and longitude to get the local sunrise and sunset. The ticks fire once each time the second, minute or hour changes.

- Inputs:
  - `latitude` number: Overrides the Latitude control
  - `longitude` number: Overrides the Longitude control
- Outputs:
  - `hour` number: 0–23
  - `minute` number: 0–59
  - `second` number: 0–59
  - `weekday` number: 0 = Sunday … 6 = Saturday
  - `day` number: Day of the month, 1–31
  - `month` number: 1–12
  - `year` number
  - `dayPhase` number: How far through the day: 0 at midnight, 0.5 at noon, 1 at midnight
  - `sunrise` number: Local time in hours (6.5 = 06:30); −1 when sun times are off or the sun doesn't rise
  - `sunset` number: Local time in hours (18.25 = 18:15); −1 when off or the sun doesn't set
  - `secondTick` trigger: Fires when the second changes
  - `minuteTick` trigger: Fires when the minute changes
  - `hourTick` trigger: Fires when the hour changes
- Controls:
  - `sun` (toggle; default `false`): Work out sunrise and sunset for the place below
  - `latitude` (number; default `0`; -90 to 90; used when sun = true): North positive
  - `longitude` (number; default `0`; -180 to 180; used when sun = true): East positive
- Tips:
  - Day phase into a Color Ramp tints an installation through the day.
  - Compare the hour with Sunset to switch a piece into night mode.
  - Minute tick into a Counter counts minutes; to fire at a set time, use Schedule.
  - Wire a Location node into Latitude and Longitude for sun times wherever the device is.

### `constant` (Constant)

Outputs a single fixed numeric value that does not change over time. It is the simplest way to feed a known number into other nodes. The value control can be exposed for quick adjustment without opening the node.

- Inputs: none
- Outputs:
  - `value` number
- Controls:
  - `value` (number; default `0`)
- Tips:
  - Use constants for thresholds or multipliers that you want to label clearly in the flow.
  - Prefer a slider or knob instead when you need to tweak a value interactively during playback.

### `device-motion` (Phone Motion)

Reads the motion sensors of a phone or tablet: tilt, compass heading, acceleration and rotation rate, plus a Shake trigger. Open LATCH on the phone itself. On iPhone and iPad, tap Allow motion first; other phones send motion straight away. Desktops and laptops have no motion sensors.

Needs a phone or tablet with motion sensors (iPhone asks with an Allow motion button). Browser only (not in the desktop app).

- Inputs: none
- Outputs:
  - `tiltX` number: Left/right tilt, degrees (−90 to 90)
  - `tiltY` number: Front/back tilt, degrees (−180 to 180)
  - `heading` number: Compass heading, degrees from north
  - `accelX` number: m/s², gravity removed where the device can
  - `accelY` number: m/s²
  - `accelZ` number: m/s²
  - `rotationRate` array: [alpha, beta, gamma], degrees per second
  - `shake` trigger: Fires when shaken harder than Shake threshold
  - `status` string: listening, waiting for motion, tap Allow motion, or not allowed
- Controls:
  - `shakeThreshold` (slider; default `15`; 5 to 40): How hard a shake must be
- Tips:
  - Tilt X and Tilt Y into an XY position steer something by tilting the phone.
  - Shake into a Counter or an Envelope for a shake-to-trigger.
  - Smooth the tilt values before mapping them: raw sensors jitter.

### `file-open` (Open File)

Opens a file you pick from your computer and gives you its contents: Text, JSON (when it is JSON), raw Bytes, and a URL that players and image nodes can load. Reload reads it again after you edit it elsewhere. The file stays open while the flow runs and across Stop; a saved flow doesn't keep it, so pick it again after reopening the flow.

Also listed under `data` in the palette.

- Inputs:
  - `reload` trigger: Read the file again, e.g. after editing it (Chrome, Edge, desktop app)
- Outputs:
  - `text` string: The contents as text (files up to 16 MB)
  - `json` data: The contents parsed as JSON, when they are JSON
  - `bytes` data: The raw bytes (files up to 64 MB)
  - `url` string: A link to the file for Audio Player, Video Player or image nodes
  - `name` string
  - `size` number
  - `loaded` trigger: Fires when a file has been read
  - `error` string
- Controls:
  - `accept` (text; default `""`): Extensions to offer, e.g. .csv .json .txt (empty: any file)
- Tips:
  - Text into CSV or YAML reads a spreadsheet or settings file from disk.
  - URL into Audio Player plays a sound file from your computer.
  - A Keyboard key into Reload re-reads a file you are editing in another app.

### `gamepad` (Gamepad)

Reads a connected game controller through the browser Gamepad API every frame and outputs a unified ControllerState — named buttons (0..1) and sticks (-1..1). After plugging in a pad, press any button once so the browser exposes it. Wire State into the Visual Gamepad, the Emulator node, or any logic.

- Inputs: none
- Outputs:
  - `state` data
  - `connected` boolean
  - `anyButton` trigger
- Controls:
  - `pad` (select; default `auto`; one of `auto` (First connected), `0` (Player 1), `1` (Player 2), `2` (Player 3), `3` (Player 4))
  - `deadzone` (number; default `0.08`; 0 to 0.5)
- Tips:
  - Choose "First connected" or pin a specific player slot.
  - Raise Deadzone if the sticks drift while at rest.
  - Wire State into a Monitor node to see the live values.

### `gamepad-visual` (Visual Gamepad)

Shows a live controller that lights up from a ControllerState wired into its input, and is itself playable — click or touch the buttons and drag the sticks to generate a ControllerState on its output. Add it to the Control Panel to use it as a virtual controller during a performance.

- Inputs:
  - `state` data
- Outputs:
  - `state` data
  - `connected` boolean
- Tips:
  - Wire a Gamepad node’s State in to mirror a physical pad.
  - Click/touch buttons and drag the sticks to play; the output is input + your touches.
  - Add it to the Control Panel for a big, playable pad.

### `key-input` (Key Input)

Use the keyboard as a game controller. X is −1 with ← (or A) and +1 with → (or D); Y is +1 with ↑ (or W) and −1 with ↓ (or S). Space, Shift and one Custom Key come out as held booleans and press triggers, and Last Key names the most recent key. Number Key gives the digit of a number key on the frame it goes down. Keys typed into a text field are ignored, and everything releases when the window loses focus.

- Inputs: none
- Outputs:
  - `x` number
  - `y` number
  - `space` boolean
  - `spacePressed` trigger
  - `shift` boolean
  - `custom` boolean
  - `customPressed` trigger
  - `lastKey` string
  - `anyPressed` trigger
  - `number` number: The digit (0–9) on the frame its key goes down, and nothing in between: into Counter’s Set Value, it jumps with the number keys
- Controls:
  - `keys` (select; default `both`; one of `both` (Arrows and WASD), `arrows` (Arrows only), `wasd` (WASD only))
  - `customKey` (text; default `e`)
  - `smoothing` (slider; default `0`; 0 to 0.95): 0 = instant; higher eases the axes in and out like an analog stick.
- Tips:
  - Feed X through a Spring or Slew Limiter, then into a Transform 3D position, to steer an object.
  - Space Pressed makes a good jump / fire / restart trigger.
  - Raise Axis Smoothing for a softer, analog feel without extra nodes.
  - Number Key into a Counter’s Set Value picks a scene with 1, 2, 3…; Space Pressed into its Increment steps through them.

### `keyboard` (Keyboard)

Provides an on-screen piano keyboard that outputs MIDI note numbers, velocity, note-on triggers, and a gate signal. You can configure the key range, starting octave, and whether black keys are visible. It works standalone or alongside a physical MIDI controller.

- Inputs: none
- Outputs:
  - `note` number
  - `velocity` number
  - `noteOn` trigger
  - `gate` boolean
- Controls:
  - `numKeys` (select; default `25`; one of `25`, `49`, `61`, `88`)
  - `startOctave` (number; default `3`; 0 to 8)
  - `octaveShift` (number; default `0`; -4 to 4)
  - `includeBlackKeys` (toggle; default `true`)
  - `velocitySensitive` (toggle; default `true`)
- Tips:
  - Use the gate output to control an envelope node for shaping audio amplitude.
  - Set velocity sensitivity to false for uniform note-on values when precision is not needed.
  - Connect the note output to an oscillator frequency input through a MIDI-to-frequency expression.

### `knob` (Knob)

A rotary knob that outputs a numeric value within a configurable range. The default range is 0 to 1 but can be adjusted with the min and max controls. The knob value can be exposed for direct manipulation on the node surface.

- Inputs: none
- Outputs:
  - `value` number
- Controls:
  - `value` (slider; default `0.5`; 0 to 1)
  - `min` (number; default `0`)
  - `max` (number; default `1`)
- Tips:
  - Set custom min/max to output frequency or gain values directly without a downstream map-range.
  - Use the exposable option to adjust the knob without opening the node inspector.
  - Knobs work well for parameters you rotate slowly, while sliders suit fast sweeps.

### `location` (Location)

Reports where this device is while the flow plays. The browser asks permission the first time. Laptops place themselves from Wi-Fi to within tens or hundreds of metres; phones with Precise on use GPS. The position stays on this device. Not available in the desktop app.

Needs permission to use the device's location (browser only). Browser only (not in the desktop app).

- Inputs: none
- Outputs:
  - `latitude` number: Degrees, north positive
  - `longitude` number: Degrees, east positive
  - `accuracy` number: Metres; the true spot is probably within this distance
  - `altitude` number: Metres above sea level, where the device knows it (−1 if not)
  - `speed` number: Metres per second while moving, where the device knows it (−1 if not)
  - `updated` trigger: Fires on each new position
  - `status` string: waiting, located, or why not
- Controls:
  - `precise` (toggle; default `false`): Use GPS where there is one: more accurate, uses more battery
- Tips:
  - Wire Latitude and Longitude into Clock's matching inputs (with Sunrise & sunset on) for sun times where you are.
  - Check Accuracy before trusting a small move: a new fix can jump by its accuracy.

### `midi-input` (MIDI Input)

Receives MIDI from keyboards, pad controllers, knob boxes and other software. Notes give Note, Velocity, Note On and a Note hit trigger; knobs and faders give CC Number and CC Value. Messages adds pitch bend, program change, aftertouch or everything. Pick a Device to listen to one controller, or listen to them all.

Needs a MIDI device and the desktop app or a browser with Web MIDI. Also listed under `connectivity` in the palette.

- Inputs: none
- Outputs:
  - `note` number: The last note played (60 = middle C)
  - `velocity` number: 0–1; 0 once the note is released
  - `noteOn` boolean: On while any note is held
  - `hit` trigger: Fires for every note played
  - `cc` number: The last knob or fader moved
  - `ccValue` number: 0–1
  - `bend` number: −1…1, 0 at rest
  - `program` number: The last program change, 0–127
  - `pressure` number: Aftertouch, 0–1
  - `held` array: Every note held now, lowest first
  - `channel` number: Of the last message, 0–15
  - `message` data: The last message: { type, channel, … }
  - `connected` boolean: A matching device is plugged in
- Controls:
  - `enabled` (toggle; default `true`)
  - `device` (select; default `""`): Which controller to listen to; All MIDI inputs listens to every one
  - `channel` (number; default `-1`; -1 to 15)
  - `messages` (select; default `notes`; one of `notes` (Notes and CC), `bend` (+ Pitch bend), `program` (+ Program change), `pressure` (+ Aftertouch), `all` (Everything)): Which outputs show (beyond notes and CC)
- Tips:
  - Note hit into an Envelope or a Sampler plays a sound per key; Velocity scales how loud.
  - CC Value into a Map Range drives any control; turn one knob and watch CC Number to see which it is.
  - Channel is zero-based (0 = "Channel 1" on most hardware); -1 listens to all.
  - Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.

### `pointer` (Mouse & Touch)

Follows the mouse, a pen or your fingers. By default it reads the pointer over the output (Main Output's preview, the Control Panel tile, output windows), in 0–1 with the origin at the bottom left like shader positions; Whole window reads it anywhere. A pen also gives pressure and tilt, and every finger on a touch screen shows up in Touches.

- Inputs: none
- Outputs:
  - `x` number: 0–1 from the left
  - `y` number: 0–1 from the bottom, like shader positions
  - `down` boolean: A button, pen or finger is pressed
  - `buttons` number: Pressed buttons: 1 left, 2 right, 4 middle, added together
  - `wheel` number: Scrolled so far, in notches (down positive)
  - `pressure` number: Pen or touch pressure, 0–1 (a mouse reports 0.5 while pressed)
  - `tiltX` number: Pen tilt left/right, degrees
  - `tiltY` number: Pen tilt toward/away, degrees
  - `pointerType` string: mouse, pen or touch
  - `touches` array: Every finger or pointer down, as [x, y] pairs
  - `count` number: How many are down
  - `click` trigger: Fires on each press
- Controls:
  - `area` (select; default `output`; one of `output` (Output), `page` (Whole window)): Where to read the pointer: over the output (Main Output, Control Panel, output windows) or anywhere in the window
- Tips:
  - X and Y into Shape Texture's position makes a shape follow your finger on the output.
  - Pressure into a brush size or an audio volume makes a pen expressive.
  - Click into a Counter or an Envelope for a tap-to-trigger control.

### `screen-capture` (Screen Capture)

Brings a screen, an app window or a browser tab into the flow as live video. Click Pick screen and choose what to share; the browser (or the desktop app) asks every time, and shows that sharing is on. Sharing ends when you click Stop sharing, use the browser's own stop button, stop the flow or delete the node.

Needs permission to share a screen, window or tab. Also listed under `visual` in the palette.

- Inputs: none
- Outputs:
  - `texture` texture
  - `video` video
  - `audio` audio: The shared sound, if you chose to share it (Chrome: a tab, or the whole screen on Windows)
  - `width` number
  - `height` number
  - `sharing` boolean: A screen is being shared
- Tips:
  - Run another app's visuals through LATCH effects: pick its window, then wire Texture into an effect.
  - To use a tab's sound, pick a tab and tick "Share tab audio", then wire Audio into an analyser.
  - Sharing the screen LATCH is on makes a feedback loop: pick a different window or screen.

### `slider` (Slider)

A horizontal slider that outputs a normalized 0-to-1 value. It provides fine-grained control with a step size of 0.01 by default. The value can be exposed on the node surface for quick access.

- Inputs: none
- Outputs:
  - `value` number
- Controls:
  - `value` (slider; default `0.5`; 0 to 1)
- Tips:
  - Feed the slider into a map-range node to rescale the 0-1 output to any target range.
  - Expose the slider value to adjust it without opening the node, which speeds up live tweaking.
  - Connect to a smooth node to filter out abrupt jumps when dragging quickly.

### `stream-deck` (Stream Deck)

Turns an Elgato Stream Deck into a control surface. Press Choose Stream Deck… once; after a reload, Play finds it again. Key down and Key up fire with each press, Key says which (0 is top left, counting along each row), and Held keys lists what is down now. Light the keys with Key colors, or wire an Image to spread a picture or a live visual across them. Needs Chrome, Edge or the desktop app.

Needs a HID device (e.g. a Stream Deck) and a browser with WebHID. Also listed under `connectivity`, `outputs` in the palette.

- Inputs:
  - `colors` any: One colour for every key, or a list (one per key)
  - `source` texture: A picture spread across all the keys (replaces the colours)
- Outputs:
  - `down` trigger: Fires when any key is pressed
  - `up` trigger
  - `key` number: The last key pressed (0 is top left, row by row); -1 before any
  - `pressed` array: One true/false per key
  - `keys` number
  - `model` string
  - `error` string
- Tips:
  - Key into Switch or Cue List makes each key fire a different cue.
  - A Shader into Image turns the deck into a tiny screen (about 15 updates a second).
  - Close the Elgato app first: only one program can use the deck at a time.

### `syphon-spout-in` (Syphon / Spout In)

Brings the picture another app shares into the flow, live: from Resolume, MadMapper, TouchDesigner, VDMX and others that send Syphon (Mac) or Spout (Windows). Choose it in Source, or leave First one found. If the app closes, the node waits and picks it up again when it is back. It works in the desktop app and in flows played natively or exported; a browser can't receive pictures from other apps, and Linux has neither system.

Also listed under `visual` in the palette. Desktop app only.

- Inputs: none
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `connected` boolean: The other app is sending pictures
- Controls:
  - `enabled` (toggle; default `true`)
  - `source` (select; default `""`; one of `""` (the first another app shares), an app and its picture's name, `"Arena: Composition"`): Which picture to take; First one found takes any that another app shares
  - `flip` (toggle; default `false`): Turn it upside down, if it arrives that way
- Tips:
  - Source remembers the app and the picture's name, so it finds it again after either app restarts.
  - Send your effects back to the same app with Syphon / Spout Out.
  - If the picture is upside down, turn on Flip.

### `textbox` (Textbox)

A resizable text input area that outputs its contents as a string. The optional trigger input lets you control when the text value updates downstream. The height control adjusts the visible editing area without affecting output.

- Inputs:
  - `trigger` trigger
- Outputs:
  - `text` string
- Controls:
  - `text` (text; default `""`)
  - `height` (number; default `100`)
- Tips:
  - Use the trigger input to send text only on demand rather than on every keystroke.
  - Pair with a template node to insert the text output into a larger formatted string.
  - Set a tall height for multi-line content like JSON payloads or code snippets.

### `trigger` (Trigger)

A manual button that fires a trigger signal when clicked. It supports multiple output types including boolean, number, string, JSON, and timestamp. This makes it useful for both simple fire-and-forget pulses and sending specific data payloads on demand.

- Inputs: none
- Outputs:
  - `trigger` trigger
- Controls:
  - `outputType` (select; default `boolean`; one of `boolean`, `number`, `string`, `json`, `timestamp`)
  - `value` (toggle; default `false`)
  - `stringValue` (text; default `""`)
  - `jsonValue` (text; default `{}`)
- Tips:
  - Use timestamp mode to tag events with the exact time they were triggered.
  - Set the type to JSON and provide a payload to send structured data to downstream nodes with one click.
  - Connect multiple trigger nodes to a counter for a manual step-through interface.

### `webcam` (Webcam)

Streams live video from a camera and outputs it as a continuously updating texture. Also provides a raw video element and the current resolution. This is the primary node for getting real-time camera input into a visual flow.

Needs a camera or microphone and permission to use it. Also listed under `visual` in the palette.

- Inputs: none
- Outputs:
  - `texture` texture
  - `video` video
  - `width` number
  - `height` number
- Controls:
  - `enabled` (toggle; default `true`)
  - `device` (select; default `default`)
- Tips:
  - Disable the node when not in use to release the camera and free system resources.
  - With several cameras, pick one in Device. Two Webcam nodes with different Devices show both at once.
  - The video element output can be fed into both shader and blend nodes simultaneously for parallel processing.

### `xr-input` (XR Input)

Reads a VR or AR headset while a Render 3D node is in VR or AR (its Enter VR and Enter AR buttons). X, Y and Z are where the chosen hand or controller is in the scene, in metres, and Rot X/Y/Z its rotation in degrees, ready for Transform 3D. With controllers: Trigger (0–1), Select (the trigger pulled), Squeeze, the thumbstick and the A/B (X/Y on the left) buttons. With hand tracking: Trigger is how close your thumb and index finger are, Select is a pinch, and Hand Landmarks are the 21 joints in Hand Tracking’s order. Head X/Y/Z and Head Rot are where you are looking from.

- Inputs: none
- Outputs:
  - `x` number
  - `y` number
  - `z` number
  - `rotX` number
  - `rotY` number
  - `rotZ` number
  - `trigger` number
  - `select` boolean
  - `squeeze` number
  - `stickX` number
  - `stickY` number
  - `buttonA` boolean
  - `buttonB` boolean
  - `landmarks` data
  - `tracked` boolean
  - `headX` number
  - `headY` number
  - `headZ` number
  - `headRotX` number
  - `headRotY` number
  - `headRotZ` number
  - `status` string
- Controls:
  - `side` (select; default `right`; one of `right` (Right), `left` (Left))
- Tips:
  - X/Y/Z and Rot X/Y/Z → Transform 3D on a Box 3D → Physics Body set to Follow its position: a paddle in your hand that knocks things over.
  - Select → a trigger input: pinch or pull the trigger to fire it.
  - Use two XR Input nodes, one Right and one Left, for both hands.
  - Outside VR or AR everything reads 0 and Tracked is off.

### `xy-pad` (XY Pad)

A two-dimensional pad that outputs X and Y positions in both raw and normalized forms. The raw outputs use the configured min/max ranges while the normalized outputs always produce 0-to-1 values. This is ideal for controlling two parameters simultaneously with a single gesture.

- Inputs: none
- Outputs:
  - `rawX` number
  - `rawY` number
  - `normX` number
  - `normY` number
- Controls:
  - `normalizedX` (number; default `0.5`)
  - `normalizedY` (number; default `0.5`)
  - `minX` (number; default `0`)
  - `maxX` (number; default `1`)
  - `minY` (number; default `0`)
  - `maxY` (number; default `1`)
- Tips:
  - Map normalized X and Y to different shader uniforms for interactive 2D visual control.
  - Set asymmetric min/max ranges to bias the raw output toward a useful operating region.
  - Connect each axis to a smooth node independently to get different smoothing rates for X and Y.

## Outputs nodes (`outputs`)

### `dmx-fixture` (DMX Fixture)

Writes one fixture, or several identical ones side by side, into a DMX universe. Type the fixture's channels as its manual lists them, for example `r g b` for an RGB par or `d r g b w` for a dimmer and RGBW one, and its address. Chain fixtures into DMX Out.

Also listed under `data` in the palette.

- Inputs:
  - `universe` array: The universe so far, from another DMX Fixture; empty if none
  - `color` data: "#rrggbb" or [r, g, b] 0–1, for every fixture
  - `colors` array: One colour per fixture (repeats if shorter); replaces Color
  - `dimmer` number: 0–1
  - `white` number: 0–1, for a w channel
  - `pan` number: 0–1
  - `tilt` number: 0–1
  - `strobe` number: 0–1, for an s channel
- Outputs:
  - `universe` array: The universe with these fixtures in: to DMX Out or the next fixture
  - `next` number: The first channel after these fixtures
- Controls:
  - `layout` (text; default `r g b`): From the manual: d dimmer, r g b w, s strobe, p t pan/tilt (P T 16-bit), a number for a fixed value, - unused
  - `address` (number; default `1`; 1 to 512)
  - `count` (number; default `1`; 1 to 512)
  - `color` (color; default `#ffffff`)
- Tips:
  - With no d in the layout, Dimmer scales the colour, so an RGB-only fixture still dims.
  - For an LED bar of 8 RGB cells, use `r g b` with Fixtures 8 and wire a list of 8 colours into Colors.
  - A fixture in a mode chosen by a channel (often the first): write that value as a number, e.g. `0 r g b`.
  - Next address is where the next fixture in a chain can start.

### `dmx-out` (DMX Out)

Sends one DMX universe through a USB DMX interface: an ENTTEC DMX USB Pro or a compatible one, a DMXKing ultraDMX Pro (either port), or an ENTTEC Open DMX. Press Choose interface… once; the choice lasts until the page reloads. Levels go out at the chosen rate whether or not they change, as fixtures expect, and Stop sends a blackout.

Needs a serial device (USB) and the desktop app or a browser with Web Serial. Also listed under `connectivity` in the palette.

- Inputs:
  - `channels` array: Levels from Start address on, or a whole universe from DMX Fixture
  - `blackout` boolean: While on, every channel is 0
- Outputs:
  - `connected` boolean
  - `universe` array: The 512 levels being sent
  - `error` string
- Controls:
  - `interface` (select; default `enttec-pro`; one of `enttec-pro` (ENTTEC DMX USB Pro (and compatible)), `dmxking-a` (DMXKing ultraDMX Pro, port A), `dmxking-b` (DMXKing ultraDMX Pro, port B), `open-dmx` (ENTTEC Open DMX (FTDI)))
  - `address` (number; default `1`; 1 to 512)
  - `range` (select; default `255`; one of `255` (0–255), `1` (0–1))
  - `rate` (number; default `40`; 1 to 44): Up to 44; Open DMX sends at most 30
  - `blackoutOnStop` (toggle; default `true`)
- Tips:
  - Wire DMX Fixture nodes in a chain (Universe to Universe) into Channels to light several fixtures by colour and dimmer instead of channel numbers.
  - A list of numbers lands from Start address on: [255, 0, 0] at address 1 is channel 1 full, 2 and 3 off.
  - Choose Levels 0–1 to wire sliders and LFOs straight in.
  - Chrome and Edge have Web Serial; so does the desktop app. Safari and Firefox do not.

### `file-save` (Save File)

Writes Data to a file each time Save fires. Press Choose file… once to pick where (it saves there straight away), and every Save after writes that same file in place, in Chrome, Edge and the desktop app; there, Save does nothing until a file is chosen. In browsers that can't write files (Firefox, Safari), each Save downloads a copy instead. Text is written as text, bytes as bytes, anything else as JSON.

Also listed under `data` in the palette.

- Inputs:
  - `data` any: Text, bytes, or any data (written as JSON)
  - `save` trigger: Write Data now
- Outputs:
  - `done` trigger: Fires when a save has been written
  - `file` string: Where it saves
  - `error` string
- Controls:
  - `fileName` (text; default `latch-data.json`)
  - `format` (select; default `auto`; one of `auto` (Automatic), `text` (Text), `json` (JSON))
- Tips:
  - CSV's CSV out into Data and a button into Save exports a table.
  - A Metronome into Save keeps a file up to date while the flow runs.
  - Only the file you chose is ever written: a flow can't pick a location by itself.

### `main-output` (Main Output)

Displays the final texture output as a large preview. Use this as the terminal node in any visual pipeline to see what your flow produces. Every flow that generates visuals should end with one of these.

- Inputs:
  - `texture` texture
- Outputs: none
- Controls:
  - `keepAwake` (toggle; default `false`): Stop the display sleeping while the flow plays (installations, kiosks). Not in the desktop app.
- Tips:
  - Only one Main Output is needed per flow since additional instances will overwrite each other.
  - Connect a blend node before this to layer multiple texture sources together.
  - Drag or touch the preview to steer shaders: it feeds iMouse in Shadertoy's format. Move the node by its header.
  - Under the preview: record, keep the screen awake, Fullscreen (the output alone, Esc to leave) and Perform (the output beside the Control Panel, fullscreen, Esc to return).

### `output-window` (Output Window)

Opens a window showing whatever is wired into Texture, for a projector, a second monitor or a big screen. Click Open window; choose Another screen to place it on a different display (the browser asks once to see your screens). With Fullscreen on it fills the screen: in the desktop app straight away, in a browser double-click the window or press F to hide the browser frame. The window keeps going when the editor is covered or minimised, survives Stop, and closes when you close it, delete the node, or close LATCH. Use several Output Window nodes for several screens.

Also listed under `projection` in the palette.

- Inputs:
  - `texture` texture
- Outputs:
  - `open` boolean: The window is open
- Controls:
  - `display` (select; default `same`; one of `same` (This screen), `other` (Another screen)): Where the window opens. Another screen asks the browser for permission to see your screens the first time.
  - `fullscreen` (toggle; default `true`): Fill the screen. In a browser, double-click the window (or press F) to hide the browser frame too.
  - `keepAwake` (toggle; default `true`): Stop the display sleeping while the window is open
- Tips:
  - Wire the same texture into Main Output and an Output Window to watch a preview while the audience sees the window.
  - Touches and the mouse over the window steer shaders, like the Main Output preview does.
  - On a projector, turn on Keep screen awake so the display never sleeps mid-show.

### `record-audio` (Record Audio)

Records sound to a file: everything LATCH plays, or whatever is wired into Audio. Compressed is small and plays anywhere; WAV is lossless for editing. Audio must be running (press Play on a flow that makes sound, or any audio node). A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can't be recorded: the browser's built-in speech (Text to Speech; Bellows Speak can) and the emulator's.

Also listed under `audio` in the palette.

- Inputs:
  - `audio` audio: Sound to record; everything LATCH plays when not wired
  - `record` trigger
  - `stop` trigger
- Outputs:
  - `recording` boolean
  - `seconds` number
  - `file` string: The last saved file's name
  - `done` trigger: Fires when a take has been saved
  - `status` string
- Controls:
  - `format` (select; default `compressed`; one of `compressed` (Compressed), `wav` (WAV)): Compressed: small (Opus in WebM or Ogg, AAC in Safari). WAV: lossless 16-bit, about 10 MB a minute.
  - `filename` (text; default `latch-audio-{date}-{time}`): {date} and {time} are filled in; the extension is added
  - `autoDownload` (toggle; default `true`): Save each take when it ends; off keeps it until you press Save
- Tips:
  - Wire a single instrument into Audio to record it on its own, without the rest of the mix.
  - Use WAV when you'll edit or master the take; Compressed to share it.
  - Record Video records sound too; use this when you only want the audio.

### `record-video` (Record Video)

Records what LATCH shows to a file. With nothing wired it records the output that drew last, with all of LATCH's sound; wire Texture or Audio to record something else. Video picks the best format the browser records (WebM in Chrome and Firefox, MP4 in Safari). PNG sequence saves every frame losslessly: click Record to choose a folder, or frames go into a zip. A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can't be recorded: the browser's built-in speech (Text to Speech's System voice; its Kokoro voice and Bellows Speak can) and the emulator's.

Also listed under `visual` in the palette.

- Inputs:
  - `texture` texture: What to record; the output shown last when not wired
  - `audio` audio: Sound to record; all of LATCH's sound when not wired and Record sound is on
  - `record` trigger
  - `stop` trigger
- Outputs:
  - `recording` boolean
  - `seconds` number: Length of the take so far
  - `file` string: The last saved file's name
  - `take` data: The recording itself (a Blob): into FFmpeg Convert for MP4 or GIF, or Save File
  - `done` trigger: Fires when a take has been saved
  - `status` string
- Controls:
  - `format` (select; default `auto`; one of `auto` (Video), `png` (PNG sequence)): Video: the best the browser records (WebM, or MP4 in Safari). PNG sequence: one lossless image per frame, into a folder or a zip.
  - `fps` (number; default `30`; 1 to 60)
  - `quality` (number; default `8`; 1 to 50; used when format = auto): Video bit rate: higher is sharper and larger
  - `sound` (toggle; default `true`; used when format = auto): Video: include the sound (the Audio input, or everything LATCH plays)
  - `filename` (text; default `latch-{date}-{time}`): {date} and {time} are filled in; the extension is added
  - `autoDownload` (toggle; default `true`): Save each take when it ends; off keeps it until you press Save
- Tips:
  - For one-click recording without wiring, use the Record button under Main Output instead.
  - Wire a Cue List's Cue fired or a Counter's At Max into Record and Stop to film a scripted piece hands-free.
  - PNG sequence into a folder keeps every frame for editing; turn the FPS down to keep up at high resolutions.

### `syphon-spout-out` (Syphon / Spout Out)

Sends whatever is wired into Texture to other apps on the same computer, live and at full size: Resolume, MadMapper, OBS, TouchDesigner, VDMX and others that take Syphon (Mac) or Spout (Windows). The picture appears in their source list under Name while the flow plays, and goes when it stops. It works in the desktop app and in flows played natively or exported; a browser can't share pictures with other apps, and Linux has neither system.

Also listed under `visual` in the palette. Desktop app only.

- Inputs:
  - `texture` texture
- Outputs:
  - `sharing` boolean: Other apps can find the picture
- Controls:
  - `enabled` (toggle; default `true`)
  - `name` (text; default `LATCH`): What other apps list the picture as
  - `flip` (toggle; default `false`): Turn it upside down, for an app that shows it that way
- Tips:
  - Use one node, with its own Name, for each picture you want to share.
  - If the other app shows the picture upside down, turn on Flip.
  - On a Mac nothing is copied until another app is looking, so leaving it on costs almost nothing.

## Timing nodes (`timing`)

### `arpeggiator` (Arpeggiator)

Advances through a note pool on every clock trigger and emits one note at a time — the classic arpeggiator note stream. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. Feed a chord array into Notes to arpeggiate it; leave it unconnected to arpeggiate the root triad of the chosen key. Random mode is deterministic per Seed, so a flow replays identically.

- Inputs:
  - `clock` trigger
  - `reset` trigger
  - `notes` data
- Outputs:
  - `note` number
  - `trigger` trigger
  - `velocity` number
  - `notes` data
- Controls:
  - `mode` (select; default `up`; one of `up`, `down`, `updown`, `downup`, `random`, `order`)
  - `octaves` (number; default `1`; 1 to 4)
  - `velocity` (number; default `100`; 0 to 127)
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `major`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`, `blues`, `major pentatonic`, `minor pentatonic`, `whole tone`, `chromatic`)
  - `seed` (number; default `0`; 0 to 9999)
- Tips:
  - Clock it from a metronome beat; up/down/updown/random set the pattern shape.
  - Wire a Chord node into Notes to arpeggiate real harmony; otherwise it uses the root triad.
  - Reset returns to the start of the cycle (and re-seeds random mode) for tight loops.

### `cellular-rhythm` (Cellular Rhythm)

A one-dimensional cellular automaton is a row of cells that are on or off; a Rule number (0–255) decides each cell’s next state from itself and its two neighbours. Read as a drum pattern, the row plays across one bar per clock steps, then evolves into the next generation, so the rhythm keeps changing in a structured way. Rule 110 and Rule 30 give complex, never-quite-repeating grooves; Rule 90 draws fractal Sierpinski patterns.

- Inputs:
  - `clock` trigger
  - `reset` trigger
  - `rule` number
- Outputs:
  - `trigger` trigger
  - `gate` boolean
  - `step` number
  - `generation` number
  - `row` array
- Controls:
  - `rule` (number; default `110`; 0 to 255)
  - `width` (number; default `16`; 4 to 64)
  - `start` (select; default `single`; one of `single` (One live cell), `random` (Random (per Seed)))
  - `seed` (number; default `0`; 0 to 9999)
- Tips:
  - Clock it at sixteenths from a Metronome and wire Hit into a Bellows Instrument on a drum preset or engine.
  - Use two of these with different rules (or seeds) for kick and hat lines that interlock.
  - Row outputs the whole current pattern, ready for a Step Sequencer or visuals.

### `chord` (Chord)

A harmony source: pick a root and chord quality and it emits the chord as a MIDI note ARRAY (plus its root, bass note, and symbol like "Cmaj7"). Stateless — it recomputes every frame and passes any incoming trigger edge straight through, so it changes WHICH notes, never WHEN. Because Notes is an array, wire it into an Arpeggiator (or a poly voice) rather than straight into a mono instrument, which plays a single note per trigger. Feed a MIDI number into Root to transpose the chord live from a sequencer or LFO.

- Inputs:
  - `root` number
  - `trigger` trigger
- Outputs:
  - `notes` data
  - `root` number
  - `bass` number
  - `name` string
  - `trigger` trigger
- Controls:
  - `rootPc` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `type` (select; default `maj`; one of `maj`, `min`, `maj7`, `m7`, `7`, `dim`, `aug`, `sus2`, `sus4`, `6`, `m6`, `add9`, `m7b5`, `mMaj7`, `maj9`, `m9`, and 1 more (see the control in the app))
  - `octave` (number; default `4`; 1 to 7)
  - `inversion` (number; default `0`; -3 to 3)
- Tips:
  - Notes is an ARRAY — route it into an Arpeggiator to play the chord one note at a time.
  - Inversion rotates the voicing up (+) or down (−) without changing the chord.
  - Connect a MIDI number to Root to drive chord changes from a sequencer or random source.

### `chord-detect` (Chord Detect)

Listens to a set of notes (MIDI numbers, e.g. the held keys of a MIDI keyboard or a Chord node’s output) and names the chord: C, Am, G7, Dm7, F#m7b5, Csus4 and so on, with inversions and slash bass. It also gives the chord’s Roman numeral in the key you choose (ii7, V, IVmaj7…), handy for teaching, visuals that react to harmony, or routing logic by chord.

- Inputs:
  - `notes` array
- Outputs:
  - `chord` string
  - `roman` string
  - `root` string
  - `found` boolean
- Controls:
  - `key` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `major`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`)
  - `flats` (toggle; default `false`)
- Tips:
  - The lowest note counts as the bass, so an inversion reads as e.g. C/E.
  - Wire the Chord output into a Monitor or Text node to display what is being played.

### `cue-list` (Cue List)

Runs a show from a written list. Each line is a time, a name and a value, e.g. "0:08.0  drop  1"; when the playhead passes a cue, Value, Cue and Index switch to it and Cue fired fires. Play starts or resumes, Stop pauses, Go to jumps to a cue by number or name. Loop starts over at Length, or at the last cue.

- Inputs:
  - `play` trigger: Starts from the beginning, or resumes after Stop
  - `stop` trigger: Pauses where it is
  - `goto` any: Jumps to a cue by its number (0 = first) or its name
- Outputs:
  - `value` any: The current cue's value: a number, or text
  - `cue` string: The current cue's name
  - `index` number: The current cue's number, 0 for the first (-1 before it)
  - `fired` trigger: Fires as each cue starts
  - `time` number: Seconds since the start
  - `playing` boolean
- Controls:
  - `cues` (text; default (5-line text; see the app); multi-line): One cue per line: time (0:04.5 or 4.5), name, value. # starts a comment.
  - `loop` (toggle; default `false`)
  - `length` (number; default `0`; 0 to …; used when loop = true): Loop: start over after this many seconds (0 = at the last cue)
  - `autoplay` (toggle; default `false`): Start playing when the flow does
- Tips:
  - Value into a Map Range or a crossfade to script the intensity of a piece.
  - Cue into a Switch or a Compare to change scenes by name.
  - Turn on Play on start for an installation that runs its script by itself.

### `delay` (Delay)

Replays its input after a configurable delay in milliseconds — exactly as it arrived, including gaps, so a delayed trigger is still a single pulse and a continuous value stays continuous. Useful for staggering events, creating echo-like timing patterns, or offsetting signals in a chain.

- Inputs:
  - `value` any
  - `delay` number
- Outputs:
  - `value` any
- Controls:
  - `delay` (number; default `500`; 0 to 10000)
- Tips:
  - Chain multiple delay nodes with different times to create a spread of staggered triggers from a single source.
  - Set delay to 0 to use it as a simple pass-through for debugging signal flow.
  - Feeding a trigger through delay and back into the same chain can create repeating loops, but watch for runaway feedback.

### `euclidean` (Euclidean Rhythm)

Generates a Euclidean rhythm — `pulses` onsets spread as evenly as possible across `steps` positions, the pattern behind countless world rhythms (E(3,8) is the tresillo, E(5,8) the cinquillo). Feed the Step input from a Counter (or Metronome → Counter) to walk the pattern; Gate/Value report whether the current step is a pulse, and Pattern outputs the full 0/1 array.

- Inputs:
  - `step` number
- Outputs:
  - `gate` boolean
  - `trigger` trigger
  - `value` number
  - `pattern` array
  - `pulses` number
- Controls:
  - `steps` (number; default `8`; 1 to 64)
  - `pulses` (number; default `3`; 0 to 64)
  - `rotation` (number; default `0`; -64 to 64)
- Tips:
  - Drive Step with a Counter clocked by a Metronome to play the rhythm in time.
  - Try E(3,8), E(5,8), E(7,16) — small pulse counts over larger step counts give classic grooves.
  - Use Rotation to shift where the pattern starts without changing its shape.
  - Wire Onset into a trigger-driven node (sampler, flash, envelope) to sound or light each onset — it pulses once per step that lands on a pulse, even when pulses are adjacent (Gate stays high across them).

### `interval` (Interval)

Emits a trigger output repeatedly at a fixed time interval (first tick one interval after it is enabled). The interval is adjustable in milliseconds (wire it to modulate) and can be toggled on and off; re-enabling restarts the period. Ticks stay on schedule without drifting. This is the go-to node for polling, periodic updates, or any repeating action.

- Inputs:
  - `enabled` boolean
  - `interval` number
- Outputs:
  - `trigger` trigger
- Controls:
  - `interval` (number; default `1000`; 10 to 60000)
  - `enabled` (toggle; default `true`)
- Tips:
  - Very short intervals (under 50ms) can cause performance issues if the downstream chain is expensive.
  - Use the enabled input to gate the interval from another node rather than removing connections.
  - Pair with counter to build a simple clock that tracks how many ticks have elapsed.

### `lfo` (LFO)

Generates a continuous oscillating value (offset ± amplitude) at a given frequency in Hz. Supports sine, square, triangle, and sawtooth waveforms. Frequency, amplitude and offset can be wired for modulation; the phase accumulates smoothly, so changing the frequency never makes the output jump. Reset restarts the cycle (plus the Phase offset). Commonly used to animate parameters like color, position, or shader uniforms over time.

- Inputs:
  - `frequency` number
  - `amplitude` number
  - `offset` number
  - `reset` trigger
- Outputs:
  - `value` number
  - `phase` number: 0–1 through the cycle (Phase offset included): drive other things in step
- Controls:
  - `frequency` (number; default `1`)
  - `amplitude` (number; default `1`)
  - `offset` (number; default `0`)
  - `phase` (slider; default `0`; 0 to 1)
  - `waveform` (select; default `sine`; one of `sine`, `square`, `triangle`, `sawtooth`)
- Tips:
  - Use the offset control to shift the output range so it stays positive when feeding into parameters that do not accept negative values.
  - Square waveform at low frequency works well as an on/off toggle signal.
  - Connect the output to a map-range node to rescale the LFO to any arbitrary range.

### `lsystem-melody` (L-System Melody)

An L-system starts from a short string (the axiom) and rewrites every letter with its rule each generation, growing a long, self-similar string, the same mathematics used to model plants and fractals. Here each letter maps to a scale degree, and the grown string plays one symbol per clock step, so you get melodies whose phrases echo and nest inside each other while staying in key.

- Inputs:
  - `clock` trigger
  - `reset` trigger
- Outputs:
  - `note` number
  - `trigger` trigger
  - `gate` boolean
  - `symbol` string
  - `step` number
  - `length` number
  - `sequence` string
- Controls:
  - `axiom` (text; default `A`)
  - `rules` (text; default `A=AB, B=CA, C=B-`): Each letter is replaced by its right-hand side every generation. Separate rules with commas.
  - `generations` (number; default `4`; 0 to 8)
  - `mapping` (text; default `A=0, B=2, C=4, -=rest`): Scale degree per letter (0 = root, 7 = an octave up); rest for silence. Letters with no mapping are skipped.
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `minor pentatonic`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`, `blues`, `major pentatonic`, `minor pentatonic`, `whole tone`, `chromatic`)
  - `octave` (number; default `4`; 1 to 7)
- Tips:
  - Small changes to a rule change the whole piece; more Generations make longer, more nested melodies.
  - Map a letter to rest (e.g. -=rest) to put breathing space in the line; Gate drops on rests.
  - The Grown String output shows the full sequence it is playing.

### `melody-walk` (Melody Walk)

Generates a melody by taking one stepwise step per clock trigger — a random walk that stays in key and favours small moves, so the line sounds musical rather than jittery. Unlike a plain Random node, motion is tonal and gravitational: Gravity pulls the walk toward the chord tones (root/3rd/5th) so phrases keep resolving home, while Leap Chance lets it occasionally jump. Wire a metronome or step-sequencer into Clock, then Note/Trigger/Velocity into the Bellows Instrument or any synth. The walk is deterministic per Seed, so a flow replays the same melody every time.

- Inputs:
  - `clock` trigger
  - `reset` trigger
- Outputs:
  - `note` number
  - `trigger` trigger
  - `velocity` number
  - `degree` number
- Controls:
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `major`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`, `blues`, `major pentatonic`, `minor pentatonic`, `whole tone`, `chromatic`)
  - `octaveRange` (number; default `2`; 1 to 3)
  - `leapChance` (number; default `0.25`; 0 to 1)
  - `repeatPenalty` (number; default `0.5`; 0 to 1)
  - `gravity` (number; default `0.3`; 0 to 1)
  - `velocity` (number; default `100`; 0 to 127)
  - `seed` (number; default `0`; 0 to 9999)
- Tips:
  - Clock it from a metronome; each edge takes one step of the walk.
  - Raise Gravity for melodies that keep resolving to chord tones; lower it for wandering lines.
  - Leap Chance adds occasional jumps; Repeat Penalty discourages sitting on one note.
  - Reset restarts the exact same walk (per Seed) — great for looped phrases.

### `metronome` (Metronome)

A musical clock that emits beat and bar triggers at a given BPM. Beat fires on every tick of the chosen Subdivision (1/4 = four ticks per beat), while Beat # counts musical beats within the bar (1…Beats/Bar) and Bar # counts bars. Phase runs 0→1 between ticks. Tempo changes are smooth (no jumps), and Swing delays every second tick.

- Inputs:
  - `start` trigger
  - `stop` trigger
  - `bpm` number
- Outputs:
  - `beat` trigger
  - `bar` trigger
  - `beatNum` number
  - `barNum` number
  - `phase` number
- Controls:
  - `bpm` (number; default `120`; 20 to 300)
  - `beatsPerBar` (number; default `4`; 1 to 16)
  - `subdivision` (select; default `1`; one of `1`, `1/2`, `1/4`, `1/8`, `1/16`)
  - `swing` (slider; default `0`; 0 to 100)
  - `running` (toggle; default `true`)
- Tips:
  - Use the phase output with a map-range node to create smooth animations that lock to the beat.
  - Swing delays every second tick (the off-beat); with subdivision 1/2 or 1/4 that gives classic swung eighths / sixteenths.
  - Feed the bar trigger into a step-sequencer reset input to keep patterns aligned across changes.

### `midi-clock` (MIDI Clock)

Keeps LATCH in time with other music gear and software. Follow incoming clock gives the tempo (BPM), whether it is playing, and a Beat trigger on every quarter note, from a DAW, drum machine or DJ software sending MIDI clock. Send clock makes LATCH the clock: it sends 24 ticks per beat at its BPM, plus Start and Stop, scheduled ahead so the timing stays steady.

Needs a MIDI device and the desktop app or a browser with Web MIDI. Also listed under `connectivity` in the palette.

- Inputs:
  - `bpm` number: Overrides the BPM control
  - `start` trigger: Starts the clock from the top
  - `stop` trigger
- Outputs:
  - `bpm` number: Following: measured from the clock; sending: what it sends
  - `playing` boolean
  - `beat` trigger: Every quarter note
  - `beatNum` number: Quarter notes since Start
  - `phase` number: How far through the beat, 0–1 (following)
  - `started` trigger: Fires on Start or Continue
  - `stopped` trigger
- Controls:
  - `mode` (select; default `follow`; one of `follow` (Follow incoming clock), `send` (Send clock)): Follow another device, or be the clock
  - `inDevice` (select; default `""`; used when mode = follow): Which device sends the clock
  - `outDevice` (select; default `""`; used when mode = send): Which device receives the clock
  - `bpm` (number; default `120`; 20 to 300; used when mode = send)
  - `autoStart` (toggle; default `true`; used when mode = send): Send Start as soon as the flow plays
- Tips:
  - Following: BPM, Started and Stopped into a Metronome's BPM, Start and Stop keep every LATCH pattern in time with the DAW.
  - Beat and Phase drive visuals on the beat; Beat # counts bars with a Modulo of 4.
  - Sending keeps running with the window hidden, so an installation can clock hardware.
  - In most DAWs, turn on "Send MIDI clock" (or Sync) for the port LATCH listens to.

### `progression` (Progression)

Generates a full harmonic progression and walks it one bar per clock trigger, emitting a smoothly voice-led chord each step. The bellowsjs planner builds a diatonic degree sequence (starting and, with Cadence on, ending on the tonic) for the chosen key; each bar is realized as a triad and voice-led from the previous chord so voices move by the smallest interval. Wire a metronome or bar clock into Advance, then Voicing into the Bellows Instrument (or fan Root/Bass into a synth). Everything is deterministic per Seed, so a flow replays note-for-note.

- Inputs:
  - `clock` trigger
  - `reset` trigger
- Outputs:
  - `notes` data
  - `root` number
  - `bass` number
  - `roman` string
  - `degree` number
  - `trigger` trigger
- Controls:
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `major`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`)
  - `bars` (number; default `4`; 2 to 16)
  - `cadence` (toggle; default `true`)
  - `octave` (number; default `4`; 2 to 6)
  - `voiceLow` (number; default `48`; 36 to 72)
  - `voiceHigh` (number; default `84`; 60 to 96)
  - `seed` (number; default `0`; 0 to 9999)
- Tips:
  - Clock Advance from a bar-length metronome pulse; each edge moves to the next chord.
  - Voicing is a polyphonic MIDI array — feed it straight into a poly synth or the Bellows Instrument; Bass gives you the lowest voice for a separate bassline.
  - The first Advance after Play or Reset sounds the tonic (bar 0); each later edge moves one bar.
  - Reset returns to the tonic (bar 0) without regenerating; change Seed to compose a new progression.
  - With 2 bars and Cadence on, the plan is a half cadence (tonic → dominant-function chord).

### `ramp` (Ramp)

Gives a value that climbs steadily from From to To. In Loop it starts over at the top, at Rate cycles a second: a phasor, the clock behind sequencers, scanning and rotation. In Once it climbs one time, over Duration seconds, when Start fires, then holds at To and fires Done: fades, wipes and transitions. Phase is always 0–1, ready for an Easing node to shape the motion.

- Inputs:
  - `start` trigger: From the beginning (Once: runs it; Loop: restarts the cycle)
  - `reset` trigger: Back to From (Once: and stops)
  - `rate` number: Overrides the Rate control (cycles a second)
  - `duration` number: Overrides the Duration control (seconds)
- Outputs:
  - `value` number: From → To
  - `phase` number: 0–1 through the cycle
  - `wrap` trigger: Loop: fires as each cycle starts again. Once: fires when it reaches To
  - `running` boolean
- Controls:
  - `mode` (select; default `loop`; one of `loop` (Loop (phasor)), `once` (Once)): Loop climbs again and again; Once climbs one time when started
  - `rate` (number; default `1`; -50 to 50; used when mode = loop): Cycles a second; negative runs it backwards
  - `duration` (number; default `1`; 0 to 3600; used when mode = once): How long one climb takes
  - `from` (number; default `0`): Where it starts
  - `to` (number; default `1`): Where it ends
  - `autoStart` (toggle; default `false`; used when mode = once): Once: run as soon as the flow plays
- Tips:
  - Ramp → Easing → anything gives smooth starts and stops; Phase into a Map Range reaches any range.
  - Wrap fires once a cycle: a steady pulse at any rate, in step with the ramp.
  - Once with a long Duration and Done into the next Ramp's Start chains steps of a show.
  - Edge on Value fires when the ramp passes a point of your choosing.

### `repeat` (Repeat)

Each Trigger starts a burst: Repeat fires Count times, Spacing apart, sending 0, 1, 2… out of Index with each, then fires Done. A new Trigger mid-burst starts over; Stop ends it. Fires are at least two frames apart so each registers as its own trigger.

- Inputs:
  - `trigger` trigger: Starts a burst (restarts one in progress)
  - `stop` trigger: Ends a burst early
  - `count` number
  - `spacing` number
- Outputs:
  - `trigger` trigger: Fires Count times per burst
  - `index` number: 0, 1, 2… for each fire in the burst
  - `done` trigger: Fires once after the last
  - `active` boolean: A burst is running
- Controls:
  - `count` (number; default `4`; 1 to 10000)
  - `spacing` (number; default `100`; 0 to …): Time between fires, in the unit below
  - `unit` (select; default `ms`; one of `ms` (Milliseconds), `frames` (Frames)): Milliseconds, or frames. Fires are always at least 2 frames apart, so each one registers as its own trigger.
- Tips:
  - A drum hit through Repeat (Count 3, Spacing 60 ms) makes a ratchet or a flam.
  - Index into a Map Range or an array lookup steps through values during the burst.
  - Done into another node chains an action after the burst.

### `scale-quantize` (Scale Quantize)

Forces incoming MIDI notes into a musical key. Pick a root and scale; every note fed in is snapped to the nearest scale tone (ties resolve down), transposed, and clamped to the 0–127 MIDI range. It only changes WHICH note plays, never WHEN — the trigger passes straight through, so wire a random/LFO/sequencer into Note and a clock into Trigger, then out to any synth or the Bellows Instrument.

- Inputs:
  - `note` number
  - `trigger` trigger
- Outputs:
  - `note` number
  - `trigger` trigger
  - `degree` number
  - `inScale` boolean
- Controls:
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`)
  - `scaleName` (select; default `major`; one of `major`, `minor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `harmonic minor`, `melodic minor`, `blues`, `major pentatonic`, `minor pentatonic`, `whole tone`, `chromatic`)
  - `transpose` (number; default `0`; -24 to 24)
- Tips:
  - Feed a Random or LFO node into Note to get melodic, always-in-key results.
  - The Trigger input is passed through unchanged — drive it from a metronome or step sequencer.
  - Degree reports the scale-degree index of the output; In Scale is true when the raw input already fit the key.

### `schedule` (Schedule)

Fires its Trigger at set times while the flow plays: every day at one or more times, at sunrise or sunset (shifted by minutes, for your latitude and longitude), or on a cron pattern for anything else. Days narrows it to weekdays or weekends. Next shows when it fires next, and Fire now tries it straight away. It keeps firing while the window is hidden. Times passed while the flow was stopped are not made up.

- Inputs:
  - `enabled` boolean: Overrides the Enabled control
  - `latitude` number: Overrides the Latitude control
  - `longitude` number: Overrides the Longitude control
- Outputs:
  - `trigger` trigger: Fires at each scheduled time
  - `next` string: When it fires next, like "today 18:42"
  - `nextIn` number: Seconds until it fires next; −1 when it won't
- Controls:
  - `mode` (select; default `time`; one of `time` (At a time), `sun` (At sunrise or sunset), `cron` (On a cron pattern)): When to fire
  - `times` (text; default `09:00`; used when mode = time): One or more, like 09:00, 18:30 (or 6:30 pm)
  - `event` (select; default `sunset`; one of `sunrise` (Sunrise), `sunset` (Sunset); used when mode = sun)
  - `offset` (number; default `0`; -720 to 720; used when mode = sun): Minutes before (−) or after (+) the sun event
  - `latitude` (number; default `0`; -90 to 90; used when mode = sun): North positive
  - `longitude` (number; default `0`; -180 to 180; used when mode = sun): East positive
  - `days` (select; default `every`; one of `every` (Every day), `weekdays` (Weekdays (Mon–Fri)), `weekends` (Weekends); used when mode is time or sun): Which days it fires on
  - `cron` (text; default `0 * * * *`; used when mode = cron): minute hour day month weekday (an optional seconds field first); 0 * * * * = every hour
  - `enabled` (toggle; default `true`)
- Tips:
  - Two Schedules (09:00 and 18:00) into a Toggle's set and reset inputs switch an installation on and off each day.
  - At sunrise or sunset with an Offset of −30 starts the evening look half an hour before dark; wire a Location node into Latitude and Longitude to follow the device.
  - Cron covers the rest: */15 * * * * is every quarter hour, 0 9 * * 1 is Mondays at 09:00, and a sixth field in front adds seconds.
  - For a fixed number of seconds or milliseconds between ticks, use Interval.

### `start` (Start)

Fires a single trigger when the flow begins running. This is useful for initialization tasks like loading assets, setting default values, or kicking off a sequence that should begin automatically.

- Inputs: none
- Outputs:
  - `trigger` trigger
- Tips:
  - Connect to a delay node if you need initialization to happen slightly after startup rather than immediately.
  - Use it to trigger an image-loader or video-player so media is ready as soon as the flow starts.
  - Only fires once per flow start; stopping and restarting the flow will fire it again.

### `step-sequencer` (Step Sequencer)

A pattern sequencer that advances through a configurable number of steps on each incoming clock trigger; the first clock after start or Reset plays step 1. Each step holds a value (above 0.5 opens the gate). Supports forward, backward, ping-pong, and random playback modes.

- Inputs:
  - `clock` trigger
  - `reset` trigger
- Outputs:
  - `gate` trigger
  - `value` number
  - `step` number
- Controls:
  - `steps` (number; default `8`; 1 to 64)
  - `mode` (select; default `Forward`; one of `Forward`, `Backward`, `Ping-Pong`, `Random`)
  - `stepValues` (data; default `[]`)
- Tips:
  - Feed the clock input from a metronome beat output to keep the sequence locked to tempo.
  - Use the value output to drive shader uniforms or color parameters for rhythmic visual changes.
  - Ping-pong mode doubles the effective pattern length without needing twice as many steps.

### `tap-tempo` (Tap Tempo)

Pulse the Tap input in time with a beat and it reports the tempo in BPM (and the beat period in seconds), averaged over your last few taps. Pause for more than ~2 seconds and the next tap starts a fresh count.

- Inputs:
  - `tap` trigger
  - `reset` trigger
- Outputs:
  - `bpm` number
  - `period` number
  - `taps` number
- Tips:
  - Wire a Trigger button, MIDI note, or keyboard key into Tap to set tempo by hand.
  - Feed BPM into a Metronome or LFO so the rest of the patch follows your tapped tempo.
  - Pulse Reset to clear and start over.

### `time` (Time)

Outputs the current elapsed time in seconds, the delta time between frames, and the current frame number. These values update every frame and are the primary way to drive continuous animations.

- Inputs: none
- Outputs:
  - `time` number
  - `delta` number
  - `frame` number
- Tips:
  - Use the delta output to make animations frame-rate independent by multiplying movement values by it.
  - The time output grows without bound, so use modulo via an expression node if you need a repeating cycle.
  - Feed the frame output into a modulo expression to trigger something every Nth frame.

### `timeline` (Timeline)

Draws values over time and plays them back: each track is a curve from the start of the timeline to its end, and its output follows the curve as the playhead moves, scaled from the track's Min to its Max. Use it for anything timed: a fade over eight seconds, a camera sweep, lights that build through a song, a scene that changes on cue. Loop plays it round again; Play, Stop and Restart drive it from triggers, and a number wired into Time scrubs it by hand.

- Inputs:
  - `play` trigger: Plays from where it is (from the start if it had ended)
  - `stop` trigger: Pauses where it is
  - `restart` trigger: Back to the start, playing
  - `time` number: Seconds: wired, it sets the playhead instead of the clock (scrub)
  - `speed` number: Overrides the Speed control
- Outputs:
  - `track1` number
  - `track2` number
  - `track3` number
  - `track4` number
  - `time` number: Seconds from the start
  - `progress` number: 0 at the start, 1 at the end
  - `playing` boolean
  - `end` trigger: Fires each time it reaches the end
- Controls:
  - `duration` (number; default `8`; 0.1 to 3600)
  - `loop` (toggle; default `true`)
  - `autoPlay` (toggle; default `true`)
  - `speed` (number; default `1`; -10 to 10): 2 plays twice as fast, -1 backwards
  - `tracks` (select; default `2`; one of `1`, `2`, `3`, `4`)
  - `curve1` (curve; default `[[0,0],[1,1]]`; used when tracks is 1 or 2 or 3 or 4): Across is time, start to end; up is the value, Min to Max
  - `min1` (number; default `0`; used when tracks is 1 or 2 or 3 or 4)
  - `max1` (number; default `1`; used when tracks is 1 or 2 or 3 or 4)
  - `curve2` (curve; default `[[0,0],[0.5,1],[1,0]]`; used when tracks is 2 or 3 or 4): Across is time, start to end; up is the value, Min to Max
  - `min2` (number; default `0`; used when tracks is 2 or 3 or 4)
  - `max2` (number; default `1`; used when tracks is 2 or 3 or 4)
  - `curve3` (curve; default `[[0,1],[1,0]]`; used when tracks is 3 or 4): Across is time, start to end; up is the value, Min to Max
  - `min3` (number; default `0`; used when tracks is 3 or 4)
  - `max3` (number; default `1`; used when tracks is 3 or 4)
  - `curve4` (curve; default `[[0,0],[0.25,1],[0.75,1],[1,0]]`; used when tracks is 4): Across is time, start to end; up is the value, Min to Max
  - `min4` (number; default `0`; used when tracks is 4)
  - `max4` (number; default `1`; used when tracks is 4)
- Tips:
  - Click empty space on a curve to add a point, drag to move it, double-click to remove it.
  - End fires when it reaches the end: chain timelines, or step a Cue List.
  - Wire a Slider into Time to scrub through it while you design.
  - Speed -1 plays it backwards; with Loop on it goes round the other way.

### `timer` (Timer)

A stopwatch-style timer that counts elapsed seconds when running. It is started, stopped (paused) and reset by the rising edge of each trigger input; reset also stops it. The running output indicates whether the timer is currently active.

- Inputs:
  - `start` trigger
  - `stop` trigger
  - `reset` trigger
- Outputs:
  - `elapsed` number
  - `running` boolean
- Tips:
  - Use the elapsed output with a clamp node to create a one-shot animation that plays for a fixed duration.
  - Send a reset trigger followed by a start trigger to cleanly restart the timer from zero.
  - Combine with an expression node to convert elapsed seconds into a countdown by subtracting from a target duration.

## Math nodes (`math`)

### `abs` (Absolute)

Returns the absolute value of the input, converting negative numbers to positive. Zero and positive values pass through unchanged. Commonly used to get magnitude without regard to sign.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Tips:
  - Use after subtract to get the distance between two values.
  - Combine with compare to check if a value exceeds a threshold in either direction.

### `add` (Add)

Adds two numbers together and outputs the sum. This is one of the core arithmetic operations. Use it to combine values, apply offsets, or accumulate totals.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - Chain with a constant node to add a fixed offset to a signal.
  - Pair with multiply to build linear transformations (multiply then add).

### `atan2` (Atan2)

Computes atan2(Y, X) — the angle of the vector (X, Y) measured from the positive X axis, in radians from −π to π. Unlike a plain arctangent it uses the signs of both inputs to return the correct quadrant, so it never loses direction.

- Inputs:
  - `y` number
  - `x` number
- Outputs:
  - `result` number
- Controls:
  - `degrees` (toggle; default `false`)
- Tips:
  - Feed a delta (target − current) on each axis to get the heading toward a point.
  - Pipe the result into sin/cos (Trig), or enable Output Degrees (−180…180) for degree-based rotations such as Transform 2D.

### `clamp` (Clamp)

Constrains a value to stay within a minimum and maximum range. Values below the minimum are raised to the minimum, and values above the maximum are lowered to the maximum. Values already within range pass through unchanged.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `min` (number; default `0`)
  - `max` (number; default `1`)
- Tips:
  - Place after map-range to ensure the output never exceeds the target bounds.
  - Use with lerp to keep interpolation parameters in the 0 to 1 range.

### `derivative` (Derivative)

Outputs how fast the input is changing, per second (the discrete time derivative). Positive when rising, negative when falling, zero when steady. Frame-rate independent.

- Inputs:
  - `value` number
- Outputs:
  - `derivative` number
- Tips:
  - Feed a slider or audio level in to detect sudden jumps or motion.
  - Pair with Slew Limiter or Smooth first if the input is noisy, since differentiation amplifies noise.

### `divide` (Divide)

Divides the first input by the second and outputs the quotient. Division by zero is guarded: instead of Infinity or NaN, it outputs 0.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - It outputs 0 when the divisor is 0; for a different fallback, guard the denominator with a compare node upstream.
  - Combine with modulo to get both the quotient and remainder of a division.

### `easing` (Easing)

Maps a 0–1 input through a classic easing curve, giving motion character — accelerate in, decelerate out, overshoot (back), spring (elastic), or settle (bounce). Drop it between any 0–1 signal (LFO, Noise, an envelope, a normalized Counter) and whatever it drives. Back/elastic curves intentionally overshoot the 0–1 range; turn off Clamp Input to extrapolate beyond the ends.

- Inputs:
  - `t` number
- Outputs:
  - `value` number
- Controls:
  - `curve` (select; default `in-out-cubic`; one of `linear`, `in-quad`, `out-quad`, `in-out-quad`, `in-cubic`, `out-cubic`, `in-out-cubic`, `in-sine`, `out-sine`, `in-out-sine`, `in-expo`, `out-expo`, `in-out-expo`, `in-back`, `out-back`, `in-out-back`, and 4 more (see the control in the app))
  - `clampInput` (toggle; default `true`)
- Tips:
  - Feed a linear ramp (Time → Map Range to 0–1) in, and the eased output drives natural-looking motion.
  - out-back and out-elastic add a lively overshoot to transitions; out-bounce settles like a dropped ball.
  - Chain after an LFO to turn a plain sine into a punchier, shaped pulse.
  - It complements Smoothstep (a single fixed curve) with a whole library of shapes.

### `histogram` (Histogram)

Sorts each value into bins and counts them: Even slices splits Min–Max into Count equal ranges; Whole numbers gives one bin per whole number. Counts is the list of tallies, Most common the value of the fullest bin. Window keeps only recent values, so the shape follows what is happening now. Sample on trigger counts only when Sample fires, e.g. once per note.

- Inputs:
  - `value` number
  - `trigger` trigger: With Sample on trigger, counts the value only when this fires
  - `reset` trigger
- Outputs:
  - `counts` array: How many values fell in each bin
  - `mostCommon` number: The value of the fullest bin (its whole number, or the middle of its range)
  - `total` number: Values counted
- Controls:
  - `mode` (select; default `even`; one of `even` (Even slices), `whole` (Whole numbers)): Even: Count equal slices from Min to Max. Whole numbers: one bin per whole number from Min to Max.
  - `bins` (number; default `10`; 1 to 1024; used when mode = even)
  - `min` (number; default `0`)
  - `max` (number; default `1`)
  - `window` (number; default `0`; 0 to 100000): Count only the last this-many values (0 = everything since start or Reset)
  - `sample` (select; default `every-frame`; one of `every-frame` (Every frame), `on-trigger` (On trigger))
- Tips:
  - Feed notes in with Sample on trigger, then wire Counts into Random's Weights (Weighted kind): it plays new notes as often as yours occurred.
  - Brightness from Analyze Image with a Window of 300 shows how a scene's light has been spread over the last few seconds.

### `integral` (Integral)

Accumulates the input over time (the discrete time integral). A constant input ramps steadily; a velocity input integrates to a position. Frame-rate independent. Set Clamp Max greater than Clamp Min to bound the result; leave them equal (e.g. both 0) for no clamp.

- Inputs:
  - `value` number
  - `reset` trigger
- Outputs:
  - `integral` number
- Controls:
  - `min` (number; default `0`)
  - `max` (number; default `0`)
- Tips:
  - Integrate a Derivative (or velocity) to recover position.
  - Pulse Reset to zero the accumulator.

### `lerp` (Lerp)

Performs linear interpolation between values A and B using parameter T. When T is 0, the output equals A. When T is 1, the output equals B. Values of T between 0 and 1 produce a proportional blend.

- Inputs:
  - `a` number
  - `b` number
  - `t` number
- Outputs:
  - `result` number
- Tips:
  - Clamp T to the 0-1 range to prevent extrapolation beyond A and B.
  - Feed an LFO or time-based signal into T for animated transitions.

### `map-range` (Map Range)

Rescales a value from one numeric range to another. For example, an input in the 0-1 range can be mapped to 0-100. The mapping is linear and does not clamp, so values outside the input range will extrapolate.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `inMin` (number; default `0`)
  - `inMax` (number; default `1`)
  - `outMin` (number; default `0`)
  - `outMax` (number; default `100`)
- Tips:
  - Follow with a clamp node if you need to prevent extrapolation beyond the output range.
  - Use remap instead if you need built-in clamping and easing options.

### `max` (Max)

Outputs whichever of the two inputs is larger. Both inputs default to 0 when unconnected. Unlike the Max control on Clamp, this compares two live signals against each other every frame.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - Use as a floor: max(signal, limit) never lets the signal drop below limit.
  - max(signal, 0) rectifies a bipolar signal — a cheap half-wave rectifier.

### `min` (Min)

Outputs whichever of the two inputs is smaller. Both inputs default to 0 when unconnected. Unlike the Min control on Clamp, this compares two live signals against each other every frame.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - Use as a ceiling: min(signal, limit) never lets the signal exceed limit.
  - Pair with max to build a two-node clamp when the bounds are themselves signals.

### `modulo` (Modulo)

Computes the remainder after dividing a value by a divisor. Supports Standard (JS %, sign of the value), Positive (Euclidean, always 0…|divisor|) and Floor (Python-style, sign of the divisor) modes. The Quotient output is the matching integer division. Useful for creating repeating patterns and cyclic behavior from increasing values.

- Inputs:
  - `value` number
  - `divisor` number
- Outputs:
  - `result` number
  - `quotient` number
- Controls:
  - `divisor` (number; default `1`)
  - `mode` (select; default `Standard`; one of `Standard`, `Positive`, `Floor`)
- Tips:
  - Use Positive mode to ensure the result is always non-negative.
  - Combine with time to create looping counters or repeating animations.

### `multiply` (Multiply)

Multiplies two numbers together and outputs the product. This is one of the core arithmetic operations. Use it for scaling values, applying gain, or computing areas and rates.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - Multiply by -1 to negate a signal without using a subtract node.
  - Chain with add to build linear equations of the form (a * x + b).

### `noise` (Noise)

Generates coherent (smooth) noise using a 3D simplex field. Unlike Random, nearby inputs give nearby outputs, so driving the X input with Time produces flowing, organic motion rather than jitter. The value output is roughly -1..1 and normalized is 0..1. Wire X/Y/Z to sample a 1D, 2D, or 3D slice of the field.

- Inputs:
  - `x` number
  - `y` number
  - `z` number
- Outputs:
  - `value` number
  - `normalized` number
- Controls:
  - `frequency` (number; default `1`)
  - `octaves` (number; default `1`; 1 to 8)
  - `seed` (number; default `0`)
- Tips:
  - Wire a Time node into X for a continuously evolving 1D signal — the backbone of organic animation.
  - Raise Octaves to add finer fractal detail (fBm); Frequency sets the base scale.
  - Change Seed to get a completely different field while keeping the same motion settings.
  - Feed the output into a Shader uniform or Displacement strength for liquid, smoke-like visuals.

### `power` (Power/Root)

Applies power, root, and logarithmic functions to numeric values. Includes power, square root, cube root, natural log, log base 10, and exponential operations. Select the desired operation from the dropdown.

- Inputs:
  - `base` number
  - `exponent` number
- Outputs:
  - `result` number
- Controls:
  - `operation` (select; default `Power`; one of `Power`, `Sqrt`, `Cbrt`, `Log`, `Log10`, `Ln`, `Exp`)
  - `exponent` (number; default `2`)
- Tips:
  - Use Sqrt for distance calculations after summing squared components.
  - Apply Log or Ln to compress large value ranges into smaller ones.

### `quantize` (Quantize)

Rounds a value to the nearest multiple of the specified step size. For example, with a step of 0.25, the value 0.3 becomes 0.25 and 0.4 becomes 0.5. Useful for snapping continuous signals to discrete levels.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `step` (number; default `1`; 0 to …)
  - `mode` (select; default `round`; one of `round`, `floor`, `ceil`)
- Tips:
  - Set the step to 1 for standard integer rounding.
  - Use floor / ceil mode to always snap down / up instead of to the nearest step.
  - Use with smooth to get stepped output that still transitions smoothly between levels.

### `random` (Random)

Draws random numbers, every frame or on each Trigger. Kind picks how: Uniform gives any value between Min and Max; Walk wanders up and down by at most Step size, bouncing off Min and Max; Shuffle deals every whole number from Min to Max once, in random order, before any repeats; Weighted picks index 0, 1, 2… with the odds in Weights and gives Min + index. A wired Seed makes Uniform a fixed value per seed and the other kinds a repeatable sequence.

- Inputs:
  - `seed` number
  - `trigger` trigger
  - `weights` array: Weighted: how likely each index is, e.g. a Histogram's counts
- Outputs:
  - `result` number
  - `index` number: Which value was picked: its position from Min (Shuffle, Weighted, whole-number Uniform and Walk)
- Controls:
  - `kind` (select; default `uniform`; one of `uniform` (Uniform), `walk` (Walk), `shuffle` (Shuffle), `weighted` (Weighted)): Uniform: any value. Walk: wanders from the last value. Shuffle: every whole number from Min to Max once before any repeats. Weighted: picks indexes by weight.
  - `min` (number; default `0`)
  - `max` (number; default `1`)
  - `step` (number; default `0.1`; 0 to …; used when kind = walk): Walk: the most it moves per draw
  - `weights` (text; default `1, 1, 1`; used when kind = weighted): Weighted: one weight per index, e.g. "4, 2, 1" makes index 0 four times as likely as index 2. A wired Weights input replaces it.
  - `mode` (select; default `every-frame`; one of `every-frame`, `on-trigger`)
  - `integer` (toggle; default `false`): Whole numbers (Shuffle and Weighted always are)
- Tips:
  - Walk with a small Step size on a filter cutoff or a colour drifts organically instead of jumping.
  - Shuffle on a Metronome plays every clip or note once before repeating any, like a DJ's shuffle.
  - Wire a Histogram's counts into Weights: Random then picks values as often as they turned up in the input.

### `remap` (Remap)

Rescales a value from one range to another with optional clamping and easing. Unlike map-range, this node can clamp the output to the target range and apply ease-in, ease-out, or ease-in-out curves. Good for shaping sensor data or animation curves.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `inMin` (number; default `0`)
  - `inMax` (number; default `1`)
  - `outMin` (number; default `0`)
  - `outMax` (number; default `100`)
  - `clamp` (toggle; default `true`)
  - `easing` (select; default `linear`; one of `linear`, `ease-in`, `ease-out`, `ease-in-out`)
- Tips:
  - Enable Clamp to prevent output from exceeding the target range.
  - Use ease-in-out for natural-feeling transitions between value ranges.

### `slew-limiter` (Slew Limiter)

Caps the rate at which the output can move toward the input. Rising and falling can have different speeds, so you get asymmetric glide / portamento. Unlike Smooth or Spring it moves at a constant rate, not an eased curve.

- Inputs:
  - `value` number
  - `reset` trigger
- Outputs:
  - `value` number
- Controls:
  - `rise` (number; default `1`; 0 to 1000)
  - `fall` (number; default `1`; 0 to 1000)
- Tips:
  - Use a fast Rise and slow Fall for envelope-follower-style decay.
  - Pulse Reset to jump instantly to the current input.

### `smooth` (Smooth)

Applies exponential smoothing to a value, gradually moving the output toward the input over time. Lower factor values produce slower, smoother transitions while higher values track the input more closely. Useful for dampening noisy or jittery signals.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `factor` (slider; default `0.1`; 0.01 to 1)
- Tips:
  - Start with a factor around 0.1 and adjust based on how responsive you need the output to be.
  - Place after any sensor or rapidly changing input to remove noise.

### `smoothstep` (Smoothstep)

Applies Hermite interpolation to produce a smooth S-curve between 0 and 1. Values below edge0 output 0, values above edge1 output 1, and values between are smoothly interpolated. This is the classic smoothstep function from shader programming.

- Inputs:
  - `value` number
  - `edge0` number
  - `edge1` number
- Outputs:
  - `result` number
- Controls:
  - `edge0` (number; default `0`)
  - `edge1` (number; default `1`)
- Tips:
  - Use as a softer alternative to step when you want gradual transitions instead of hard cutoffs.
  - Set edge0 and edge1 to control where the transition begins and ends.

### `spring` (Spring)

Drives a value toward its Target with spring physics rather than a fixed curve — so it overshoots and settles like a real object. Lower Friction = bouncier; higher Mass = heavier/slower; Tension is the pull strength. Unlike Easing (fixed-duration curves) it responds continuously to a moving target, making it ideal for follow-the-cursor / follow-the-audio motion. Value is the position, Velocity the current speed, and At Rest fires once it settles.

- Inputs:
  - `target` number
  - `reset` trigger
- Outputs:
  - `value` number
  - `velocity` number
  - `atRest` boolean
- Controls:
  - `tension` (number; default `120`; 1 to 1000)
  - `friction` (number; default `14`; 0 to 100)
  - `mass` (number; default `1`; 0.1 to 20)
- Tips:
  - Wire a Slider, XY Pad, or audio level into Target for lively, organic following.
  - Drop Friction toward 5–8 for pronounced bounce; raise it past ~25 for a smooth, no-overshoot ease.
  - Pulse Reset to snap instantly to the target with no animation.
  - Feed Velocity into a blur or shake amount so fast motion adds energy to the visuals.

### `step` (Step)

Outputs 0 when the input is below the edge value and 1 when it is at or above the edge. This is a hard threshold function, also known as the Heaviside step. Useful for converting continuous signals into binary on/off states.

- Inputs:
  - `value` number
  - `edge` number
- Outputs:
  - `result` number
- Controls:
  - `edge` (number; default `0.5`)
- Tips:
  - Use smoothstep instead if you need a gradual transition around the threshold.
  - Feed the output into a gate or switch to control flow based on a threshold.

### `subtract` (Subtract)

Subtracts the second input from the first and outputs the difference. This is one of the core arithmetic operations. Use it to compute offsets, deltas, or distances between values.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` number
- Tips:
  - Follow with abs to get the unsigned distance between two values.
  - Use to compute frame-to-frame deltas by subtracting the previous value from the current.

### `trig` (Trig)

Applies trigonometric functions including sin, cos, tan, and their inverses and hyperbolic variants. The input is treated as radians by default, but a toggle lets you work in degrees instead. Useful for circular motion, oscillation, and angle calculations.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `function` (select; default `sin`; one of `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`)
  - `degrees` (toggle; default `false`)
- Tips:
  - Enable Use Degrees if your angle source provides values in degrees rather than radians.
  - Feed a time-based ramp into sin or cos to generate smooth oscillations.

### `tween-to-target` (Tween To Target)

Continuously eases its output toward the Target with an exponential approach — fast at first, slowing as it arrives — and stays consistent across frame rates. Unlike the Easing node (fixed-duration curve on a 0–1 input) it tracks a target that keeps moving. Arrived fires once it settles.

- Inputs:
  - `target` number
  - `reset` trigger
- Outputs:
  - `value` number
  - `arrived` boolean
- Controls:
  - `target` (number; default `0`)
  - `speed` (number; default `5`; 0 to 50)
- Tips:
  - Higher Speed snaps faster; low Speed gives long, lazy follows.
  - Wire a Slider, XY Pad, or audio value into Target for organic following. Use Spring instead if you want overshoot/bounce.

### `vector-math` (Vector Math)

Performs 3D vector operations on two input vectors, including addition, subtraction, cross product, normalization, scaling, interpolation, and dot product. Also outputs the magnitude of the result. Select the operation from the dropdown.

- Inputs:
  - `ax` number
  - `ay` number
  - `az` number
  - `bx` number
  - `by` number
  - `bz` number
  - `scalar` number
- Outputs:
  - `x` number
  - `y` number
  - `z` number
  - `magnitude` number
- Controls:
  - `operation` (select; default `Add`; one of `Add`, `Subtract`, `Cross`, `Normalize`, `Scale`, `Lerp`, `Dot`)
  - `scalar` (number; default `1`)
- Tips:
  - Use Normalize to get a unit-length direction vector from any input.
  - Use Dot to measure the alignment between two direction vectors (the scalar result appears on X, Y and Z).
  - Scale and Lerp use Scalar (wire it to animate the amount).

### `wrap` (Wrap)

Wraps a value so it always stays within the specified min/max range, looping around when it exceeds a boundary. Unlike clamp, which stops at the edges, wrap cycles the value back to the other end of the range. Ideal for circular quantities like angles or repeating patterns.

- Inputs:
  - `value` number
- Outputs:
  - `result` number
- Controls:
  - `min` (number; default `0`)
  - `max` (number; default `1`)
- Tips:
  - Use for angle values that need to stay in the 0-360 or -180 to 180 range.
  - Combine with an incrementing counter to create a looping index.

## Logic nodes (`logic`)

### `and` (And)

Outputs true only when both inputs are true. This is the standard boolean AND operation used to require multiple conditions to be satisfied simultaneously.

- Inputs:
  - `a` boolean
  - `b` boolean
- Outputs:
  - `result` boolean
- Controls:
  - `a` (toggle; default `false`)
  - `b` (toggle; default `false`)
- Tips:
  - Chain multiple And nodes together to require more than two conditions.
  - Combine with Not to build NAND logic.

### `catch-errors` (Catch Errors)

Watches the flow for errors and tells you about them: Caught fires when a node's error appears or changes (once, not every frame), with the Message and the Node it came from; Cleared fires when it goes away; Errors now counts how many watched nodes are failing. Leave Watch empty for every node, or list node names, types or IDs.

- Inputs: none
- Outputs:
  - `message` string: The latest error
  - `node` string: The name of the node it came from
  - `nodeId` string
  - `trigger` trigger: Fires when an error appears or changes
  - `cleared` trigger: Fires when a watched node's error goes away
  - `active` number: How many watched nodes have an error right now
- Controls:
  - `nodes` (text; default `""`): Node names, types or IDs, separated by commas (empty: every node)
- Tips:
  - Message into a Text node or a notification shows problems on an installation's screen.
  - Caught into an HTTP Request or MQTT reports a failing show to you remotely.
  - Watch "Webcam" to switch to a fallback scene when the camera drops out.

### `chance` (Chance)

Each time Trigger fires, Chance rolls: with Probability 0.25, about one trigger in four comes out of Yes and the rest out of No. Use it to thin out a rhythm, add surprise to an installation, or split a stream of events two ways.

- Inputs:
  - `trigger` trigger
  - `probability` number: Overrides the control: 0 never, 1 always
- Outputs:
  - `yes` trigger
  - `no` trigger
  - `last` boolean: Whether the last roll came up Yes
- Controls:
  - `probability` (slider; default `0.5`; 0 to 1)
- Tips:
  - Metronome beat into Chance at 0.3, Yes into a drum: a sparse, ever-changing hi-hat.
  - Wire an LFO into Probability so the odds rise and fall over time.

### `changed` (Changed)

Passes the input value through only when it differs from the previous value. Also outputs a boolean indicating whether the value changed. Useful for triggering downstream logic only when data actually updates.

- Inputs:
  - `value` any
- Outputs:
  - `result` any
  - `changed` boolean
- Controls:
  - `threshold` (number; default `0`; 0 to …): Numbers only: count a change only once the value has moved this far from the last one passed on (ignores jitter). 0 = any change.
- Tips:
  - Use the Changed boolean output to trigger other nodes selectively.
  - Place before expensive operations to avoid redundant processing.
  - Set By at least to ignore sensor jitter: a noisy 0–1 reading with 0.05 only passes real moves.

### `coalesce` (Coalesce)

Returns the first input that is not null or undefined, checking inputs A through D in order. This works like the nullish coalescing operator and is useful for building fallback chains where you want the first valid value.

- Inputs:
  - `a` any
  - `b` any
  - `c` any
  - `d` any
- Outputs:
  - `result` any
- Tips:
  - Put your preferred source in input A and fallbacks in B, C, D.
  - Use with default-value when you also need to handle empty strings.

### `compare` (Compare)

Compares two numeric values using a selectable operator and outputs a boolean result. Supports equality, inequality, greater-than, and less-than checks. Use this for threshold detection and conditional branching.

- Inputs:
  - `a` number
  - `b` number
- Outputs:
  - `result` boolean
- Controls:
  - `operator` (select; default `==`; one of `==`, `!=`, `>`, `>=`, `<`, `<=`)
  - `a` (number; default `0`)
  - `b` (number; default `0`)
- Tips:
  - Feed the boolean result into a gate or switch to route values based on the comparison.
  - Use the >= or <= operators for inclusive threshold checks.

### `default-value` (Default)

Passes the input value through unchanged unless it is null, undefined, or optionally empty. When the value is missing, it outputs the configured default instead. Helpful for ensuring downstream nodes always receive usable data.

- Inputs:
  - `value` any
- Outputs:
  - `result` any
- Controls:
  - `default` (text; default `""`)
  - `treatEmptyAsNull` (toggle; default `true`)
- Tips:
  - Enable Empty=Null to treat empty strings the same as null.
  - Use this after external data sources that may return incomplete values.

### `dispatch` (Dispatch)

Routes an input value to one or more outputs based on a list of conditions you define. Each condition maps to its own output port. Similar to a switch statement or Node-RED switch node. By default, stops at the first matching condition.

- Inputs:
  - `value` any
- Outputs:
  - `out-0` any
- Controls:
  - `conditions` (data; default *(long text)*)
  - `property` (text; default `""`)
  - `checkAll` (toggle; default `false`)
- Tips:
  - Enable "Check All Rules" to send the value to every matching output, not just the first.
  - Use the Property Path to check a nested value (e.g. "payload.value") while still passing the full input through.
  - Add an "otherwise" condition at the end to catch unmatched values.

### `edge` (Edge)

Turns a changing value into triggers: Rising fires as it goes above Threshold, Falling as it comes back below, and Edge on whichever crossings Direction picks. High says which side it is on now. Hysteresis makes it a Schmitt trigger: once high, it must fall below Threshold − Hysteresis to be low again, so a noisy sensor sitting on the line fires once, not every frame.

- Inputs:
  - `value` number: A number (or a true/false, as 1/0)
  - `threshold` number: Overrides the Threshold control
- Outputs:
  - `edge` trigger: Fires on the crossings chosen in Direction
  - `rising` trigger: Fires when it goes above the threshold
  - `falling` trigger: Fires when it goes back below
  - `high` boolean: Above the threshold now
- Controls:
  - `direction` (select; default `rising`; one of `rising` (Rising (going up)), `falling` (Falling (going down)), `both` (Both)): Which crossings Edge fires on
  - `threshold` (number; default `0.5`): The level to cross
  - `hysteresis` (number; default `0`; 0 to …): How far back below it must fall before it can fire again (ignores jitter)
- Tips:
  - Audio Analyzer level → Edge → a flash or a sample: an onset trigger, with Hysteresis against flicker.
  - Ramp → Edge fires once a cycle at the point you set with Threshold.
  - A distance or pressure sensor → Edge with Hysteresis gives clean "came close" / "went away" triggers.

### `equals` (Equals)

Checks whether two values of any type are equal and outputs a boolean. Supports both strict (===) and loose (==) comparison modes. Unlike Compare, this works with strings, booleans, and other non-numeric types.

- Inputs:
  - `a` any
  - `b` any
- Outputs:
  - `result` boolean
- Controls:
  - `strict` (toggle; default `true`)
  - `a` (text; default `""`)
  - `b` (text; default `""`)
- Tips:
  - Use strict mode to avoid unexpected type coercion.
  - Pair with switch to branch on exact value matches.

### `gate` (Gate)

Passes a value straight through while the gate is open. While closed it either holds the last value that passed (When Closed = hold, a freeze) or outputs nothing (block). The gate state is controlled by the boolean Gate input or the Open toggle. This is the simplest way to conditionally allow or stop data flow.

- Inputs:
  - `value` any
  - `gate` boolean
- Outputs:
  - `result` any
- Controls:
  - `open` (toggle; default `true`)
  - `value` (text; default `""`)
  - `whenClosed` (select; default `hold`; one of `hold`, `block`)
- Tips:
  - Connect a compare or equals node to the Gate input for dynamic control.
  - Use the toggle control to manually override the gate during testing.
  - Set When Closed to block when gating triggers, so nothing is emitted while closed.

### `in-range` (In Range)

Tests whether a number falls within a specified minimum and maximum range. Returns true if the value is inside the range and false otherwise. The inclusive toggle controls whether the boundary values themselves count as in-range.

- Inputs:
  - `value` number
- Outputs:
  - `result` boolean
- Controls:
  - `value` (number; default `0`)
  - `min` (number; default `0`)
  - `max` (number; default `1`)
  - `inclusive` (toggle; default `true`)
- Tips:
  - Use with gate to only pass values that fall within acceptable bounds.
  - Combine two In Range nodes with Or to check for values in multiple zones.

### `is-empty` (Is Empty)

Checks if a value is null, undefined, an empty string, or an empty array. Outputs a boolean result and also reports the detected type of the value. Broader than is-null because it also catches empty collections and strings.

- Inputs:
  - `value` any
- Outputs:
  - `result` boolean
  - `type` string
- Tips:
  - Use the Type output to inspect what kind of value arrived.
  - Pair with default-value to replace empty inputs with a fallback.

### `is-null` (Is Null)

Tests whether a value is strictly null or undefined. Outputs true if the value is missing and false for all other values, including empty strings, zero, and false. Use this when you need to distinguish between missing data and legitimate falsy values.

- Inputs:
  - `value` any
- Outputs:
  - `result` boolean
- Tips:
  - Prefer is-empty if you also want to catch empty strings and arrays.
  - Feed the result into gate or pass-if to filter out null values.

### `latch` (Latch)

A flip-flop that holds a boolean state. The Set trigger turns the output to true, and the Reset trigger turns it back to false. The state persists between evaluations, making it useful for toggle behavior and stateful control.

- Inputs:
  - `set` trigger
  - `reset` trigger
- Outputs:
  - `result` boolean
- Controls:
  - `initialState` (toggle; default `false`)
- Tips:
  - Use the Initial toggle to choose whether the latch starts in the on or off state.
  - Connect the output to a gate to create a controllable on/off valve for data flow.

### `match-value` (Match Value)

Tests whether an input value matches a specific target value you type in. Supports automatic type detection or explicit type coercion. Passes the original value through so you can chain it with gates or other logic.

- Inputs:
  - `value` any
- Outputs:
  - `result` boolean
  - `value` any
- Controls:
  - `target` (text; default `""`)
  - `type` (select; default `auto`; one of `auto`, `number`, `string`, `boolean`)
- Tips:
  - Use "auto" mode to let the node guess the type — it tries number first, then boolean, then string.
  - The value output passes the input through unchanged, making it easy to chain with a gate.

### `not` (Not)

Inverts a boolean value, turning true into false and false into true. This is the standard logical NOT operation. Use it to negate conditions or reverse the behavior of boolean signals.

- Inputs:
  - `value` boolean
- Outputs:
  - `result` boolean
- Tips:
  - Place after compare or equals to invert a condition without changing the operator.
  - Combine with And to build NAND logic gates.

### `or` (Or)

Outputs true when at least one of the two inputs is true. This is the standard boolean OR operation. Use it to allow multiple conditions to independently trigger the same behavior.

- Inputs:
  - `a` boolean
  - `b` boolean
- Outputs:
  - `result` boolean
- Controls:
  - `a` (toggle; default `false`)
  - `b` (toggle; default `false`)
- Tips:
  - Chain multiple Or nodes to combine more than two conditions.
  - Combine with Not to create NOR logic.

### `pass-if` (Pass If)

Forwards the input value only when a condition is met, blocking it otherwise. Supports multiple modes including when-true, when-false, when-not-null, and when-not-empty. More flexible than a basic gate because it can filter on data presence, not just booleans.

- Inputs:
  - `value` any
  - `condition` boolean
- Outputs:
  - `result` any
- Controls:
  - `mode` (select; default `when-true`; one of `when-true`, `when-false`, `when-not-null`, `when-not-empty`)
- Tips:
  - Use when-not-null mode to filter out missing values without a separate is-null check.
  - Switch to when-false mode to pass values only when a condition fails.

### `sample-hold` (Sample & Hold)

Captures the current input value when triggered and holds that value until the next trigger arrives. Between triggers, the output stays constant regardless of input changes. Useful for snapshotting a value at a specific moment.

- Inputs:
  - `value` any
  - `trigger` trigger
- Outputs:
  - `result` any
- Tips:
  - Connect a periodic trigger to sample at regular intervals.
  - Use with changed to capture values only when something else in the flow updates.

### `select` (Select)

Picks one of up to four inputs based on a numeric index. Index 0 selects input A, index 1 selects B, and so on. This is useful for cycling through values or building lookup-style selection from a numeric source.

- Inputs:
  - `index` number
  - `a` any
  - `b` any
  - `c` any
  - `d` any
- Outputs:
  - `result` any
- Controls:
  - `index` (number; default `0`; 0 to 3)
- Tips:
  - Use modulo before the index input to cycle through inputs in a loop.
  - Combine with quantize to snap a continuous signal to discrete selection steps.

### `switch` (Switch)

Outputs one of two values depending on a boolean condition. When the condition is true, the True input is forwarded. When false, the False input is forwarded. This is the basic if/else building block for data flow.

- Inputs:
  - `condition` boolean
  - `true` any
  - `false` any
- Outputs:
  - `result` any
- Tips:
  - Feed the output of compare or equals into the condition input for threshold-based switching.
  - Use select instead when you need to choose from more than two options.

### `type-of` (Type Of)

Reports the JavaScript type of the input value as a string, such as "number", "string", "boolean", or "object". Useful for debugging flows or for branching logic based on the kind of data arriving at a node.

- Inputs:
  - `value` any
- Outputs:
  - `type` string
- Tips:
  - Feed the output into an equals node to branch based on specific types.
  - Use during development to verify that connections are carrying the expected data types.

## Audio nodes (`audio`)

### `audio-analyzer` (Audio Analyzer)

Splits an incoming audio signal into level, bass, mid, and high frequency bands as numeric outputs. Use it to drive visuals, animations, or any parameter that should react to sound.

Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `audio` audio
- Outputs:
  - `level` number
  - `bass` number
  - `mid` number
  - `high` number
  - `spectrum` data
- Controls:
  - `bands` (select; default `wide`; one of `music` (Musical: bass to 250 Hz), `wide` (Wide: bass to 2.4 kHz)): Where Bass, Mid and High split. Musical: Bass under 250 Hz (kick, bass line), Mid to 4 kHz (voices, chords), High to 16 kHz (hats, air). Wide: Bass is the bottom tenth of the spectrum (to about 2.4 kHz, so voices and most instruments land in it), Mid to half, High the rest. New Audio Analyzers start on Musical; Wide is how the bands split before 1.15, which flows and presets saved before then keep.
  - `smoothing` (number; default `0.8`; 0 to 0.99)
  - `attack` (number; default `0`; 0 to 5): How fast Level rises (an envelope follower; 0 = instantly)
  - `release` (number; default `0`; 0 to 10): How slowly Level falls back (0 = instantly)
- Tips:
  - Increase smoothing (up to 0.99) for slower, more stable readings; decrease it for snappier response. At 1 the readings would never change, so 0.99 is the limit.
  - Map the bass output to scale or brightness for kick-driven visual effects (with Bands on Musical, Bass is the kick and the bass line).
  - Place this after a gain node to control the analysis input level independently of the output volume.
  - Attack and Release turn Level into an envelope follower: a short attack with a long release gives a level that jumps on hits and decays smoothly.

### `audio-bitcrusher` (Bitcrusher)

Quantizes the signal to a reduced bit depth for a crunchy, lo-fi digital sound. Fewer Bits = harsher crush; Mix blends against the clean input.

- Inputs:
  - `audio` audio
  - `bits` number
  - `wet` number: Overrides the Mix control, 0–1
- Outputs:
  - `audio` audio
- Controls:
  - `bits` (slider; default `4`; 1 to 16)
  - `wet` (slider; default `1`; 0 to 1)
- Tips:
  - Bits around 4–6 give a classic 8-bit / chiptune character.
  - Pair with a low-pass Filter to tame the harsh high frequencies it adds.

### `audio-code` (Audio Code)

Your own DSP in JavaScript. Define process(input, output, params): it runs on every block of 128 samples in the audio thread, with the incoming sound in input, the result written to output, and P1–P4 (wired numbers or the controls) in params. Keep values between blocks in params.state, for filters, phases and delays. A mistake shows in Error and silences the node until you fix it; output is limited to ±1 so a bug can't blast your speakers. Like the Function node, it runs code: a flow imported from a file asks before its code runs.

Also listed under `code` in the palette.

- Inputs:
  - `audio` audio
  - `p1` number
  - `p2` number
  - `p3` number
  - `p4` number
- Outputs:
  - `audio` audio
  - `error` string
- Controls:
  - `code` (code; default (12-line text; see the app))
  - `p1` (number; default `0`)
  - `p2` (number; default `0`)
  - `p3` (number; default `0`)
  - `p4` (number; default `0`)
- Tips:
  - No input wired? Generate sound: a sine is output[ch][i] = Math.sin(2 * Math.PI * 220 * (params.frame + i) / params.sampleRate).
  - A one-pole lowpass: state.y = (state.y ?? 0) + params.p1 * (x - state.y).
  - Keep it fast: it runs about 375 times a second, and a slow loop glitches all audio.

### `audio-compressor` (Compressor)

Reduces the dynamic range of the signal: anything above the threshold is attenuated by the ratio. Use a high ratio (12–20) as a limiter to catch peaks, or a gentle ratio (2–4) to glue a mix together. The Reduction output reports current gain reduction in dB for metering.

- Inputs:
  - `audio` audio
  - `threshold` number
  - `ratio` number: Overrides the Ratio control, 1–20
- Outputs:
  - `audio` audio
  - `reduction` number
- Controls:
  - `threshold` (slider; default `-24`; -60 to 0)
  - `ratio` (slider; default `4`; 1 to 20)
  - `attack` (slider; default `0.003`; 0 to 1)
  - `release` (slider; default `0.25`; 0 to 1)
  - `knee` (slider; default `30`; 0 to 40)
- Tips:
  - Set Threshold so only the loudest moments cross it, then dial Ratio for the amount of squash.
  - Short Attack catches transients; longer Release sounds more natural.

### `audio-delay` (Delay)

Adds a delay or echo effect to the audio signal. The feedback control determines how many times the delayed signal repeats, and the wet control blends between dry and delayed audio.

- Inputs:
  - `audio` audio
  - `time` number
  - `feedback` number: Overrides the Feedback control, 0–0.95
  - `wet` number: Overrides the Wet control, 0–1
- Outputs:
  - `audio` audio
- Controls:
  - `time` (number; default `0.25`)
  - `feedback` (number; default `0.5`; 0 to 0.95): How much of each echo comes back (kept below 0.95 so it can't run away)
  - `wet` (number; default `0.5`; 0 to 1): Echo level against the dry sound
- Tips:
  - Set feedback below 0.5 for a clean slapback echo, or above 0.7 for long, building repeats.
  - Automate the delay time input for tape-style pitch warble effects.
  - Use a short delay (under 30ms) with no feedback to create a simple doubling or comb filter effect.

### `audio-distortion` (Distortion)

Adds harmonic distortion by waveshaping the signal. Amount controls how hard it is driven; Mix blends the distorted signal against the clean input.

- Inputs:
  - `audio` audio
  - `amount` number
  - `wet` number: Overrides the Mix control, 0–1
- Outputs:
  - `audio` audio
- Controls:
  - `amount` (slider; default `0.4`; 0 to 1)
  - `wet` (slider; default `1`; 0 to 1)
- Tips:
  - Drive Amount from an envelope or LFO for evolving grit.
  - Lower the Mix for parallel distortion that keeps the original punch.

### `audio-duck` (Duck)

Turns the music down while another sound plays, and back up when it stops: a voice over a backing track, a DJ talking over a mix, or a kick drum that makes pads pump. Wire the music into Audio and the sound that should win into Key. Depth is how far the music drops, Threshold how loud the key must be, Release how quickly the music comes back.

- Inputs:
  - `audio` audio: The music to duck
  - `key` audio: The sound that pushes the music down (sidechain)
  - `depth` number: Overrides the Depth control, 0–1
- Outputs:
  - `audio` audio
  - `amount` number: How far it is ducked now, 0–1
- Controls:
  - `depth` (slider; default `0.75`; 0 to 1): How far the music drops: 0.5 halves it, 1 silences it
  - `threshold` (slider; default `-30`; -60 to 0): How loud the key must be to start ducking; the full depth is 12 dB above
  - `release` (slider; default `0.2`; 0.01 to 2): How smoothly it follows the key: longer comes back slower
- Tips:
  - For a voice over music, Depth 0.6–0.8 and Release 0.3 keep it natural.
  - For the pumping dance sound, key it with a kick, Depth 0.9 and Release 0.15.
  - Amount tells you how far it is ducked: wire it into a visual to make it pulse with the key.
  - The key is only listened to: send it to an Audio Output too if you want to hear it.

### `audio-features` (Audio Features)

Listens to a sound and describes it, sample-accurately: Brightness (where its energy sits, in Hz), Noisiness (tone versus hiss), Rolloff, Zero crossings, a Timbre fingerprint (MFCC) for classifiers, and an Onset trigger on each new hit or note. Unlike Audio Analyzer's bands, these follow what the sound is like rather than how loud it is.

- Inputs:
  - `audio` audio
- Outputs:
  - `brightness` number: Spectral centroid: where the sound's weight sits, in Hz. Higher is brighter.
  - `noisiness` number: Spectral flatness: 0 for a pure tone, near 1 for noise.
  - `rolloff` number: Spectral rolloff: the frequency below which 85% of the sound lies.
  - `zcr` number: Zero-crossing rate per sample (0–1): high for hiss and noisy sounds.
  - `onset` trigger: Fires on each new note or hit (spectral-flux onset detection).
  - `onsetStrength` number: How much the spectrum just changed (spectral flux), roughly 0–1.
  - `mfcc` array: 13 mel-frequency cepstral coefficients: a fingerprint of the sound's colour, for classifiers.
- Tips:
  - Onset into a Counter or a visual trigger catches every drum hit or plucked note.
  - Map Brightness to colour: dark sounds warm, bright sounds cool.
  - Timbre (MFCC) into a classifier tells sounds apart (a clap from a snap).

### `audio-noise` (Noise (audio))

Plays continuous noise. White noise is bright, pink noise sounds even from low to high, and brown noise is deep and soft, like surf. Shape it with a Filter and an Envelope to make wind, waves, hi-hats or risers.

- Inputs:
  - `level` number
  - `gate` boolean: Overrides the On control
- Outputs:
  - `audio` audio
- Controls:
  - `color` (select; default `white`; one of `white` (White), `pink` (Pink), `brown` (Brown)): White is bright and hissy; pink is even across octaves; brown is deep, like surf.
  - `level` (slider; default `0.3`; 0 to 1)
  - `gate` (toggle; default `true`)
- Tips:
  - Noise through a Filter with an LFO on the cutoff sounds like wind.
  - A short Envelope on Level turns white noise into a hi-hat or snare.

### `audio-output` (Audio Output)

Routes audio to the system speakers or headphones. This is the final destination node in any audio chain. Volume is set in decibels and a mute toggle silences output without disconnecting the graph.

Also listed under `outputs` in the palette.

- Inputs:
  - `audio` audio
- Outputs: none
- Controls:
  - `volume` (number; default `0`)
  - `mute` (toggle; default `false`)
- Tips:
  - Start with the volume at -12 dB or lower to avoid unexpected loud output.
  - Use the mute toggle for quick A/B testing without tearing down connections.
  - Only one audio output node is needed per patch; connect a gain node before it for master volume control.

### `audio-player` (Audio Player / Sampler)

Plays a sound file from a URL, or a sound recorded into it from the Record from input. Loop a section between Loop start and Loop end, play it backwards, jump with Position, change Speed, and change Pitch without changing speed. Position outputs where playback is, for visuals that follow the sound.

Also listed under `inputs` in the palette.

- Inputs:
  - `url` string
  - `play` trigger
  - `stop` trigger
  - `position` number: Jump to this point, 0 = start, 1 = end (when it changes)
  - `audio` audio: Sound to record into the player
  - `record` trigger: Starts recording from Record from; fire again (or Stop) to finish
- Outputs:
  - `audio` audio
  - `playing` boolean
  - `duration` number
  - `loading` boolean
  - `error` string
  - `position` number: Where playback is, 0–1
  - `recording` boolean
- Controls:
  - `url` (text; default `""`)
  - `loop` (toggle; default `false`)
  - `autoplay` (toggle; default `false`)
  - `volume` (slider; default `0`; -40 to 6)
  - `playbackRate` (slider; default `1`; 0.5 to 2)
  - `pitch` (slider; default `0`; -12 to 12): Changes pitch without changing speed (worked out once per setting; clips up to a minute)
  - `reverse` (toggle; default `false`)
  - `loopStart` (number; default `0`; 0 to …; used when loop = true)
  - `loopEnd` (number; default `0`; 0 to …; used when loop = true): 0 = the end of the clip
- Tips:
  - Enable loop for continuous background music or ambient sound beds.
  - Wire a microphone into Record from and fire Record twice to sample a phrase, then loop and pitch it.
  - An LFO into Position scratches through the clip.
  - Use the playing and duration outputs to synchronize other nodes with the audio timeline.
  - Check the error output to detect broken URLs or unsupported formats.

### `audio-to-midi` (Audio to MIDI)

Listens to a recording and writes down what it hears as MIDI: the notes (Spotify's Basic Pitch, running on your machine; a 230 KB model fetched once), the drum hits (kick, snare, hat), or both, with the tempo. Pick a recording (or a URL) and press Convert. The notes come out as an array and as a .mid file, added to your files (File goes straight into MIDI File Player) or downloaded. Works best on one instrument at a time: run a song through Split Stems first and save a stem, or record a part with Audio Player.

Also listed under `ai` in the palette.

- Inputs:
  - `url` string: An audio file on the web; overrides the file
  - `convert` trigger
  - `save` trigger: Download the last .mid
- Outputs:
  - `notes` array: Each note: time and duration in seconds, note (60 = middle C), velocity 0–1
  - `drums` array: Each hit, as Notes, with drum: kick, snare, hat or tom
  - `file` string: The .mid in your files (into MIDI File Player's File)
  - `bpm` number: The tempo found (or the one you set)
  - `progress` number
  - `done` trigger
  - `status` string
- Controls:
  - `file` (asset-picker; default —)
  - `url` (text; default `""`)
  - `listen` (select; default `notes`; one of `notes` (Notes), `drums` (Drums), `both` (Both))
  - `detail` (select; default `normal`; one of `tight` (Tight), `normal` (Normal), `loose` (Loose)): Tight keeps only clear notes; Loose catches quiet and quick ones (and more mistakes)
  - `tempo` (number; default `0`; 0 to 300): BPM for the file's grid; 0 finds it
  - `toAssets` (toggle; default `true`)
  - `autoDownload` (toggle; default `false`)
  - `name` (text; default `""`)
- Tips:
  - Wire File into MIDI File Player and press its Play: hear the notes on a synth, or send them to a MIDI device.
  - Listen for Drums on a drum part (Split Stems' Drums, saved): on other sounds it hears hits in every attack.
  - Hummed or sung melodies work: set Detail to Tight to skip breaths and slides.
  - Set Tempo when you know it: the .mid lines up with your DAW's grid.

### `beat-detect` (Beat Detect)

Analyzes an audio signal to detect rhythmic beats and estimate the tempo in BPM. Outputs a trigger on each detected beat, the current BPM estimate, and the instantaneous energy level.

- Inputs:
  - `audio` audio
- Outputs:
  - `beat` trigger
  - `bpm` number
  - `energy` number
- Controls:
  - `sensitivity` (slider; default `1.5`; 1 to 3)
  - `minInterval` (number; default `200`; 50 to 500)
  - `decayRate` (slider; default `0.95`; 0.8 to 0.99)
- Tips:
  - Lower sensitivity to reduce false triggers on complex, busy audio material.
  - Increase min interval to reject double-triggers on fast transients.
  - Connect the beat trigger to an envelope or visual parameter for beat-synced animations.

### `bellows-beatbox` (Bellows Beatbox)

Beatboxing from the same articulatory voice that sings: an ejective kick (the larynx rising like a piston behind closed lips), pulmonic hats and snares, an inward snare drawn in through the mouth, tongue clicks, lip pops and a hummed bass line. Pick one of eight grooves or type your own step pattern, and pulse Play. The mouth outputs show the lips and jaw making every sound.

- Inputs:
  - `trigger` trigger
  - `stop` trigger
  - `pattern` string
  - `bpm` number
- Outputs:
  - `audio` audio
  - `busy` boolean
  - `done` trigger
  - `jaw` number
  - `mouthOpen` number
  - `lipRound` number
  - `lipWidth` number
  - `nasal` number
  - `voicing` number
  - `tongueX` number
  - `tongueY` number
  - `phoneme` string
  - `sounding` boolean
- Controls:
  - `preset` (select; default `boots-and-cats`; one of `boots-and-cats` (Boots and cats), `four-on-the-floor` (Four on the floor), `breakbeat` (Breakbeat), `rimshot-shuffle` (Rimshot shuffle), `inward-snare` (Inward snare), `clicks-and-pops` (Clicks and pops), `hum-bass` (Hum bass), `psh-groove` (Psh groove), `` (Custom (type it below)))
  - `pattern` (text; default `B . t . | Pf . t .`; used when preset = ""): One step per sixteenth. B kick, t hat, tss open hat, Pf snare, K rimshot, ^K inward snare, ! click, P! lip pop, kch crash, ch closed hat, Psh snare, m hum (m:43 hums MIDI 43), . rest, | bar, > accent.
  - `bpm` (number; default `0`; 0 to 220)
  - `swing` (number; default `-1`; -1 to 0.75): -1 uses the pattern’s own swing.
  - `repeat` (number; default `1`; 1 to 16)
  - `loop` (toggle; default `false`): Start again each time the pattern finishes.
  - `vel` (number; default `0.8`; 0 to 1)
  - `voice` (select; default `beatboxer`; one of `narrator-male` (Narrator (male)), `narrator-female` (Narrator (female)), `child` (Child), `bass` (Bass), `baritone` (Baritone), `tenor` (Tenor), `contralto` (Contralto), `mezzo` (Mezzo-soprano), `soprano` (Soprano), `pop-female` (Pop (female)), `pop-male` (Pop (male)), `rock` (Rock (gravel)), `elder` (Elder), `beatboxer` (Beatboxer))
  - `accent` (select; default `general-american`; one of `general-american` (North America · General American), `canadian` (North America · Canadian), `californian` (North America · Californian), `new-york` (North America · New York), `boston` (North America · Boston), `inland-north` (North America · Inland North (Chicago, Detroit)), `southern-us` (North America · Southern US), `received-pronunciation` (England · Received Pronunciation (traditional)), `southern-british` (England · Southern British), `london` (England · London), `west-country` (England · West Country), `brummie` (England · Brummie (Birmingham)), `scouse` (England · Scouse (Liverpool)), `northern-english` (England · Northern English), `geordie` (England · Geordie (Tyneside)), `scottish` (Scotland, Wales and Ireland · Scottish), and 15 more (see the control in the app))
  - `shape` (select; default `neutral`; one of `neutral` (Neutral), `smile` (Smile), `pout` (Pout), `operatic` (Operatic), `belt` (Belt), `nasal` (Nasal), `muffled` (Muffled), `tense` (Tense), `giant` (Giant), `tiny` (Tiny))
  - `mouth` (toggle; default `true`): Read the jaw / lips / tongue as it plays (up to 8 voices at once).
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Turn on Loop for a continuous groove, or drive Play from a Metronome’s bar output to start it on the beat.
  - In a custom pattern, m:43 hums MIDI note 43, so a bass line rides along with the drums.
  - Any voice can beatbox; the beatboxer voice has a close microphone that hears the air of each kick.

### `bellows-delay` (Bellows Delay)

Echoes. Stereo Delay has separate left and right times with cross feedback for ping-pong. Tape Delay models a tape echo: wow and flutter wobble the pitch, saturation and tone darken each repeat, and feedback past 1.0 self-oscillates into a runaway. Multitap plays four taps with their own times and levels, smeared by Diffusion.

- Inputs:
  - `audio` audio
  - `fx_delay_mix` number
- Outputs:
  - `audio` audio
- Controls:
  - `effect` (select; default `delay`; one of `delay` (Stereo Delay), `tapeDelay` (Tape Delay), `multitap` (Multitap Delay))
  - `fx_delay_timeL` (number; default `0.35`; 0.001 to 4; used when effect = delay)
  - `fx_delay_timeR` (number; default `0.5`; 0.001 to 4; used when effect = delay)
  - `fx_delay_feedback` (number; default `0.4`; 0 to 0.99; used when effect = delay)
  - `fx_delay_crossFeedback` (number; default `0`; 0 to 1; used when effect = delay)
  - `fx_delay_damping` (number; default `8000`; 200 to 20000; used when effect = delay)
  - `fx_delay_mix` (number; default `0.35`; 0 to 1; used when effect = delay)
  - `fx_tapeDelay_time` (number; default `0.35`; 0.005 to 2; used when effect = tapeDelay)
  - `fx_tapeDelay_feedback` (number; default `0.45`; 0 to 1.1; used when effect = tapeDelay)
  - `fx_tapeDelay_wow` (number; default `0.3`; 0 to 1; used when effect = tapeDelay)
  - `fx_tapeDelay_flutter` (number; default `0.15`; 0 to 1; used when effect = tapeDelay)
  - `fx_tapeDelay_saturation` (number; default `0.4`; 0 to 1; used when effect = tapeDelay)
  - `fx_tapeDelay_tone` (number; default `4500`; 500 to 15000; used when effect = tapeDelay)
  - `fx_tapeDelay_hiss` (number; default `0`; 0 to 1; used when effect = tapeDelay)
  - `fx_tapeDelay_mix` (number; default `0.35`; 0 to 1; used when effect = tapeDelay)
  - `fx_multitap_time1` (number; default `0.125`; 0.001 to 2; used when effect = multitap)
  - `fx_multitap_time2` (number; default `0.25`; 0.001 to 2; used when effect = multitap)
  - `fx_multitap_time3` (number; default `0.375`; 0.001 to 2; used when effect = multitap)
  - `fx_multitap_time4` (number; default `0.5`; 0.001 to 2; used when effect = multitap)
  - `fx_multitap_level1` (number; default `1`; 0 to 1; used when effect = multitap)
  - `fx_multitap_level2` (number; default `0.8`; 0 to 1; used when effect = multitap)
  - `fx_multitap_level3` (number; default `0.6`; 0 to 1; used when effect = multitap)
  - `fx_multitap_level4` (number; default `0.45`; 0 to 1; used when effect = multitap)
  - `fx_multitap_diffusion` (number; default `0.4`; 0 to 1; used when effect = multitap)
  - `fx_multitap_mix` (number; default `0.5`; 0 to 1; used when effect = multitap)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Set left and right times to different values (e.g. 0.25 and 0.375 s) for a wide stereo bounce.
  - Tape Delay with Feedback near 1 and a little Wow makes dub-style washes.

### `bellows-dynamics` (Bellows Dynamics)

Controls loudness over time. The Compressor evens out levels (Threshold, Ratio, Attack, Release, Makeup), the Limiter stops peaks going over a Ceiling, the Gate silences anything below its Threshold, and the Transient Shaper boosts or softens the attack and the sustain of each hit independently.

- Inputs:
  - `audio` audio
- Outputs:
  - `audio` audio
- Controls:
  - `effect` (select; default `compressor`; one of `compressor` (Compressor), `limiter` (Limiter), `gate` (Noise Gate), `transient` (Transient Shaper))
  - `fx_compressor_threshold` (number; default `-18`; -60 to 0; used when effect = compressor)
  - `fx_compressor_ratio` (number; default `4`; 1 to 20; used when effect = compressor)
  - `fx_compressor_knee` (number; default `6`; 0 to 24; used when effect = compressor)
  - `fx_compressor_attack` (number; default `0.01`; 0.0001 to 0.5; used when effect = compressor)
  - `fx_compressor_release` (number; default `0.2`; 0.01 to 2; used when effect = compressor)
  - `fx_compressor_makeup` (number; default `0`; -1 to 24; used when effect = compressor)
  - `fx_compressor_lookahead` (number; default `0`; 0 to 0.01; used when effect = compressor)
  - `fx_compressor_mix` (number; default `1`; 0 to 1; used when effect = compressor)
  - `fx_limiter_ceiling` (number; default `-0.3`; -24 to 0; used when effect = limiter)
  - `fx_limiter_release` (number; default `0.05`; 0.001 to 1; used when effect = limiter)
  - `fx_limiter_truePeak` (toggle; default `false`; used when effect = limiter)
  - `fx_gate_threshold` (number; default `-40`; -80 to 0; used when effect = gate)
  - `fx_gate_attack` (number; default `0.001`; 0.0001 to 0.1; used when effect = gate)
  - `fx_gate_hold` (number; default `0.05`; 0 to 1; used when effect = gate)
  - `fx_gate_release` (number; default `0.1`; 0.001 to 2; used when effect = gate)
  - `fx_gate_range` (number; default `-60`; -80 to 0; used when effect = gate)
  - `fx_transient_attack` (number; default `0`; -1 to 1; used when effect = transient)
  - `fx_transient_sustain` (number; default `0`; -1 to 1; used when effect = transient)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - A compressor at Ratio 4 with Threshold around -18 dB glues a mix together.
  - Put the Limiter last before Audio Output to keep a live patch from clipping.

### `bellows-eq` (Bellows EQ)

A six-band parametric equalizer: a low shelf, four bell bands and a high shelf, each with its own frequency, gain and Q, and an on/off switch. A band at 0 dB passes audio untouched.

- Inputs:
  - `audio` audio
- Outputs:
  - `audio` audio
- Controls:
  - `fx_eq_b0freq` (number; default `80`; 20 to 20000)
  - `fx_eq_b0gain` (number; default `0`; -24 to 24)
  - `fx_eq_b0q` (number; default `0.707`; 0.1 to 12)
  - `fx_eq_b0enabled` (toggle; default `true`)
  - `fx_eq_b1freq` (number; default `250`; 20 to 20000)
  - `fx_eq_b1gain` (number; default `0`; -24 to 24)
  - `fx_eq_b1q` (number; default `1`; 0.1 to 12)
  - `fx_eq_b1enabled` (toggle; default `true`)
  - `fx_eq_b2freq` (number; default `800`; 20 to 20000)
  - `fx_eq_b2gain` (number; default `0`; -24 to 24)
  - `fx_eq_b2q` (number; default `1`; 0.1 to 12)
  - `fx_eq_b2enabled` (toggle; default `true`)
  - `fx_eq_b3freq` (number; default `2500`; 20 to 20000)
  - `fx_eq_b3gain` (number; default `0`; -24 to 24)
  - `fx_eq_b3q` (number; default `1`; 0.1 to 12)
  - `fx_eq_b3enabled` (toggle; default `true`)
  - `fx_eq_b4freq` (number; default `6000`; 20 to 20000)
  - `fx_eq_b4gain` (number; default `0`; -24 to 24)
  - `fx_eq_b4q` (number; default `1`; 0.1 to 12)
  - `fx_eq_b4enabled` (toggle; default `true`)
  - `fx_eq_b5freq` (number; default `12000`; 20 to 20000)
  - `fx_eq_b5gain` (number; default `0`; -24 to 24)
  - `fx_eq_b5q` (number; default `0.707`; 0.1 to 12)
  - `fx_eq_b5enabled` (toggle; default `true`)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Cut before you boost: a narrow bell cut removes a harsh resonance more cleanly than boosting everything else.

### `bellows-filter` (Bellows Filter)

Shapes the tone of any audio: cut the highs with a low-pass, thin out the lows with a high-pass, isolate a band, notch a frequency out, or boost and cut with a bell or shelf. The Ladder mode is a four-stage transistor-ladder low-pass with its own warm saturation (Drive), the classic resonant synth sweep. Cutoff glides smoothly, so wiring an LFO, envelope or slider into the Cutoff input sweeps without zipper noise.

- Inputs:
  - `audio` audio
  - `fx_filter_cutoff` number
  - `fx_filter_resonance` number
- Outputs:
  - `audio` audio
- Controls:
  - `fx_filter_type` (select; default `0`; one of `0` (Low-Pass), `1` (High-Pass), `2` (Band-Pass), `3` (Notch), `4` (Peak), `5` (All-Pass), `6` (Bell), `7` (Low Shelf), `8` (High Shelf), `9` (Ladder Low-Pass (Moog-style)))
  - `fx_filter_cutoff` (number; default `1000`; 20 to 20000)
  - `fx_filter_resonance` (number; default `0.1`; 0 to 1)
  - `fx_filter_gain` (number; default `0`; -24 to 24)
  - `fx_filter_slope` (select; default `0`; one of `0` (12 dB / octave), `1` (24 dB / octave))
  - `fx_filter_drive` (number; default `1`; 1 to 10)
  - `fx_filter_mix` (number; default `1`; 0 to 1)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Wire an LFO or Envelope into Cutoff for a filter sweep; Resonance adds the whistle at the cutoff.
  - Slope 24 dB cuts twice as steeply as 12 dB; the Ladder is always 24 dB.
  - Wire Audio out on to an Audio Output (through more effects if you like) to hear it.

### `bellows-granular` (Bellows Granular)

Granular synthesis plays a sound as thousands of tiny overlapping grains read from anywhere in an audio file. Hold a note (Gate) and the file becomes an instrument: Position chooses where in the file the grains come from (sweep it to scrub or stretch time, hold it still to freeze a moment), Grain Size and Density set the texture from smooth pads to stuttering clouds, Spray scatters the read position, and Pitch or the played note re-pitches it without changing speed.

- Inputs:
  - `note` number
  - `notes` array
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
  - `url` string
  - `position` number
  - `grainSize` number
  - `density` number
  - `pitch` number
  - `spray` number
- Outputs:
  - `audio` audio
  - `seconds` number
  - `loading` boolean
  - `error` string
- Controls:
  - `file` (asset-picker; default —)
  - `url` (text; default `""`)
  - `grainSize` (number; default `80`; 10 to 500)
  - `density` (number; default `20`; 0.5 to 400)
  - `position` (number; default `0.25`; 0 to 1)
  - `spray` (number; default `0.05`; 0 to 1)
  - `pitch` (number; default `1`; 0.25 to 4)
  - `pitchJitter` (number; default `0`; 0 to 12)
  - `spread` (number; default `0.5`; 0 to 1)
  - `reverse` (number; default `0`; 0 to 1)
  - `baseNote` (number; default `69`; 24 to 96)
  - `level` (number; default `0.9`; 0 to 1)
  - `length` (number; default `1`; 0.05 to 30)
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Wire a slow LFO into Position to drift through the file; a Slider gives you a hand-held scrub.
  - Large grains with high density sound smooth; tiny grains with low density sound like rain.
  - Root Note is the key that plays the file at its own pitch (69 = A4); other keys transpose it.
  - Files longer than a minute are trimmed to their first 60 seconds.

### `bellows-instrument` (Bellows Instrument)

A bellowsjs synthesizer voice with a layered surface. Pick one of fifty ready-to-play presets (guitars, strings, winds, brass, keys, mallets, voices, synths) for instant sound — or switch Preset to “Manual” and build a sound on any of seventeen engines (virtual analog, FM, additive, wavetable, plucked and bowed strings, wind tube, modal mallets, west-coast, formant, drums…). Manual mode opens on each engine’s core controls; “Show All Parameters” reveals the rest. Add an insert effect, and a Bellows Reverb after it for space. Play it from LATCH note / gate / trigger inputs: the trigger fires a one-shot eighth note; the gate sustains a note while it stays high. Wire its Audio output to an Audio Output to hear it, through any effects on the way (Bellows Filter, Reverb, Delay…, or any LATCH audio node).

- Inputs:
  - `note` number
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
- Outputs:
  - `audio` audio
- Controls:
  - `preset` (select; default `""`; one of `` (Manual — build your own sound), `nylon-guitar` (Guitars · Nylon Guitar), `steel-guitar` (Guitars · Steel Guitar), `twelve-string` (Guitars · Twelve String), `muted-electric` (Guitars · Muted Electric), `clean-electric` (Guitars · Clean Electric), `bass-guitar` (Guitars · Bass Guitar), `banjo` (Guitars · Banjo), `sitar-drone` (Guitars · Sitar Drone), `koto` (Guitars · Koto), `harp` (Guitars · Harp), `clavinet` (Guitars · Clavinet), `violin` (Strings · Violin), `viola` (Strings · Viola), `cello` (Strings · Cello), `double-bass` (Strings · Double Bass), and 35 more (see the control in the app)): A ready-made instrument, or Manual to build your own from an engine.
  - `m_tone` (slider; default `0`; -1 to 1; used when preset is not ""): Shades the preset: 0 is the instrument as voiced.
  - `m_attack` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_release` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_length` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_vibrato` (slider; default `0`; 0 to 1; used when preset is not ""): Bowed strings and voices.
  - `engine` (select; default `va`; one of `va` (Virtual Analog), `fm` (FM), `additive` (Additive), `wavetable` (Wavetable), `pluck` (Pluck), `string` (Waveguide String), `tube` (Waveguide Tube), `modal` (Modal), `westcoast` (West Coast), `formant` (Formant), `harmonic` (Harmonic + Noise), `noise` (Noise Synth), `kick` (Kick), `snare` (Snare), `hat` (Hat), `clap` (Clap), and 1 more (see the control in the app); used when preset = "")
  - `p_va_shape` (select; default `0`; one of `0` (Saw), `1` (Square), `2` (Triangle), `3` (Sine); used when engine = va and preset = "")
  - `p_va_detune` (number; default `7`; 0 to 100; used when engine = va and preset = "")
  - `p_va_sub` (number; default `0`; 0 to 1; used when engine = va and preset = "")
  - `p_va_cutoff` (number; default `9000`; 20 to 20000; used when engine = va and preset = "")
  - `p_va_resonance` (number; default `0.2`; 0 to 1; used when engine = va and preset = "")
  - `p_va_filterType` (select; default `0`; one of `0` (Ladder), `1` (State-Variable); used when engine = va and preset = "" and advanced = true)
  - `p_va_envAmount` (number; default `0`; -6 to 6; used when engine = va and preset = "")
  - `p_va_attack` (number; default `0.005`; 0 to 10; used when engine = va and preset = "")
  - `p_va_decay` (number; default `0.1`; 0 to 10; used when engine = va and preset = "")
  - `p_va_sustain` (number; default `0.8`; 0 to 1; used when engine = va and preset = "")
  - `p_va_release` (number; default `0.2`; 0 to 10; used when engine = va and preset = "")
  - `p_va_fAttack` (number; default `0.003`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_fDecay` (number; default `0.15`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_fSustain` (number; default `0.5`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_fRelease` (number; default `0.2`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_drift` (number; default `0`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_velLevel` (number; default `0.5`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_velFilter` (number; default `0`; 0 to 4; used when engine = va and preset = "" and advanced = true)
  - `p_fm_ops` (number; default `4`; 2 to 6; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_algorithm` (number; default `1`; 1 to 8; used when engine = fm and preset = "")
  - `p_fm_feedback` (number; default `0`; 0 to 1; used when engine = fm and preset = "")
  - `p_fm_brightness` (number; default `0.5`; 0 to 2; used when engine = fm and preset = "")
  - `p_fm_attack` (number; default `0.003`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_decay` (number; default `0.3`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_sustain` (number; default `0.7`; 0 to 1; used when engine = fm and preset = "")
  - `p_fm_release` (number; default `0.3`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_mAttack` (number; default `0.002`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mDecay` (number; default `0.4`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mSustain` (number; default `0.5`; 0 to 1; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mRelease` (number; default `0.2`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_additive_morph` (number; default `0`; 0 to 1; used when engine = additive and preset = "")
  - `p_additive_inharm` (number; default `0`; 0 to 0.02; used when engine = additive and preset = "")
  - `p_additive_decay` (number; default `2`; 0.01 to 20; used when engine = additive and preset = "")
  - `p_additive_rolloff` (number; default `0.8`; 0.3 to 1; used when engine = additive and preset = "")
  - `p_additive_attack` (number; default `0.002`; 0 to 10; used when engine = additive and preset = "")
  - `p_additive_release` (number; default `0.3`; 0 to 10; used when engine = additive and preset = "")
  - `p_additive_gain` (number; default `1`; 0 to 2; used when engine = additive and preset = "" and advanced = true)
  - `p_wavetable_position` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_scanRate` (number; default `0.5`; 0 to 20; used when engine = wavetable and preset = "")
  - `p_wavetable_scanDepth` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_envToPosition` (number; default `0`; -1 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_wavetable_attack` (number; default `0.005`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_decay` (number; default `0.1`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_sustain` (number; default `0.8`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_release` (number; default `0.2`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_filter` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_wavetable_cutoff` (number; default `8000`; 20 to 20000; used when engine = wavetable and preset = "")
  - `p_wavetable_resonance` (number; default `0.1`; 0 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_pluck_damp` (number; default `0.35`; 0 to 1; used when engine = pluck and preset = "")
  - `p_pluck_pickPos` (number; default `0.28`; 0 to 0.95; used when engine = pluck and preset = "")
  - `p_pluck_exciteType` (select; default `0`; one of `0` (Noise Burst), `1` (Filtered Pulse); used when engine = pluck and preset = "")
  - `p_pluck_decay` (number; default `2.5`; 0.05 to 20; used when engine = pluck and preset = "")
  - `p_pluck_level` (number; default `0.9`; 0 to 1; used when engine = pluck and preset = "")
  - `p_string_damp` (number; default `0.35`; 0 to 1; used when engine = string and preset = "")
  - `p_string_sustain` (number; default `0.6`; 0 to 1; used when engine = string and preset = "")
  - `p_string_dispersion` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bow` (number; default `0`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bowPressure` (number; default `0.5`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bowSpeed` (number; default `0.5`; 0 to 1; used when engine = string and preset = "")
  - `p_string_level` (number; default `0.9`; 0 to 1; used when engine = string and preset = "")
  - `p_string_body` (number; default `0`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bodySize` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bowNoise` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_attackBite` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_vibRate` (number; default `6.1`; 3 to 9; used when engine = string and preset = "" and advanced = true)
  - `p_string_vibDepth` (number; default `0`; 0 to 50; used when engine = string and preset = "")
  - `p_string_vibOnset` (number; default `0.3`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bowPos` (number; default `0.11`; 0.06 to 0.2; used when engine = string and preset = "" and advanced = true)
  - `p_string_dynamics` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_polDetune` (number; default `0`; 0 to 5; used when engine = string and preset = "" and advanced = true)
  - `p_string_glide` (number; default `0.03`; 0 to 0.5; used when engine = string and preset = "" and advanced = true)
  - `p_string_legatoScratch` (number; default `0.15`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_tube_breath` (number; default `0.85`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_noise` (number; default `0.1`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_level` (number; default `0.7`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_glide` (number; default `0.03`; 0 to 0.5; used when engine = tube and preset = "")
  - `p_tube_legatoScratch` (number; default `0.15`; 0 to 1; used when engine = tube and preset = "")
  - `p_modal_material` (select; default `0`; one of `0` (Bar), `1` (Membrane), `2` (Bell), `3` (Glass), `4` (Wood); used when engine = modal and preset = "")
  - `p_modal_decay` (number; default `2`; 0.05 to 30; used when engine = modal and preset = "")
  - `p_modal_brightness` (number; default `0.5`; 0 to 1; used when engine = modal and preset = "")
  - `p_modal_strikeHardness` (number; default `0.6`; 0 to 1; used when engine = modal and preset = "")
  - `p_modal_level` (number; default `0.6`; 0 to 1; used when engine = modal and preset = "")
  - `p_westcoast_foldAmount` (number; default `0.35`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_foldStages` (number; default `2`; 1 to 6; used when engine = westcoast and preset = "")
  - `p_westcoast_foldEnv` (number; default `0.5`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_lpgColor` (number; default `0.7`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_lpgDecay` (number; default `0.5`; 0.02 to 5; used when engine = westcoast and preset = "")
  - `p_westcoast_level` (number; default `0.8`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_formant_vowel` (number; default `0`; 0 to 4; used when engine = formant and preset = "")
  - `p_formant_breath` (number; default `0.1`; 0 to 1; used when engine = formant and preset = "")
  - `p_formant_vibratoRate` (number; default `5`; 0 to 12; used when engine = formant and preset = "")
  - `p_formant_vibratoDepth` (number; default `0.25`; 0 to 2; used when engine = formant and preset = "")
  - `p_formant_shape` (select; default `0`; one of `0` (Saw), `1` (Square); used when engine = formant and preset = "")
  - `p_formant_level` (number; default `1`; 0 to 2; used when engine = formant and preset = "")
  - `p_harmonic_brightness` (number; default `0.5`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_evenOdd` (number; default `0.5`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_formantShift` (number; default `1`; 0.25 to 4; used when engine = harmonic and preset = "")
  - `p_harmonic_noiseMix` (number; default `0.1`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_noiseColor` (number; default `2`; 0.25 to 16; used when engine = harmonic and preset = "" and advanced = true)
  - `p_harmonic_portamento` (number; default `0`; 0 to 4; used when engine = harmonic and preset = "" and advanced = true)
  - `p_harmonic_attack` (number; default `0.01`; 0.001 to 4; used when engine = harmonic and preset = "")
  - `p_harmonic_release` (number; default `0.3`; 0.01 to 8; used when engine = harmonic and preset = "")
  - `p_harmonic_level` (number; default `0.8`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_noise_color` (select; default `0`; one of `0` (White), `1` (Pink), `2` (Brown), `3` (Velvet), `4` (Crackle); used when engine = noise and preset = "")
  - `p_noise_filterMode` (select; default `0`; one of `0` (Low-Pass), `1` (Band-Pass), `2` (High-Pass); used when engine = noise and preset = "")
  - `p_noise_cutoff` (number; default `2000`; 20 to 20000; used when engine = noise and preset = "")
  - `p_noise_resonance` (number; default `0.1`; 0 to 1; used when engine = noise and preset = "")
  - `p_noise_envAmount` (number; default `0`; -6 to 6; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_keyTrack` (number; default `0`; 0 to 1; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_attack` (number; default `0.002`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_decay` (number; default `0.15`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_sustain` (number; default `0.3`; 0 to 1; used when engine = noise and preset = "")
  - `p_noise_release` (number; default `0.1`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_fAttack` (number; default `0.001`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fDecay` (number; default `0.12`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fSustain` (number; default `0`; 0 to 1; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fRelease` (number; default `0.1`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_kick_clickTune` (number; default `6`; 1 to 16; used when engine = kick and preset = "")
  - `p_kick_pitchDecay` (number; default `0.05`; 0.005 to 0.5; used when engine = kick and preset = "")
  - `p_kick_decay` (number; default `0.4`; 0.05 to 2; used when engine = kick and preset = "")
  - `p_kick_drive` (number; default `2`; 0 to 10; used when engine = kick and preset = "")
  - `p_snare_tone` (number; default `0.5`; 0 to 1; used when engine = snare and preset = "")
  - `p_snare_decay` (number; default `0.18`; 0.05 to 1; used when engine = snare and preset = "")
  - `p_snare_snap` (number; default `0.15`; 0.02 to 1; used when engine = snare and preset = "")
  - `p_hat_decay` (number; default `0.08`; 0.02 to 2; used when engine = hat and preset = "")
  - `p_hat_tone` (number; default `1`; 0.2 to 2; used when engine = hat and preset = "")
  - `p_clap_decay` (number; default `0.25`; 0.05 to 2; used when engine = clap and preset = "")
  - `p_clap_spread` (number; default `0.012`; 0.005 to 0.05; used when engine = clap and preset = "")
  - `p_clap_tone` (number; default `1200`; 400 to 4000; used when engine = clap and preset = "")
  - `p_tom_decay` (number; default `0.35`; 0.05 to 2; used when engine = tom and preset = "")
  - `p_tom_sweep` (number; default `0.08`; 0.01 to 0.5; used when engine = tom and preset = "")
  - `p_tom_noise` (number; default `0.15`; 0 to 1; used when engine = tom and preset = "")
  - `advanced` (toggle; default `false`; used when preset = "")
  - `insertFx` (select; default `""`; one of `` (None), `filter` (Filter), `delay` (Stereo Delay), `tapeDelay` (Tape Delay), `multitap` (Multitap Delay), `chorus` (Chorus), `flanger` (Flanger), `phaser` (Phaser), `tremolo` (Tremolo), `autopan` (Auto Pan), `ringmod` (Ring Mod), `plate` (Plate Reverb), `fdn` (FDN Reverb), `compressor` (Compressor), `limiter` (Limiter), `transient` (Transient Shaper), and 7 more (see the control in the app); used when preset = "")
  - `fxParams` (text; default `""`; used when preset = "" and insertFx is not "")
  - `params` (text; default `""`; used when preset = "")
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Start with a Preset — 50 curated instruments, zero theory required. Choose “Manual” to pick an engine and shape it yourself.
  - Changing Preset or Engine starts that sound fresh from its defaults — the previous sound rings out instead of cutting off.
  - Wire a keyboard, sequencer, MIDI or Arpeggiator node into Note, then pulse Trigger for one-shot hits.
  - Hold notes with the Gate input — it plays on the rising edge and releases when Gate goes low.
  - This plays ONE note per trigger — to sound a chord array from Chord/Progression, use the Poly Voice node.
  - Raw Engine Params reaches params the panel omits: e.g. “ratio2=3.5, level2=0.7” on FM, or “partial3=0.5” on additive. Delete an entry to return it to the engine default.
  - Effect Settings tunes the insert effect, e.g. “semitones=7” on Pitch Shift or “feedback=0.7, mix=0.5” on a delay.

### `bellows-modulation` (Bellows Modulation)

Movement and color. Chorus thickens, Flanger and Phaser sweep a comb or notches through the sound, Tremolo and Auto-Pan pulse the volume and stereo position, the Ring Modulator multiplies the audio by a sine for metallic, bell-like tones, and the Frequency Shifter moves every partial by a fixed number of Hz for inharmonic, barber-pole effects.

- Inputs:
  - `audio` audio
  - `fx_chorus_mix` number
- Outputs:
  - `audio` audio
- Controls:
  - `effect` (select; default `chorus`; one of `chorus` (Chorus), `flanger` (Flanger), `phaser` (Phaser), `tremolo` (Tremolo), `autopan` (Auto-Pan), `ringmod` (Ring Modulator), `freqshift` (Frequency Shifter))
  - `fx_chorus_rate` (number; default `0.5`; 0.01 to 10; used when effect = chorus)
  - `fx_chorus_depth` (number; default `0.5`; 0 to 1; used when effect = chorus)
  - `fx_chorus_mix` (number; default `0.5`; 0 to 1; used when effect = chorus)
  - `fx_chorus_feedback` (number; default `0`; 0 to 0.5; used when effect = chorus)
  - `fx_flanger_rate` (number; default `0.25`; 0.01 to 10; used when effect = flanger)
  - `fx_flanger_depth` (number; default `0.7`; 0 to 1; used when effect = flanger)
  - `fx_flanger_manual` (number; default `0.25`; 0 to 1; used when effect = flanger)
  - `fx_flanger_feedback` (number; default `0.4`; 0 to 0.9; used when effect = flanger)
  - `fx_flanger_mix` (number; default `0.5`; 0 to 1; used when effect = flanger)
  - `fx_flanger_invert` (toggle; default `false`; used when effect = flanger)
  - `fx_phaser_rate` (number; default `0.3`; 0.01 to 10; used when effect = phaser)
  - `fx_phaser_freqlo` (number; default `300`; 40 to 2000; used when effect = phaser)
  - `fx_phaser_freqhi` (number; default `3000`; 200 to 12000; used when effect = phaser)
  - `fx_phaser_feedback` (number; default `0.3`; 0 to 0.9; used when effect = phaser)
  - `fx_phaser_stages` (number; default `6`; 4 to 8; used when effect = phaser)
  - `fx_phaser_spread` (number; default `0.25`; 0 to 1; used when effect = phaser)
  - `fx_phaser_mix` (number; default `0.5`; 0 to 1; used when effect = phaser)
  - `fx_tremolo_rate` (number; default `4`; 0.05 to 40; used when effect = tremolo)
  - `fx_tremolo_depth` (number; default `0.8`; 0 to 1; used when effect = tremolo)
  - `fx_tremolo_shape` (select; default `0`; one of `0` (Sine), `1` (Triangle), `2` (Square), `3` (Saw Up), `4` (Saw Down); used when effect = tremolo)
  - `fx_tremolo_phase` (number; default `0`; 0 to 1; used when effect = tremolo)
  - `fx_autopan_rate` (number; default `1`; 0.05 to 20; used when effect = autopan)
  - `fx_autopan_depth` (number; default `1`; 0 to 1; used when effect = autopan)
  - `fx_autopan_shape` (select; default `0`; one of `0` (Sine), `1` (Triangle), `2` (Square), `3` (Saw Up), `4` (Saw Down); used when effect = autopan)
  - `fx_ringmod_freq` (number; default `440`; 1 to 8000; used when effect = ringmod)
  - `fx_ringmod_mix` (number; default `1`; 0 to 1; used when effect = ringmod)
  - `fx_freqshift_shift` (number; default `0`; -2000 to 2000; used when effect = freqshift)
  - `fx_freqshift_mix` (number; default `1`; 0 to 1; used when effect = freqshift)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Ring Mod at a low frequency (under 20 Hz) becomes a choppy tremolo; higher is clangorous.
  - A few Hz of Frequency Shift on a pad makes a slow, endless shimmer.

### `bellows-mouth-voice` (Mouth Voice)

Mime and it speaks. Feed it MediaPipe Face blendshapes and it reads your mouth as three numbers: how open, how rounded (pucker) and how spread (smile). The nearest vowel (ee, ih, ay, eh, a, ah, uh, aw, oh, oo) is what the articulatory voice sings, morphing between them at your speed, while the voice’s own jaw, lips and tongue follow your mouth between vowels. Lip gestures add consonants: hum (m), puff then open (p), hum then open (b), oo opening fast (w), lower lip under the teeth (v), funnelled lips with teeth showing (sh), tongue out (th). Wire Face Landmarks too for a sharper reading of lip opening and width, and a Calibration from Mouth Calibrate to match YOUR mouth instead of an average one.

- Inputs:
  - `blendshapes` data
  - `landmarks` data
  - `calibration` data
  - `video` video
  - `note` number
  - `gate` boolean
- Outputs:
  - `audio` audio
  - `ipa` string
  - `word` string
  - `open` number
  - `round` number
  - `spread` number
  - `tongue` number
  - `calibrated` boolean
  - `sounding` boolean
- Controls:
  - `voicing` (select; default `open`; one of `open` (Mouth moves (open, rounded, smiling or humming)), `face` (Face is in view (drone)), `gate` (Gate input is on))
  - `threshold` (slider; default `0.1`; 0.02 to 0.5)
  - `sensitivity` (slider; default `1.2`; 0.5 to 3)
  - `follow` (slider; default `0.6`; 0 to 1): How far the voice’s jaw, lips and tongue follow your exact shape between vowels (0 = clean vowels only).
  - `glide` (slider; default `0.08`; 0.01 to 0.4)
  - `consonants` (toggle; default `true`): Puffed cheeks then open = p; hum then open = b; oo opening fast = w; funnelled lips with teeth showing = sh.
  - `readTongue` (toggle; default `false`): Looks inside the open mouth for how high the tongue sits. Needs Video and Landmarks wired and light on your face.
  - `baseNote` (number; default `57`; 24 to 96)
  - `voice` (select; default `pop-female`; one of `narrator-male` (Narrator (male)), `narrator-female` (Narrator (female)), `child` (Child), `bass` (Bass), `baritone` (Baritone), `tenor` (Tenor), `contralto` (Contralto), `mezzo` (Mezzo-soprano), `soprano` (Soprano), `pop-female` (Pop (female)), `pop-male` (Pop (male)), `rock` (Rock (gravel)), `elder` (Elder), `beatboxer` (Beatboxer))
  - `accent` (select; default `general-american`; one of `general-american` (North America · General American), `canadian` (North America · Canadian), `californian` (North America · Californian), `new-york` (North America · New York), `boston` (North America · Boston), `inland-north` (North America · Inland North (Chicago, Detroit)), `southern-us` (North America · Southern US), `received-pronunciation` (England · Received Pronunciation (traditional)), `southern-british` (England · Southern British), `london` (England · London), `west-country` (England · West Country), `brummie` (England · Brummie (Birmingham)), `scouse` (England · Scouse (Liverpool)), `northern-english` (England · Northern English), `geordie` (England · Geordie (Tyneside)), `scottish` (Scotland, Wales and Ireland · Scottish), and 15 more (see the control in the app))
  - `shape` (select; default `neutral`; one of `neutral` (Neutral), `smile` (Smile), `pout` (Pout), `operatic` (Operatic), `belt` (Belt), `nasal` (Nasal), `muffled` (Muffled), `tense` (Tense), `giant` (Giant), `tiny` (Tiny))
  - `dictionary` (toggle; default `true`): Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly.
  - `mouth` (toggle; default `true`): Read the jaw / lips / tongue as it plays (up to 8 voices at once).
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Basic: Webcam → MediaPipe Face → Blendshapes into Face Blendshapes, Audio on to an Audio Output.
  - Better: also wire Face → Landmarks, and add a Mouth Calibrate node: run it once (relax, ah, ee, oo, oh, eh) and wire its Calibration in.
  - Shapes read differently on every face. Uncalibrated, raise Mouth Sensitivity if the vowel rarely leaves "uh", lower it if it jumps to "ah".
  - Read Tongue From Video is a rough guess from the colours inside your mouth; it helps ee vs eh in good light and does little in dim light.
  - Wire a pitch into Note (a Keyboard, or eyebrows through a Remap and Scale Quantize) to sing with your mouth.

### `bellows-reverb` (Bellows Reverb)

Puts audio in a space. Hall is a modulated eight-line feedback delay network: Size and Decay set the room, Damping darkens the tail, Pre-Delay separates the dry sound from the reverb. Plate is the Dattorro plate, a dense bright classic for vocals and drums.

- Inputs:
  - `audio` audio
  - `fx_fdn_mix` number
- Outputs:
  - `audio` audio
- Controls:
  - `effect` (select; default `fdn`; one of `fdn` (Hall (FDN Reverb)), `plate` (Plate Reverb))
  - `fx_fdn_size` (number; default `1`; 0.25 to 3; used when effect = fdn)
  - `fx_fdn_decay` (number; default `2`; 0.1 to 20; used when effect = fdn)
  - `fx_fdn_damp` (number; default `6000`; 500 to 20000; used when effect = fdn)
  - `fx_fdn_chorus` (number; default `0.3`; 0 to 1; used when effect = fdn)
  - `fx_fdn_predelay` (number; default `0.01`; 0 to 0.25; used when effect = fdn)
  - `fx_fdn_mix` (number; default `0.35`; 0 to 1; used when effect = fdn)
  - `fx_plate_decay` (number; default `0.5`; 0 to 0.98; used when effect = plate)
  - `fx_plate_damping` (number; default `0.3`; 0 to 0.99; used when effect = plate)
  - `fx_plate_bandwidth` (number; default `0.9995`; 0 to 1; used when effect = plate)
  - `fx_plate_predelay` (number; default `0`; 0 to 0.25; used when effect = plate)
  - `fx_plate_modDepth` (number; default `1`; 0 to 2; used when effect = plate)
  - `fx_plate_mix` (number; default `0.35`; 0 to 1; used when effect = plate)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Mix sets dry against wet: around 0.3 for a room, 1.0 for a pure reverb return.
  - Long Decay with high Damping gives a dark, ambient wash.

### `bellows-saturator` (Bellows Saturator)

Adds warmth, grit or full distortion without harsh aliasing (it runs at four times the sample rate). Curves: Tanh for warm tape-like saturation, Soft Clip, a Wavefolder for west-coast style folding, and Chebyshev for added harmonics. Output level is compensated automatically as Drive rises; Tone tilts the result darker or brighter.

- Inputs:
  - `audio` audio
  - `fx_saturator_drive` number
- Outputs:
  - `audio` audio
- Controls:
  - `fx_saturator_drive` (number; default `2`; 0.1 to 20)
  - `fx_saturator_curve` (select; default `0`; one of `0` (Tanh (warm)), `1` (Soft Clip), `2` (Wavefolder), `3` (Chebyshev (harmonics)))
  - `fx_saturator_tone` (number; default `0`; -1 to 1)
  - `fx_saturator_output` (number; default `0`; -24 to 24)
  - `fx_saturator_mix` (number; default `1`; 0 to 1)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Wire an LFO into Drive with the Wavefolder curve for evolving, metallic timbres.

### `bellows-singer` (Bellows Singer)

An articulatory singing voice: lyrics move a model of the jaw, tongue, lips and soft palate, and air from the lungs flows through that shape — so it actually sings the words, on your melody, in any of 31 English accents. Pick a starter voice (soprano, tenor, pop, rock…), type lyrics and a melody (or wire them in), and pulse Sing. Each note’s vowel lands on its beat. The mouth outputs report what the voice is doing as you hear it — wire Jaw or Lip Opening into a shader or a 3D face to lip-sync visuals.

- Inputs:
  - `lyrics` string
  - `notes` data
  - `trigger` trigger
  - `stop` trigger
- Outputs:
  - `audio` audio
  - `ipa` string
  - `busy` boolean
  - `done` trigger
  - `jaw` number
  - `mouthOpen` number
  - `lipRound` number
  - `lipWidth` number
  - `nasal` number
  - `voicing` number
  - `tongueX` number
  - `tongueY` number
  - `phoneme` string
  - `sounding` boolean
- Controls:
  - `voice` (select; default `pop-female`; one of `narrator-male` (Narrator (male)), `narrator-female` (Narrator (female)), `child` (Child), `bass` (Bass), `baritone` (Baritone), `tenor` (Tenor), `contralto` (Contralto), `mezzo` (Mezzo-soprano), `soprano` (Soprano), `pop-female` (Pop (female)), `pop-male` (Pop (male)), `rock` (Rock (gravel)), `elder` (Elder), `beatboxer` (Beatboxer))
  - `accent` (select; default `general-american`; one of `general-american` (North America · General American), `canadian` (North America · Canadian), `californian` (North America · Californian), `new-york` (North America · New York), `boston` (North America · Boston), `inland-north` (North America · Inland North (Chicago, Detroit)), `southern-us` (North America · Southern US), `received-pronunciation` (England · Received Pronunciation (traditional)), `southern-british` (England · Southern British), `london` (England · London), `west-country` (England · West Country), `brummie` (England · Brummie (Birmingham)), `scouse` (England · Scouse (Liverpool)), `northern-english` (England · Northern English), `geordie` (England · Geordie (Tyneside)), `scottish` (Scotland, Wales and Ireland · Scottish), and 15 more (see the control in the app))
  - `shape` (select; default `neutral`; one of `neutral` (Neutral), `smile` (Smile), `pout` (Pout), `operatic` (Operatic), `belt` (Belt), `nasal` (Nasal), `muffled` (Muffled), `tense` (Tense), `giant` (Giant), `tiny` (Tiny))
  - `dictionary` (toggle; default `true`): Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly.
  - `lyrics` (text; default `twinkle twinkle little star`)
  - `notes` (text; default `C4 C4 G4 G4 A4 A4 G4:2`)
  - `melodyMode` (select; default `loop`; one of `loop` (Loop it to fit the words), `fixed` (As written (extra words are dropped)), `improvise` (Make up a melody for any words)): Loop repeats the melody when there are more words than notes; Make Up writes a new tune for whatever text arrives.
  - `improvKey` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`; used when melodyMode = improvise)
  - `improvScale` (select; default `major`; one of `major`, `minor`, `major pentatonic`, `minor pentatonic`, `dorian`, `blues`; used when melodyMode = improvise)
  - `improvOctave` (number; default `4`; 2 to 6; used when melodyMode = improvise)
  - `noteLength` (select; default `1`; one of `0.25` (Sixteenth), `0.5` (Eighth), `1` (Quarter), `2` (Half), `4` (Whole))
  - `bpm` (number; default `100`; 20 to 400)
  - `mouth` (toggle; default `true`): Read the jaw / lips / tongue as it plays (up to 8 voices at once).
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - One note per syllable: split words with hyphens (“twin-kle”), hold a vowel across notes with “~”, and end a phrase with punctuation or a rest.
  - More words than notes? Melody “Loop” repeats the tune until every word is sung; “Make up a melody” ignores the Melody and writes one for whatever text comes in (great with Speech to Text or an LLM).
  - Melody accepts note names or MIDI numbers: “C4 E4 G4:2 - A4” (“:2” = two beats, “-” = rest), or an array from a sequencer / Melody Walk.
  - Write IPA between slashes for exact pronunciation: /ˈhɛ.loʊ/.
  - Sing again while a line is still going and the new line starts when the current one ends; Stop cuts it off.
  - Done fires when the line finishes — chain it into the next node’s trigger for call-and-response.
  - Up to 8 voices can report mouth outputs at once; switch Mouth Outputs off on voices you only need to hear.

### `bellows-soundfont` (Bellows SoundFont)

Turns any SoundFont 2 file into a playable instrument. SoundFonts are free sample libraries (pianos, strings, guitars, full General MIDI sets, drum kits) in one .sf2 file. Upload one in the asset picker (or paste a URL), choose a Preset # (the Preset Name output tells you which instrument that is), and play it from Note + Trigger, hold notes with Gate, or send a whole chord to Notes. Wire Audio to an Audio Output to hear it, through any effects on the way.

- Inputs:
  - `note` number
  - `notes` array
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
  - `preset` number
  - `url` string
- Outputs:
  - `audio` audio
  - `presetName` string
  - `presets` array
  - `presetCount` number
  - `loading` boolean
  - `error` string
- Controls:
  - `font` (asset-picker; default —)
  - `url` (text; default `""`)
  - `preset` (number; default `0`; 0 to 1023): Which instrument in the font, in bank / program order. The Preset Name output shows what you picked.
  - `attack` (number; default `0.002`; 0 to 10)
  - `release` (number; default `0.25`; 0 to 10)
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Free, high-quality General MIDI fonts include GeneralUser GS and MuseScore General; in a GM font, Preset # 0 is the piano and the drum kits sit in bank 128 at the end of the list.
  - Wire a Counter or Slider into Preset # to flip through instruments live; the All Presets output lists every name.
  - A Chord or Progression node into Notes plus a Trigger plays the whole chord at once.
  - Big fonts take a moment to load the first time; the Loading output is high meanwhile.

### `bellows-speak` (Bellows Speak)

Text-to-speech from a physical model of a voice — no cloud service, no samples, no network after load. The text is read in the chosen accent (General American, Scottish, Nigerian, Indian, Australian… 31 in all), with that accent’s vowels, rhythm and melody: statements fall, questions rise. Pulse Speak to say the Text (typed or wired from a string). The mouth outputs track the jaw, lips and tongue as you hear them, so a face, shader or particle system can lip-sync to the speech.

- Inputs:
  - `text` string
  - `trigger` trigger
  - `stop` trigger
- Outputs:
  - `audio` audio
  - `ipa` string
  - `busy` boolean
  - `done` trigger
  - `jaw` number
  - `mouthOpen` number
  - `lipRound` number
  - `lipWidth` number
  - `nasal` number
  - `voicing` number
  - `tongueX` number
  - `tongueY` number
  - `phoneme` string
  - `sounding` boolean
- Controls:
  - `voice` (select; default `narrator-female`; one of `narrator-male` (Narrator (male)), `narrator-female` (Narrator (female)), `child` (Child), `bass` (Bass), `baritone` (Baritone), `tenor` (Tenor), `contralto` (Contralto), `mezzo` (Mezzo-soprano), `soprano` (Soprano), `pop-female` (Pop (female)), `pop-male` (Pop (male)), `rock` (Rock (gravel)), `elder` (Elder), `beatboxer` (Beatboxer))
  - `accent` (select; default `general-american`; one of `general-american` (North America · General American), `canadian` (North America · Canadian), `californian` (North America · Californian), `new-york` (North America · New York), `boston` (North America · Boston), `inland-north` (North America · Inland North (Chicago, Detroit)), `southern-us` (North America · Southern US), `received-pronunciation` (England · Received Pronunciation (traditional)), `southern-british` (England · Southern British), `london` (England · London), `west-country` (England · West Country), `brummie` (England · Brummie (Birmingham)), `scouse` (England · Scouse (Liverpool)), `northern-english` (England · Northern English), `geordie` (England · Geordie (Tyneside)), `scottish` (Scotland, Wales and Ireland · Scottish), and 15 more (see the control in the app))
  - `shape` (select; default `neutral`; one of `neutral` (Neutral), `smile` (Smile), `pout` (Pout), `operatic` (Operatic), `belt` (Belt), `nasal` (Nasal), `muffled` (Muffled), `tense` (Tense), `giant` (Giant), `tiny` (Tiny))
  - `dictionary` (toggle; default `true`): Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly.
  - `text` (text; default *(long text)*)
  - `rate` (number; default `1`; 0.5 to 2)
  - `pitch` (number; default `0`; 0 to 400)
  - `breath` (select; default `between`; one of `between` (Between phrases), `all` (Before every phrase), `none` (Never))
  - `mouth` (toggle; default `true`): Read the jaw / lips / tongue as it plays (up to 8 voices at once).
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Wire an LLM, a text node or a speech-recognition transcript into Text, and a trigger into Speak.
  - End with “?” for a rising question; commas and full stops make phrases (and breaths).
  - Numbers, times and money are read as words (“$5.50”, “10:30”).
  - Speed scales the accent’s own speaking rate; Pitch overrides the voice’s natural speaking pitch.
  - Done fires when it finishes speaking — use it to advance a script or open a mic.

### `bellows-spectral` (Bellows Spectral)

Effects that work on the spectrum. Pitch Shift transposes without changing speed; Spectral Freeze holds the current sound as an endless drone while Freeze is on; Blur smears the spectrum into a wash; Robotize flattens pitch into a robot voice; Whisper removes pitch for a breathy whisper; Denoise removes steady background hiss.

- Inputs:
  - `audio` audio
  - `fx_pitchshift_semitones` number
- Outputs:
  - `audio` audio
- Controls:
  - `effect` (select; default `pitchshift`; one of `pitchshift` (Pitch Shift), `freeze` (Spectral Freeze), `blur` (Spectral Blur), `robot` (Robotize), `whisper` (Whisper), `denoise` (Spectral Denoise))
  - `fx_pitchshift_semitones` (number; default `0`; -24 to 24; used when effect = pitchshift)
  - `fx_pitchshift_mix` (number; default `1`; 0 to 1; used when effect = pitchshift)
  - `fx_freeze_freeze` (toggle; default `false`; used when effect = freeze)
  - `fx_freeze_mix` (number; default `1`; 0 to 1; used when effect = freeze)
  - `fx_blur_amount` (number; default `0.5`; 0 to 1; used when effect = blur)
  - `fx_blur_mix` (number; default `1`; 0 to 1; used when effect = blur)
  - `fx_blur_seed` (number; default `1`; 0 to 1000000000; used when effect = blur)
  - `fx_robot_mix` (number; default `1`; 0 to 1; used when effect = robot)
  - `fx_whisper_mix` (number; default `1`; 0 to 1; used when effect = whisper)
  - `fx_whisper_seed` (number; default `1`; 0 to 1000000000; used when effect = whisper)
  - `fx_denoise_amount` (number; default `1`; 0 to 4; used when effect = denoise)
  - `fx_denoise_mix` (number; default `1`; 0 to 1; used when effect = denoise)
  - `level` (number; default `1`; 0 to 2)
- Tips:
  - Wire a Button or Gate into Freeze (choose Spectral Freeze) to capture a moment of sound and hold it.
  - Robotize or Whisper on a Bellows Singer, mic or speech changes the character of the voice.

### `bellows-tuning` (Bellows Tuning)

Changes the tuning system of every bellows sound in the flow (Bellows Instrument, Chord, SoundFont, Granular, Singer, Voice Keys). Equal Division splits the octave into any number of equal steps: 19-EDO for sweeter thirds, 24 for quarter tones, 31 for meantone-like harmony. Just Intonation tunes the twelve keys to pure whole-number ratios from the root. Scala loads any of the thousands of historical and experimental tunings in the .scl format. In EDO tunings each MIDI note number is one step, so a keyboard plays the new scale step by step.

- Inputs:
  - `note` number
- Outputs:
  - `hz` number
  - `cents` number
  - `name` string
  - `error` string
- Controls:
  - `mode` (select; default `edo`; one of `12` (Standard (12-TET)), `edo` (Equal Division (N-EDO)), `ji` (Just Intonation (5-limit, 12 notes)), `scala` (Scala file (.scl text)))
  - `edo` (number; default `19`; 5 to 72; used when mode = edo)
  - `root` (select; default `C`; one of `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`, `A`, `A#`, `B`; used when mode is not edo)
  - `scl` (text; default `""`; used when mode = scala): Paste the contents of a .scl file (thousands are free in the Scala archive).
  - `reference` (number; default `440`; 380 to 480)
- Tips:
  - Use one Tuning node per flow; deleting it returns bellows to standard tuning.
  - Note → Hz converts a note through the current tuning, so you can feed a Tone.js Oscillator the same pitches.
  - In 19-EDO the octave is 19 keys wide on the keyboard: play upward from MIDI 60 to hear the scale.

### `bellows-vocal-keys` (Bellows Voice Keys)

The articulatory singing voice as a keyboard instrument. In Lyrics mode, type a line of words: every key press sings the next syllable on that key’s pitch (its consonants, then the vowel, held for as long as the key is down, then the closing consonants on release), so playing a melody on a MIDI or on-screen keyboard sings the words. In Vowel mode every key sings the vowel you pick, like a choir patch. Legato glides between held keys instead of re-attacking.

- Inputs:
  - `note` number
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
  - `lyrics` string
  - `reset` trigger
- Outputs:
  - `audio` audio
  - `syllable` string
  - `syllableIndex` number
  - `ipa` string
  - `held` boolean
  - `jaw` number
  - `mouthOpen` number
  - `lipRound` number
  - `lipWidth` number
  - `nasal` number
  - `voicing` number
  - `tongueX` number
  - `tongueY` number
  - `phoneme` string
- Controls:
  - `mode` (select; default `lyrics`; one of `lyrics` (Lyrics: one syllable per key), `vowel` (Vowel: the same sound on every key))
  - `lyrics` (text; default `twin-kle twin-kle lit-tle star`; used when mode = lyrics)
  - `loop` (toggle; default `true`; used when mode = lyrics)
  - `vowel` (select; default `ɑ`; one of `ɑ` (ah (father)), `i` (ee (see)), `u` (oo (blue)), `e` (ay (say)), `o` (oh (go)), `ɛ` (eh (bed)), `æ` (a (cat)), `ɪ` (ih (sit)), `ʊ` (uh (book)), `ʌ` (uh (cup)), `ɔ` (aw (law)), `ə` (schwa (about)), `ɝ` (er (bird)), `m` (mm (hum)), `n` (nn (hum)); used when mode = vowel)
  - `legato` (toggle; default `false`): A new key while one is still held glides to it (and sings the next syllable) without a new attack.
  - `length` (number; default `0.4`; 0.05 to 4)
  - `voice` (select; default `pop-female`; one of `narrator-male` (Narrator (male)), `narrator-female` (Narrator (female)), `child` (Child), `bass` (Bass), `baritone` (Baritone), `tenor` (Tenor), `contralto` (Contralto), `mezzo` (Mezzo-soprano), `soprano` (Soprano), `pop-female` (Pop (female)), `pop-male` (Pop (male)), `rock` (Rock (gravel)), `elder` (Elder), `beatboxer` (Beatboxer))
  - `accent` (select; default `general-american`; one of `general-american` (North America · General American), `canadian` (North America · Canadian), `californian` (North America · Californian), `new-york` (North America · New York), `boston` (North America · Boston), `inland-north` (North America · Inland North (Chicago, Detroit)), `southern-us` (North America · Southern US), `received-pronunciation` (England · Received Pronunciation (traditional)), `southern-british` (England · Southern British), `london` (England · London), `west-country` (England · West Country), `brummie` (England · Brummie (Birmingham)), `scouse` (England · Scouse (Liverpool)), `northern-english` (England · Northern English), `geordie` (England · Geordie (Tyneside)), `scottish` (Scotland, Wales and Ireland · Scottish), and 15 more (see the control in the app))
  - `shape` (select; default `neutral`; one of `neutral` (Neutral), `smile` (Smile), `pout` (Pout), `operatic` (Operatic), `belt` (Belt), `nasal` (Nasal), `muffled` (Muffled), `tense` (Tense), `giant` (Giant), `tiny` (Tiny))
  - `dictionary` (toggle; default `true`): Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word's sounds directly.
  - `mouth` (toggle; default `true`): Read the jaw / lips / tongue as it plays (up to 8 voices at once).
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Wire a Keyboard or MIDI In node’s Note, Velocity and Gate in, then play the melody: the lyric advances one syllable per key.
  - Split a word across keys with a hyphen ("twin-kle"); the Syllable output shows what sings next.
  - Pulse Back to First Syllable to restart the line; turn Loop off to stop at the end.
  - Trigger plays a one-shot syllable of Trigger Note Length; drive it from a Sequencer for a sung pattern.
  - Wire the mouth outputs (Jaw, Lip Opening…) into visuals to lip-sync to what you play.

### `bellows-workstation` (Bellows Workstation)

A whole piece of music from one seed. The seed picks a key, mode, tempo and song form (intro, verses, choruses, a break, an outro). Each section gets a chord progression from a Markov chain of functional harmony, a melody built from short motifs that repeat, vary and answer (a Markov chain over melodic steps, landing on chord tones), and Euclidean grooves for drums and bass. The band is a list of tracks: each takes a role (Drums, Bass, Chords, Pad, Lead, Harmony a third under the lead, Arpeggio) and plays it on the style's instrument or any of bellows' 50 instruments and engines, with its own level, pan, octave, density and reverb, mute and solo. Add up to eight; two tracks can share a role (a lead doubled an octave up). Each track gets a level inlet. It keeps going: each pass through the form keeps the song and varies the details. The outputs follow the music, so visuals can move with the kick, the chords and the sections.

Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `seed` string
  - `playing` boolean
  - `energy` number
  - `next` trigger
  - `style` string: A style id or name (lofi, House …); overrides the Style control
  - `tracks` data: A list of tracks, replacing the panel's while wired: role names ("drums", "lead") or objects {role, sound, level, pan, octave, density, reverb, mute, solo}
- Outputs:
  - `audio` audio
  - `kick` trigger
  - `snare` trigger
  - `hat` trigger
  - `bass` number
  - `lead` number
  - `leadHit` trigger
  - `chord` string
  - `chordNotes` data
  - `section` string
  - `bar` number
  - `step` number: The 16th within the bar, 0 to 15
  - `intensity` number
  - `song` string
  - `seedOut` string
  - `activity` array: One number per track, 1 as it plays and falling back to 0
- Controls:
  - `seed` (text; default `latch`): Any words. The same seed always plays the same song; share a song by sharing its seed.
  - `style` (select; default `lofi`; one of `lofi` (Lo-fi), `house` (House), `synthwave` (Synthwave), `ambient` (Ambient), `folk` (Folk), `techno` (Techno), `ember` (Ember (bellows)), `draw` (Draw (bellows)), `temper` (Temper (bellows)), `billow` (Billow (bellows)), `quench` (Quench (bellows)), `strike` (Strike (bellows)))
  - `key` (select; default `auto`; one of `auto` (From seed), `C`, `C#`, `D`, `Eb`, `E`, `F`, `F#`, `G`, `Ab`, `A`, `Bb`, `B`)
  - `scale` (select; default `auto`; one of `auto` (From style), `major`, `minor`, `dorian`, `mixolydian`, `phrygian`, `lydian`, `harmonic minor`, `minor pentatonic`)
  - `bpm` (number; default `0`; 0 to 220)
  - `playing` (toggle; default `true`)
  - `energy` (slider; default `0`; -1 to 1): Shifts the arrangement: up brings in drums, arpeggios and fills sooner; down strips it back.
  - `level` (slider; default `0.8`; 0 to 1.5)
  - `tracks` (tracks; default *(5 items)*): The band: up to 8 tracks, each a role (drums, bass, chords, pad, lead, harmony, arpeggio) on an instrument, with its own level, pan, octave, density and reverb.
- Tips:
  - Type any words as the seed. Same seed, same song: write it down to come back to one you like.
  - Energy shapes the arrangement live. Wire an Audio Analyzer, a slider or a hand tracker into it.
  - New Seed moves to a fresh song (seed+1, seed+2 …) and writes it into Seed, so the flow keeps it. With a seed wired in, it steps from the wired one until Stop; the Seed output shows the one playing.
  - Kick, Snare and Hat fire as they sound, so they line up with the audio, not the scheduler.
  - Every track has a level inlet: wire sliders, a MIDI controller or an LFO in to mix the band live. Track Activity gives one pulse per track for visuals.
  - Density thins a track out: 50% plays half its notes, the same half every pass. A Harmony track at Density 60% sounds like a second player joining in now and then.
  - Hits gives a track its own rhythm, spread evenly over the bar (Euclidean, like the bellows workbench strips); Rotation shifts it. 0 hits follows the song's rhythm. On Drums, Hits sets the hats.
  - More on a strip opens the instrument's own settings (cutoff, brightness, decay …) and the delay send; double-click a setting to put it back.
  - The Tracks input takes the whole band from the flow, e.g. a JSON list ["drums", "bass", {"role": "lead", "sound": "trumpet"}].
  - Export WAV renders one pass of the song from the top, offline and faster than real time (bellows' own sound; effects after the Audio output aren't in it: use Record Audio for those).

### `envelope` (Envelope (ADSR))

Generates a standard ADSR (Attack, Decay, Sustain, Release) amplitude envelope. When triggered, it ramps up through attack and decay to the sustain level, then ramps down on release. The envelope output can modulate volume, filter cutoff, or any other parameter.

- Inputs:
  - `trigger` trigger
  - `release` trigger
- Outputs:
  - `envelope` audio
  - `value` number
- Controls:
  - `attack` (slider; default `0.01`; 0.001 to 2)
  - `decay` (slider; default `0.1`; 0.001 to 2)
  - `sustain` (slider; default `0.5`; 0 to 1)
  - `release` (slider; default `0.3`; 0.001 to 5)
- Tips:
  - Use a very short attack (under 5ms) for percussive sounds and longer values (50ms+) for pads.
  - Connect the value output to non-audio parameters like visual brightness for synced animations.
  - Pair with an oscillator and gain to build a basic subtractive synth voice from scratch.

### `envelope-visual` (Envelope Editor)

A visual ADSR envelope editor with draggable control points for shaping attack, decay, sustain, and release curves. Functions identically to the standard Envelope node but adds an interactive graphical display for intuitive editing.

- Inputs:
  - `trigger` trigger
  - `release` trigger
- Outputs:
  - `envelope` audio
  - `value` number
- Controls:
  - `attack` (number; default `0.01`; 0.001 to 2)
  - `decay` (number; default `0.1`; 0.001 to 2)
  - `sustain` (number; default `0.5`; 0 to 1)
  - `release` (number; default `0.3`; 0.001 to 5)
- Tips:
  - Drag the control points directly on the curve for faster, more intuitive shaping than typing numbers.
  - Use this node in place of the plain Envelope when you want visual feedback during design.
  - Connect the value output to visual parameters for real-time envelope monitoring.

### `filter` (Filter)

A standard biquad filter that removes or emphasizes frequencies in the audio signal. Supports lowpass, highpass, bandpass, and notch modes. The Q parameter controls the sharpness of the filter curve around the cutoff frequency.

- Inputs:
  - `audio` audio
  - `frequency` number
  - `Q` number: Overrides the Q control (resonance), 0.0001–100
- Outputs:
  - `audio` audio
- Controls:
  - `frequency` (number; default `1000`)
  - `Q` (number; default `1`; 0.0001 to 100): Resonance: how sharp the filter is around its frequency
  - `type` (select; default `lowpass`; one of `lowpass`, `highpass`, `bandpass`, `notch`)
- Tips:
  - Automate the frequency input with an envelope or LFO for classic filter sweep effects.
  - Use bandpass mode with a high Q to isolate a narrow frequency band.
  - Chain two filters in series for a steeper rolloff (24 dB/octave instead of 12).

### `gain` (Gain)

Multiplies the audio signal amplitude by a gain factor. A value of 1 passes audio unchanged, values below 1 attenuate, and values above 1 amplify. This is the primary volume control node in any audio chain. Gain is a multiplier, so an envelope or LFO wired into it shapes the sound directly; the Volume controls on players and oscillators are in decibels instead.

- Inputs:
  - `audio` audio
  - `gain` number: Times the signal: 1 unchanged, 0.5 half, 0 silent
- Outputs:
  - `audio` audio
- Controls:
  - `gain` (slider; default `1`; 0 to 4): Times the signal, not decibels (Volume on players and oscillators is in dB): 1 unchanged, 0.5 half, 2 double, 0 silent
- Tips:
  - Connect an envelope output to the gain input for amplitude modulation.
  - Place a gain node right before audio output as a master volume control.
  - Use a gain of 0 as a quick mute, or connect an LFO for tremolo effects.

### `key-detect` (Key Detect)

Listens to audio and estimates its musical key: the tonic (C to B) and whether it is major or minor, with a confidence. It collects which pitch classes sound over the last few seconds (chroma) and matches them against major and minor key profiles. Chord Detect, by contrast, names the chord from note numbers you give it.

- Inputs:
  - `audio` audio
  - `reset` trigger: Forget what it has heard and start over
- Outputs:
  - `key` string: The tonic: C, C#, D … B (empty until it has heard enough)
  - `scale` string: major or minor
  - `confidence` number: How clearly it matches, 0–1
  - `keyNumber` number: The tonic as 0 (C) to 11 (B), −1 when unknown; add 60 for a MIDI note
- Controls:
  - `window` (number; default `10`; 1 to 120): How much recent sound the estimate weighs: longer is steadier, shorter follows key changes
- Tips:
  - Key # + 60 into a synth or Scale Quantize keeps generated notes in the song's key.
  - Shorten "Listen over" for music that modulates; lengthen it for a steady read.
  - Related keys share notes, so a single held chord can read as a neighbour (a G chord alone may say B minor or E minor): it is surest on a melody or a whole passage.

### `looper` (Looper)

A live looper. Fire Record to start the first take and again to end it: that sets the loop's length, and it starts playing. Overdub layers whatever comes in on top as it plays; Play/Stop pauses it; Clear empties it. Wire a Metronome's Bar into Bar and the first take snaps to whole bars, so loops stay in time. Record also toggles overdub once a loop exists, for a one-button pedal.

- Inputs:
  - `audio` audio
  - `record` trigger: Start the first take, end it, then switch overdub on and off
  - `overdub` trigger: Layer what comes in on top of the loop (again to stop layering)
  - `play` trigger
  - `clear` trigger
  - `bar` trigger: A Metronome's Bar: the first take is snapped to whole bars
- Outputs:
  - `audio` audio
  - `state` string: empty, recording, playing, overdubbing or stopped
  - `length` number: Loop length in seconds
  - `position` number: Where the loop is, 0–1
- Controls:
  - `maxSeconds` (number; default `60`; 1 to 300): Memory set aside for the loop (applies to a new looper: Stop and Play)
- Tips:
  - A Keyboard key or a MIDI pedal into Record makes a one-button loop pedal.
  - Wire a Metronome's Bar so loops line up with the beat.
  - Several loopers on a Mixer give separate layers you can mute.

### `loudness` (Loudness (LUFS))

A loudness meter to the EBU R128 / ITU BS.1770 standard. Momentary and Short-term follow how loud it sounds now; Integrated is the whole performance's loudness since you started or fired Reset, the figure streaming services normalise to (around −14 LUFS). True peak catches clipping between samples. Unlike Audio Analyzer's level, LUFS weighs frequencies the way ears do.

- Inputs:
  - `audio` audio
  - `reset` trigger: Start the Integrated measurement over
- Outputs:
  - `momentary` number: LUFS over the last 0.4 s (−70 is silence)
  - `shortTerm` number: LUFS over the last 3 s
  - `integrated` number: Gated LUFS since start or Reset: the number streaming targets (around −14) refer to
  - `truePeak` number: Highest inter-sample peak, dBTP
- Tips:
  - Put it on the master (an Audio Output's source) to check a set's level.
  - Short-term through a Map Range makes a calmer level meter than raw level.
  - Fire Reset at the start of a take so Integrated covers just that take.

### `mixer` (Mixer)

Combines up to four sounds into one. Each channel has a level (1 = unchanged), a pan from left to right, mute, and solo: soloing a channel silences the ones that aren't soloed, in this mixer only. Levels outputs each channel's level after its fader, for meters or visuals.

- Inputs:
  - `a` audio
  - `b` audio
  - `c` audio
  - `d` audio
- Outputs:
  - `audio` audio
  - `levels` array: Each channel's level after its fader, 0–1
- Controls:
  - `level_a` (slider; default `0.8`; 0 to 1.5)
  - `pan_a` (slider; default `0`; -1 to 1): −1 left, 0 centre, 1 right
  - `mute_a` (toggle; default `false`)
  - `solo_a` (toggle; default `false`)
  - `level_b` (slider; default `0.8`; 0 to 1.5)
  - `pan_b` (slider; default `0`; -1 to 1): −1 left, 0 centre, 1 right
  - `mute_b` (toggle; default `false`)
  - `solo_b` (toggle; default `false`)
  - `level_c` (slider; default `0.8`; 0 to 1.5)
  - `pan_c` (slider; default `0`; -1 to 1): −1 left, 0 centre, 1 right
  - `mute_c` (toggle; default `false`)
  - `solo_c` (toggle; default `false`)
  - `level_d` (slider; default `0.8`; 0 to 1.5)
  - `pan_d` (slider; default `0`; -1 to 1): −1 left, 0 centre, 1 right
  - `mute_d` (toggle; default `false`)
  - `solo_d` (toggle; default `false`)
  - `master` (slider; default `1`; 0 to 1.5)
- Tips:
  - Mix drums, bass and a pad here, then send the result to Audio Output or a Reverb.
  - Expose the levels to the Control Panel for a live mixing desk.
  - Levels into a visual makes each instrument drive its own shape.

### `mouth-calibrate` (Mouth Calibrate)

Teaches Mouth Voice your mouth. Turn on Calibrate Now (or pulse Start) and follow the Prompt: relax, then say and hold AH, EE, OO, OH and EH. Each shape is held for a moment while the node averages what the camera sees. The result is saved inside the node, so it stays with the flow, and comes out of Calibration: wire it into Mouth Voice. Run it again any time (new lighting, different person).

- Inputs:
  - `blendshapes` data
  - `landmarks` data
  - `video` video
  - `start` trigger
- Outputs:
  - `calibration` data
  - `prompt` string
  - `progress` number
  - `calibrated` boolean
  - `done` trigger
- Controls:
  - `calibrate` (toggle; default `false`): Turn on to start the guided run; it switches itself off when done.
  - `holdSeconds` (slider; default `1.5`; 0.8 to 4)
  - `readTongue` (toggle; default `false`): Also record the tongue reading; match it with Read Tongue on in Mouth Voice.
  - `saved` (text; default `""`): Filled in by the run. Clear it to forget the calibration.
- Tips:
  - Wire Prompt into a Tracking Overlay Label so the instructions show over the video (it goes empty once calibrated).
  - Exaggerate a little and keep your head still while each shape is held.
  - Wire the same Landmarks into both nodes: calibration and playing must see the same features.

### `note-pattern` (Note Pattern)

Write a melody as text and it plays one step each time Step fires. Items in a line share a cycle: "c4 e4 g4" is three steps, "[c4 e4] g4" squeezes two notes into the first half, "[c4,e4,g4]" is a chord, "~" a rest, "c4*2" repeats, "c4/2" stretches over two cycles, "<c4 e4>" takes turns each cycle, and "c4?" plays only sometimes. Steps per cycle works itself out so every note lands on a step; wire a Metronome's Beat into Step and Note + Trigger into a synth.

- Inputs:
  - `step` trigger: Advance one step (a Metronome's Beat, or a Clock)
  - `reset` trigger: Back to the start of the pattern
  - `pattern` string: Replaces the Pattern text when wired
- Outputs:
  - `note` number: MIDI note of the step (the lowest, for a chord)
  - `notes` array: Every note starting on this step
  - `velocity` number
  - `trigger` trigger: Fires on steps that play a note
  - `duration` number: How many steps the note lasts
  - `position` number: 0-based step within the current cycle
  - `cycle` number
  - `error` string: What is wrong with the pattern text, with the column (empty when fine)
- Controls:
  - `pattern` (text; default `c4 e4 g4 [c5 b4]`): Notes (c4, eb3, f#5 or 60), ~ rest, [ ] group, [a,b] chord, a*2 repeat, a/2 stretch, <a b> alternate, a? sometimes
  - `steps` (number; default `0`; 0 to 64): 0 works it out from the pattern so every note lands on a step
  - `velocity` (number; default `100`; 0 to 127)
  - `chance` (number; default `0.5`; 0 to 1): How often a note marked ? plays
- Tips:
  - A Metronome's Beat into Step, Notes and Trigger into Bellows SoundFont, Synth or SFZ Instrument.
  - Set Steps per cycle to 16 to lock a pattern to sixteenth notes whatever it contains.
  - <> is the easy way to vary a riff: "c4 e4 <g4 a4 b4>" changes its last note each time round.
  - A mistake shows on the node with the column where it is.

### `oscillator` (Oscillator)

Generates a continuous audio waveform at a specified frequency. Supports sine, square, triangle, and sawtooth shapes. This is a fundamental building block for synthesis, test tones, and modulation sources.

- Inputs:
  - `frequency` number
  - `detune` number
- Outputs:
  - `audio` audio
  - `frequency` number
- Controls:
  - `frequency` (number; default `440`)
  - `detune` (number; default `0`)
  - `waveform` (select; default `sine`; one of `sine`, `square`, `triangle`, `sawtooth`)
  - `volume` (number; default `-6`)
- Tips:
  - Use sine for pure tones and sub-bass; use sawtooth for harmonically rich leads and basses.
  - Connect the frequency input from a MIDI node or envelope to play melodic pitches.
  - Detune two oscillators slightly against each other for a thick, chorused sound.

### `panner-3d` (3D Panner)

Puts a sound at a point in 3D space. It is heard from the listener: by default at the origin facing −Z, or from a 3D Camera with Audio listener turned on, so a sound attached to a moving 3D object pans and fades as the camera moves. HRTF panning is convincing on headphones, including above and behind; it gets quieter beyond "Full volume within", faster with more Rolloff.

- Inputs:
  - `audio` audio
  - `x` number: Right of the listener (default listener: the origin, facing −Z)
  - `y` number: Above
  - `z` number: Behind (negative is in front)
- Outputs:
  - `audio` audio
- Controls:
  - `x` (number; default `0`)
  - `y` (number; default `0`)
  - `z` (number; default `-1`)
  - `model` (select; default `HRTF`; one of `HRTF` (HRTF (headphones)), `equalpower` (Equal power)): HRTF: realistic on headphones, including above and behind. Equal power: a simple left/right pan, lighter on the CPU.
  - `rolloff` (slider; default `1`; 0 to 4): How fast it gets quieter with distance
  - `refDistance` (number; default `1`; 0.01 to …)
- Tips:
  - Wire the same X, Y and Z into a 3D object's transform so the sound comes from the object.
  - Two LFOs (sine and cosine) into X and Z circle a sound around your head.
  - Use headphones for HRTF; on speakers Equal power is clearer.

### `parametric-eq` (Parametric EQ)

A 3-band parametric equalizer with a visual frequency response display and draggable band controls. Each band has independent frequency, gain, and Q settings for precise tonal shaping across the low, mid, and high ranges.

- Inputs:
  - `audio` audio
- Outputs:
  - `audio` audio
- Controls:
  - `freq1` (number; default `200`; 20 to 20000)
  - `gain1` (number; default `0`; -24 to 24)
  - `q1` (number; default `1`; 0.1 to 10)
  - `freq2` (number; default `1000`; 20 to 20000)
  - `gain2` (number; default `0`; -24 to 24)
  - `q2` (number; default `1`; 0.1 to 10)
  - `freq3` (number; default `5000`; 20 to 20000)
  - `gain3` (number; default `0`; -24 to 24)
  - `q3` (number; default `1`; 0.1 to 10)
- Tips:
  - Drag the band handles in the visual display for quick, intuitive adjustments.
  - Cut narrow bands (high Q, negative gain) to remove problem frequencies rather than boosting others.
  - Use gentle broad boosts (low Q, small positive gain) for overall tonal warmth or brightness.

### `pitch-detect` (Pitch Detect)

Analyzes an audio signal to estimate its fundamental pitch. Outputs the detected frequency in Hz, the musical note name, octave number, MIDI note value, and a confidence score indicating detection reliability.

- Inputs:
  - `audio` audio
- Outputs:
  - `frequency` number
  - `note` string
  - `octave` number
  - `midi` number
  - `confidence` number
- Controls:
  - `minFreq` (number; default `50`; 20 to 1000)
  - `maxFreq` (number; default `2000`; 100 to 10000)
- Tips:
  - Narrow the min/max frequency range to improve accuracy for a known instrument or voice.
  - Use the confidence output to gate downstream processing so only strong detections pass through.
  - Feed the MIDI output into a synth node to create a pitch-following harmonizer.

### `poly-voice` (Poly Voice)

The polyphonic counterpart to the Bellows Instrument: it takes a Notes array (a chord) and plays every note at once on one bellowsjs voice, so harmony from a Chord or Progression node actually sounds as a chord. Pick a preset or a manual engine, just like Bellows Instrument. Trigger fires the whole chord as a one-shot; Gate sustains it until Gate goes low. Wire Chord.notes or Progression.notes into Notes and a clock into Trigger (or a held Gate).

- Inputs:
  - `notes` data
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
- Outputs:
  - `audio` audio
- Controls:
  - `preset` (select; default `""`; one of `` (Manual — build your own sound), `nylon-guitar` (Guitars · Nylon Guitar), `steel-guitar` (Guitars · Steel Guitar), `twelve-string` (Guitars · Twelve String), `muted-electric` (Guitars · Muted Electric), `clean-electric` (Guitars · Clean Electric), `bass-guitar` (Guitars · Bass Guitar), `banjo` (Guitars · Banjo), `sitar-drone` (Guitars · Sitar Drone), `koto` (Guitars · Koto), `harp` (Guitars · Harp), `clavinet` (Guitars · Clavinet), `violin` (Strings · Violin), `viola` (Strings · Viola), `cello` (Strings · Cello), `double-bass` (Strings · Double Bass), and 35 more (see the control in the app)): A ready-made instrument, or Manual to build your own from an engine.
  - `m_tone` (slider; default `0`; -1 to 1; used when preset is not ""): Shades the preset: 0 is the instrument as voiced.
  - `m_attack` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_release` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_length` (slider; default `0`; -1 to 1; used when preset is not "")
  - `m_vibrato` (slider; default `0`; 0 to 1; used when preset is not ""): Bowed strings and voices.
  - `engine` (select; default `additive`; one of `va` (Virtual Analog), `fm` (FM), `additive` (Additive), `wavetable` (Wavetable), `pluck` (Pluck), `string` (Waveguide String), `tube` (Waveguide Tube), `modal` (Modal), `westcoast` (West Coast), `formant` (Formant), `harmonic` (Harmonic + Noise), `noise` (Noise Synth), `kick` (Kick), `snare` (Snare), `hat` (Hat), `clap` (Clap), and 1 more (see the control in the app); used when preset = "")
  - `p_va_shape` (select; default `0`; one of `0` (Saw), `1` (Square), `2` (Triangle), `3` (Sine); used when engine = va and preset = "")
  - `p_va_detune` (number; default `7`; 0 to 100; used when engine = va and preset = "")
  - `p_va_sub` (number; default `0`; 0 to 1; used when engine = va and preset = "")
  - `p_va_cutoff` (number; default `9000`; 20 to 20000; used when engine = va and preset = "")
  - `p_va_resonance` (number; default `0.2`; 0 to 1; used when engine = va and preset = "")
  - `p_va_filterType` (select; default `0`; one of `0` (Ladder), `1` (State-Variable); used when engine = va and preset = "" and advanced = true)
  - `p_va_envAmount` (number; default `0`; -6 to 6; used when engine = va and preset = "")
  - `p_va_attack` (number; default `0.005`; 0 to 10; used when engine = va and preset = "")
  - `p_va_decay` (number; default `0.1`; 0 to 10; used when engine = va and preset = "")
  - `p_va_sustain` (number; default `0.8`; 0 to 1; used when engine = va and preset = "")
  - `p_va_release` (number; default `0.2`; 0 to 10; used when engine = va and preset = "")
  - `p_va_fAttack` (number; default `0.003`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_fDecay` (number; default `0.15`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_fSustain` (number; default `0.5`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_fRelease` (number; default `0.2`; 0 to 10; used when engine = va and preset = "" and advanced = true)
  - `p_va_drift` (number; default `0`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_velLevel` (number; default `0.5`; 0 to 1; used when engine = va and preset = "" and advanced = true)
  - `p_va_velFilter` (number; default `0`; 0 to 4; used when engine = va and preset = "" and advanced = true)
  - `p_fm_ops` (number; default `4`; 2 to 6; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_algorithm` (number; default `1`; 1 to 8; used when engine = fm and preset = "")
  - `p_fm_feedback` (number; default `0`; 0 to 1; used when engine = fm and preset = "")
  - `p_fm_brightness` (number; default `0.5`; 0 to 2; used when engine = fm and preset = "")
  - `p_fm_attack` (number; default `0.003`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_decay` (number; default `0.3`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_sustain` (number; default `0.7`; 0 to 1; used when engine = fm and preset = "")
  - `p_fm_release` (number; default `0.3`; 0 to 10; used when engine = fm and preset = "")
  - `p_fm_mAttack` (number; default `0.002`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mDecay` (number; default `0.4`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mSustain` (number; default `0.5`; 0 to 1; used when engine = fm and preset = "" and advanced = true)
  - `p_fm_mRelease` (number; default `0.2`; 0 to 10; used when engine = fm and preset = "" and advanced = true)
  - `p_additive_morph` (number; default `0`; 0 to 1; used when engine = additive and preset = "")
  - `p_additive_inharm` (number; default `0`; 0 to 0.02; used when engine = additive and preset = "")
  - `p_additive_decay` (number; default `2`; 0.01 to 20; used when engine = additive and preset = "")
  - `p_additive_rolloff` (number; default `0.8`; 0.3 to 1; used when engine = additive and preset = "")
  - `p_additive_attack` (number; default `0.002`; 0 to 10; used when engine = additive and preset = "")
  - `p_additive_release` (number; default `0.3`; 0 to 10; used when engine = additive and preset = "")
  - `p_additive_gain` (number; default `1`; 0 to 2; used when engine = additive and preset = "" and advanced = true)
  - `p_wavetable_position` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_scanRate` (number; default `0.5`; 0 to 20; used when engine = wavetable and preset = "")
  - `p_wavetable_scanDepth` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_envToPosition` (number; default `0`; -1 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_wavetable_attack` (number; default `0.005`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_decay` (number; default `0.1`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_sustain` (number; default `0.8`; 0 to 1; used when engine = wavetable and preset = "")
  - `p_wavetable_release` (number; default `0.2`; 0 to 10; used when engine = wavetable and preset = "")
  - `p_wavetable_filter` (number; default `0`; 0 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_wavetable_cutoff` (number; default `8000`; 20 to 20000; used when engine = wavetable and preset = "")
  - `p_wavetable_resonance` (number; default `0.1`; 0 to 1; used when engine = wavetable and preset = "" and advanced = true)
  - `p_pluck_damp` (number; default `0.35`; 0 to 1; used when engine = pluck and preset = "")
  - `p_pluck_pickPos` (number; default `0.28`; 0 to 0.95; used when engine = pluck and preset = "")
  - `p_pluck_exciteType` (select; default `0`; one of `0` (Noise Burst), `1` (Filtered Pulse); used when engine = pluck and preset = "")
  - `p_pluck_decay` (number; default `2.5`; 0.05 to 20; used when engine = pluck and preset = "")
  - `p_pluck_level` (number; default `0.9`; 0 to 1; used when engine = pluck and preset = "")
  - `p_string_damp` (number; default `0.35`; 0 to 1; used when engine = string and preset = "")
  - `p_string_sustain` (number; default `0.6`; 0 to 1; used when engine = string and preset = "")
  - `p_string_dispersion` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bow` (number; default `0`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bowPressure` (number; default `0.5`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bowSpeed` (number; default `0.5`; 0 to 1; used when engine = string and preset = "")
  - `p_string_level` (number; default `0.9`; 0 to 1; used when engine = string and preset = "")
  - `p_string_body` (number; default `0`; 0 to 1; used when engine = string and preset = "")
  - `p_string_bodySize` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bowNoise` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_attackBite` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_vibRate` (number; default `6.1`; 3 to 9; used when engine = string and preset = "" and advanced = true)
  - `p_string_vibDepth` (number; default `0`; 0 to 50; used when engine = string and preset = "")
  - `p_string_vibOnset` (number; default `0.3`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_bowPos` (number; default `0.11`; 0.06 to 0.2; used when engine = string and preset = "" and advanced = true)
  - `p_string_dynamics` (number; default `0`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_string_polDetune` (number; default `0`; 0 to 5; used when engine = string and preset = "" and advanced = true)
  - `p_string_glide` (number; default `0.03`; 0 to 0.5; used when engine = string and preset = "" and advanced = true)
  - `p_string_legatoScratch` (number; default `0.15`; 0 to 1; used when engine = string and preset = "" and advanced = true)
  - `p_tube_breath` (number; default `0.85`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_noise` (number; default `0.1`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_level` (number; default `0.7`; 0 to 1; used when engine = tube and preset = "")
  - `p_tube_glide` (number; default `0.03`; 0 to 0.5; used when engine = tube and preset = "")
  - `p_tube_legatoScratch` (number; default `0.15`; 0 to 1; used when engine = tube and preset = "")
  - `p_modal_material` (select; default `0`; one of `0` (Bar), `1` (Membrane), `2` (Bell), `3` (Glass), `4` (Wood); used when engine = modal and preset = "")
  - `p_modal_decay` (number; default `2`; 0.05 to 30; used when engine = modal and preset = "")
  - `p_modal_brightness` (number; default `0.5`; 0 to 1; used when engine = modal and preset = "")
  - `p_modal_strikeHardness` (number; default `0.6`; 0 to 1; used when engine = modal and preset = "")
  - `p_modal_level` (number; default `0.6`; 0 to 1; used when engine = modal and preset = "")
  - `p_westcoast_foldAmount` (number; default `0.35`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_foldStages` (number; default `2`; 1 to 6; used when engine = westcoast and preset = "")
  - `p_westcoast_foldEnv` (number; default `0.5`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_lpgColor` (number; default `0.7`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_westcoast_lpgDecay` (number; default `0.5`; 0.02 to 5; used when engine = westcoast and preset = "")
  - `p_westcoast_level` (number; default `0.8`; 0 to 1; used when engine = westcoast and preset = "")
  - `p_formant_vowel` (number; default `0`; 0 to 4; used when engine = formant and preset = "")
  - `p_formant_breath` (number; default `0.1`; 0 to 1; used when engine = formant and preset = "")
  - `p_formant_vibratoRate` (number; default `5`; 0 to 12; used when engine = formant and preset = "")
  - `p_formant_vibratoDepth` (number; default `0.25`; 0 to 2; used when engine = formant and preset = "")
  - `p_formant_shape` (select; default `0`; one of `0` (Saw), `1` (Square); used when engine = formant and preset = "")
  - `p_formant_level` (number; default `1`; 0 to 2; used when engine = formant and preset = "")
  - `p_harmonic_brightness` (number; default `0.5`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_evenOdd` (number; default `0.5`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_formantShift` (number; default `1`; 0.25 to 4; used when engine = harmonic and preset = "")
  - `p_harmonic_noiseMix` (number; default `0.1`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_harmonic_noiseColor` (number; default `2`; 0.25 to 16; used when engine = harmonic and preset = "" and advanced = true)
  - `p_harmonic_portamento` (number; default `0`; 0 to 4; used when engine = harmonic and preset = "" and advanced = true)
  - `p_harmonic_attack` (number; default `0.01`; 0.001 to 4; used when engine = harmonic and preset = "")
  - `p_harmonic_release` (number; default `0.3`; 0.01 to 8; used when engine = harmonic and preset = "")
  - `p_harmonic_level` (number; default `0.8`; 0 to 1; used when engine = harmonic and preset = "")
  - `p_noise_color` (select; default `0`; one of `0` (White), `1` (Pink), `2` (Brown), `3` (Velvet), `4` (Crackle); used when engine = noise and preset = "")
  - `p_noise_filterMode` (select; default `0`; one of `0` (Low-Pass), `1` (Band-Pass), `2` (High-Pass); used when engine = noise and preset = "")
  - `p_noise_cutoff` (number; default `2000`; 20 to 20000; used when engine = noise and preset = "")
  - `p_noise_resonance` (number; default `0.1`; 0 to 1; used when engine = noise and preset = "")
  - `p_noise_envAmount` (number; default `0`; -6 to 6; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_keyTrack` (number; default `0`; 0 to 1; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_attack` (number; default `0.002`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_decay` (number; default `0.15`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_sustain` (number; default `0.3`; 0 to 1; used when engine = noise and preset = "")
  - `p_noise_release` (number; default `0.1`; 0 to 10; used when engine = noise and preset = "")
  - `p_noise_fAttack` (number; default `0.001`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fDecay` (number; default `0.12`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fSustain` (number; default `0`; 0 to 1; used when engine = noise and preset = "" and advanced = true)
  - `p_noise_fRelease` (number; default `0.1`; 0 to 10; used when engine = noise and preset = "" and advanced = true)
  - `p_kick_clickTune` (number; default `6`; 1 to 16; used when engine = kick and preset = "")
  - `p_kick_pitchDecay` (number; default `0.05`; 0.005 to 0.5; used when engine = kick and preset = "")
  - `p_kick_decay` (number; default `0.4`; 0.05 to 2; used when engine = kick and preset = "")
  - `p_kick_drive` (number; default `2`; 0 to 10; used when engine = kick and preset = "")
  - `p_snare_tone` (number; default `0.5`; 0 to 1; used when engine = snare and preset = "")
  - `p_snare_decay` (number; default `0.18`; 0.05 to 1; used when engine = snare and preset = "")
  - `p_snare_snap` (number; default `0.15`; 0.02 to 1; used when engine = snare and preset = "")
  - `p_hat_decay` (number; default `0.08`; 0.02 to 2; used when engine = hat and preset = "")
  - `p_hat_tone` (number; default `1`; 0.2 to 2; used when engine = hat and preset = "")
  - `p_clap_decay` (number; default `0.25`; 0.05 to 2; used when engine = clap and preset = "")
  - `p_clap_spread` (number; default `0.012`; 0.005 to 0.05; used when engine = clap and preset = "")
  - `p_clap_tone` (number; default `1200`; 400 to 4000; used when engine = clap and preset = "")
  - `p_tom_decay` (number; default `0.35`; 0.05 to 2; used when engine = tom and preset = "")
  - `p_tom_sweep` (number; default `0.08`; 0.01 to 0.5; used when engine = tom and preset = "")
  - `p_tom_noise` (number; default `0.15`; 0 to 1; used when engine = tom and preset = "")
  - `advanced` (toggle; default `false`; used when preset = "")
  - `insertFx` (select; default `""`; one of `` (None), `filter` (Filter), `delay` (Stereo Delay), `tapeDelay` (Tape Delay), `multitap` (Multitap Delay), `chorus` (Chorus), `flanger` (Flanger), `phaser` (Phaser), `tremolo` (Tremolo), `autopan` (Auto Pan), `ringmod` (Ring Mod), `plate` (Plate Reverb), `fdn` (FDN Reverb), `compressor` (Compressor), `limiter` (Limiter), `transient` (Transient Shaper), and 7 more (see the control in the app); used when preset = "")
  - `fxParams` (text; default `""`; used when preset = "" and insertFx is not "")
  - `params` (text; default `""`; used when preset = "")
  - `gain` (number; default `0.8`; 0 to 2)
  - `pan` (number; default `0`; -1 to 1)
- Tips:
  - Feed Chord or Progression’s Notes output straight in — no arpeggiator needed to hear a chord.
  - Trigger plays the chord as a one-shot; hold Gate high to sustain it.
  - Pick a polyphonic engine (additive, va, fm, modal…) so all voices ring together.

### `reverb` (Reverb)

Simulates the reflections of a physical space by applying a reverb tail to the audio signal. The decay control sets how long the reverb rings out, and the wet control blends between dry and reverberant audio.

- Inputs:
  - `audio` audio
  - `wet` number: Overrides the Wet control, 0–1
- Outputs:
  - `audio` audio
- Controls:
  - `decay` (slider; default `1.5`; 0.1 to 10)
  - `wet` (slider; default `0.5`; 0 to 1)
  - `preDelay` (slider; default `0.01`; 0 to 0.1)
- Tips:
  - Keep wet below 0.3 for subtle room ambience, or push above 0.7 for atmospheric wash effects.
  - Increase pre-delay slightly to preserve transient clarity before the reverb tail begins.
  - Place reverb after delay in the signal chain for a cleaner echo-into-space effect.

### `sfz-instrument` (SFZ Instrument)

Plays a sample instrument in the open SFZ format: a text file mapping recordings to keys and velocities, with its sample files beside it. Choose its folder (it stays loaded for this session; pick it again after reopening the flow) or give a URL to the .sfz, then play it from Note + Trigger, hold notes with Gate, or send a chord to Notes. Free SFZ instruments include the Salamander piano and VCSL orchestra.

- Inputs:
  - `note` number
  - `notes` array
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
- Outputs:
  - `audio` audio
  - `regions` number: Sample regions loaded
  - `loading` boolean
  - `error` string
- Controls:
  - `url` (text; default `""`): Its samples load from next to it. Leave empty to use a picked folder.
  - `file` (text; default `""`): Which .sfz in the picked folder (the first when empty)
  - `gain` (slider; default `0.8`; 0 to 2)
  - `pan` (slider; default `0`; -1 to 1)
- Tips:
  - A folder with several .sfz files: type which one into ".sfz in folder".
  - Wire Audio into an Audio Output, or through Reverb and the Mixer first.
  - Big instruments take a moment to decode; Loading is high meanwhile.

### `stem-split` (Split Stems)

Splits a song into four stems, drums, bass, other (keys, guitars, the rest) and vocals, with Meta's htdemucs model running on your machine, then plays them together from four audio outputs. Mute the vocals for karaoke, put the drums through an effect, drive visuals from the bass alone. Pick a song from your library (or a URL) and press Separate: the model downloads once (166 MB, or 316 MB for Best), and a song takes a while (minutes on a laptop; Progress counts it, and Speed says how fast it went: above 1 is faster than real time). Songs up to 10 minutes.

- Inputs:
  - `url` string: An audio file on the web; overrides the file
  - `separate` trigger
  - `play` trigger
  - `stop` trigger
- Outputs:
  - `drums` audio
  - `bass` audio
  - `other` audio
  - `vocals` audio
  - `progress` number: 0 to 1 through the separation
  - `ready` boolean
  - `done` trigger: Pulses when the stems are ready
  - `speed` number: How many times faster than real time the last separation ran (above 1 is faster)
  - `status` string
- Controls:
  - `file` (asset-picker; default —)
  - `url` (text; default `""`)
  - `quality` (select; default `fast`; one of `fast` (Fast), `best` (Best)): Fast: 166 MB model, quicker. Best: 316 MB, cleaner edges, slower
  - `autoPlay` (toggle; default `true`)
  - `loop` (toggle; default `true`)
- Tips:
  - Wire Vocals and the rest into a Mixer to balance the stems live, or leave Vocals unwired for a karaoke track.
  - Feed Drums into Beat Detect or an Audio Analyzer: it hears the beat without the rest of the band.
  - Best takes longer and gives cleaner edges between instruments; try Fast first.

### `svf-filter` (SVF Filter)

A state variable filter that provides simultaneous lowpass, highpass, bandpass, and notch outputs from a single input. This lets you tap multiple filter shapes at once without duplicating nodes. Includes a drive control for mild saturation.

- Inputs:
  - `audio` audio
  - `cutoff` number
  - `resonance` number
- Outputs:
  - `lowpass` audio
  - `highpass` audio
  - `bandpass` audio
  - `notch` audio
- Controls:
  - `cutoff` (number; default `1000`; 20 to 20000)
  - `resonance` (slider; default `0.5`; 0 to 1)
  - `drive` (slider; default `0`; 0 to 2)
- Tips:
  - Use the bandpass output for vocal or instrument isolation in a specific frequency range.
  - Increase drive for warm saturation before the filter stage.
  - Modulate the cutoff input with an LFO or envelope for evolving timbral movement.

### `synth` (Synth)

The easy synthesizer. Pick an instrument and play it from a Keyboard, MIDI, a sequencer or any note source: Gate holds a note while high, Trigger plays a short one. Sine, Moog Bass, Warm Pad and Pluck follow the envelope and filter knobs; the rest (electric piano, organ, guitar, harp, cello, flute, brass, mallets, bell, choir, leads) are modelled bellows instruments, shaded by Tone, Attack, Release, Length and Vibrato dials (whichever the instrument responds to; centred = as designed). Wire Audio to an Audio Output to hear it. For every engine and parameter, use Bellows Instrument.

- Inputs:
  - `note` number
  - `velocity` number
  - `gate` boolean
  - `trigger` trigger
- Outputs:
  - `audio` audio
- Controls:
  - `instrument` (select; default `sine`; one of `sine` (Sine), `moog` (Moog Bass), `pad` (Warm Pad), `pluck` (Pluck), `piano` (Electric Piano), `organ` (Organ), `guitar` (Nylon Guitar), `harp` (Harp), `strings` (Cello), `flute` (Flute), `brass` (Brass), `marimba` (Marimba), `kalimba` (Kalimba), `bell` (FM Bell), `choir` (Choir), `lead` (Analog Lead), and 2 more (see the control in the app))
  - `volume` (number; default `-6`; -60 to 6)
  - `attack` (number; default `0.01`; 0.001 to 4)
  - `decay` (number; default `0.2`; 0.001 to 4)
  - `sustain` (number; default `0.7`; 0 to 1)
  - `release` (number; default `0.4`; 0.001 to 8)
  - `cutoff` (number; default `2000`; 20 to 20000)
  - `resonance` (number; default `1`; 0.1 to 30)
  - `filterEnv` (number; default `0.5`; 0 to 1)
  - `brightness` (number; default `0.5`; 0 to 1)
  - `damping` (number; default `0.5`; 0 to 1)
  - `detune` (number; default `10`; 0 to 50)
  - `m_tone` (slider; default `0`; -1 to 1): Shades the preset: 0 is the instrument as voiced.
  - `m_attack` (slider; default `0`; -1 to 1)
  - `m_release` (slider; default `0`; -1 to 1)
  - `m_length` (slider; default `0`; -1 to 1)
  - `m_vibrato` (slider; default `0`; 0 to 1): Bowed strings and voices.
- Tips:
  - Changing notes while the gate stays high glides the voice to the new note, so legato playing never leaves a note hanging.
  - Moog Bass: lower Cutoff and raise Resonance and Filter Env for acid squelch.
  - Add Bellows Reverb between Synth and Audio Output for space.

### `wavetable` (Wavetable)

A wavetable oscillator that lets you select from preset waveforms or draw a custom waveshape. The drawn waveform is stored as a wavetable and played back at the specified frequency, giving you full control over the harmonic content.

- Inputs:
  - `frequency` number
- Outputs:
  - `audio` audio
- Controls:
  - `waveform` (data; default *(64 items)*)
  - `frequency` (number; default `440`; 20 to 2000)
  - `volume` (slider; default `0.5`; 0 to 1)
  - `preset` (select; default `sine`; one of `sine`, `square`, `sawtooth`, `triangle`, `custom`)
- Tips:
  - Select the custom preset and draw directly on the waveform display to create unique timbres.
  - Start from a preset waveform and modify it slightly for variations on familiar sounds.
  - Modulate the frequency input with an LFO for vibrato or with a MIDI source for melodic play.

## Visual nodes (`visual`)

### `analyze-image` (Analyze Image)

Shrinks its source to a 64 × 64 summary on the GPU and reads it back without holding up the frame, giving the average colour, average brightness and where the brightest spot is. Values lag the image by a frame or two.

- Inputs:
  - `source` texture
- Outputs:
  - `color` array: [r, g, b], each 0–1
  - `brightness` number: Average brightness, 0–1
  - `brightestX` number: 0–1 from the left
  - `brightestY` number: 0–1 from the bottom, like shader positions
- Tips:
  - Wire Brightness into an audio gain or a light, so the room reacts to the picture.
  - Brightest X/Y follow a torch or phone light in a webcam: feed them to Shape Texture position.

### `blend` (Blend)

Combines two texture inputs into a single output using a selectable blend mode and a mix slider: normal (a crossfade), add, multiply, screen, overlay, difference, subtract, lighten, darken, soft and hard light, colour dodge and burn, and over, which lays B on top of A wherever B is opaque (a Live2D character, a cut-out or a 3D render with a transparent background over a backdrop). This is the standard way to layer visuals together; to switch between sources instead, use Select.

- Inputs:
  - `a` texture
  - `b` texture
  - `mix` number
- Outputs:
  - `texture` texture
- Controls:
  - `mix` (slider; default `0.5`; 0 to 1)
  - `mode` (select; default `normal`; one of `normal`, `add`, `multiply`, `screen`, `overlay`, `difference`, `subtract`, `lighten`, `darken`, `soft-light`, `hard-light`, `color-dodge`, `color-burn`, `over`)
- Tips:
  - Animate the mix value with an LFO to crossfade between two sources rhythmically.
  - Add mode is useful for combining bright elements on dark backgrounds without washing out the image.
  - Difference of a live feed and a Frame Delay of it lights up only what moved.

### `blob-track` (Blob Tracker)

The blob-tracking look from TouchDesigner and glitch-art edits: small boxes snap onto whatever moves, each tagged with an id and its coordinates, joined by thin lines like a network graph. Motion mode compares each frame with the last; Bright and Dark track light or shadow instead. The blobs also come out as data (count, activity, the biggest blob's position and a trigger on each new blob), so movement can drive sound.

Also listed under `opencv` in the palette.

- Inputs:
  - `source` texture
  - `sensitivity` number
- Outputs:
  - `texture` texture
  - `blobs` data
  - `count` number
  - `activity` number
  - `x` number
  - `y` number
  - `onset` trigger
- Controls:
  - `mode` (select; default `motion`; one of `motion` (Motion (what changed)), `bright` (Bright areas), `dark` (Dark areas))
  - `sensitivity` (slider; default `0.6`; 0 to 1)
  - `maxBlobs` (number; default `24`; 1 to 64)
  - `minSize` (number; default `2`; 1 to 40)
  - `style` (select; default `outline`; one of `outline` (Outline), `corners` (Corner brackets), `invert` (Invert inside), `fill` (Tinted fill))
  - `links` (select; default `nearest`; one of `nearest` (To nearest neighbours), `chain` (Chain (by id)), `all` (Everything to everything), `none` (None))
  - `labels` (select; default `coords`; one of `coords` (Id + coordinates), `id` (Id only), `none` (None))
  - `color` (color; default `#ffffff`)
  - `lineWidth` (slider; default `1`; 0.5 to 4)
  - `showSource` (toggle; default `true`)
- Tips:
  - Wire a Webcam texture into Source and Texture into a Main Output for the classic look.
  - Invert inside and Everything to everything give the busiest, most glitchy result.
  - Activity (0–1) is how much of the frame is moving: map it to a filter, a volume or a shader.
  - New Blob fires when something starts moving: wire it to an instrument trigger to play the room.

### `blur` (Blur)

Applies a Gaussian blur to the input texture. The radius controls how far the blur spreads, and the passes control determines quality. More passes produce a smoother result at the cost of performance.

- Inputs:
  - `texture` texture
  - `radius` number
- Outputs:
  - `texture` texture
- Controls:
  - `radius` (slider; default `5`; 0 to 50)
  - `passes` (number; default `2`; 1 to 10)
- Tips:
  - Keep passes at 2 or 3 for a good balance between quality and speed; going above 5 rarely looks different.
  - Animate the radius with an LFO for a pulsing depth-of-field effect.
  - Use a small blur radius as a noise reduction step before feeding into edge detection or color correction.

### `color` (Color)

Creates an RGBA color value from individual channel sliders or numeric inputs. Outputs both the combined color object and separate R, G, B, A channel values. Useful as a color source for shaders and visual effects.

- Inputs:
  - `r` number
  - `g` number
  - `b` number
  - `a` number
- Outputs:
  - `color` data
  - `r` number
  - `g` number
  - `b` number
  - `a` number
- Controls:
  - `r` (slider; default `1`; 0 to 1)
  - `g` (slider; default `1`; 0 to 1)
  - `b` (slider; default `1`; 0 to 1)
  - `a` (slider; default `1`; 0 to 1)
- Tips:
  - Connect LFO nodes to individual channels to create animated color cycling without writing shader code.
  - Use the separate channel outputs to feed different parts of a flow with the same base color values.
  - Set alpha below 1.0 when using this as a tint layer through a blend node in normal mode.

### `color-correction` (Color Correction)

Adjusts brightness, contrast, saturation, hue, and gamma of an input texture. All parameters can be driven by external inputs, making it easy to animate color grading in real time.

- Inputs:
  - `texture` texture
  - `brightness` number
  - `contrast` number
  - `saturation` number
  - `hue` number
  - `gamma` number
- Outputs:
  - `texture` texture
- Controls:
  - `brightness` (slider; default `0`; -1 to 1)
  - `contrast` (slider; default `1`; 0 to 3)
  - `saturation` (slider; default `1`; 0 to 3)
  - `hue` (slider; default `0`; -180 to 180)
  - `gamma` (slider; default `1`; 0.1 to 3)
- Tips:
  - Drive the hue input with an LFO for a continuously shifting palette. The wired input is in turns (1 = a full trip around the color wheel), so an LFO swinging ±1 sweeps every hue; the slider is in degrees.
  - Set saturation to 0 to convert any texture to grayscale before further processing.
  - Small gamma adjustments (0.8 to 1.2) can significantly improve perceived contrast without clipping highlights.

### `color-ramp` (Color Ramp)

Maps a 0–1 input to a colour by sampling a gradient palette — the colour equivalent of Map Range. Pick a built-in colormap (viridis, rainbow, heat, fire, ice, cool, grayscale), or choose "custom" to interpolate between the Color A and Color B inputs. Outputs an [r,g,b,a] colour plus separate channels.

- Inputs:
  - `t` number
  - `colorA` data
  - `colorB` data
- Outputs:
  - `color` data
  - `r` number
  - `g` number
  - `b` number
- Controls:
  - `preset` (select; default `viridis`; one of `viridis`, `rainbow`, `heat`, `fire`, `ice`, `cool`, `grayscale`, `custom`)
  - `reverse` (toggle; default `false`)
- Tips:
  - Drive T with an LFO, Noise, or audio level to cycle colours in time with your flow.
  - Feed the colour output straight into a Shader uniform or a Color Correction tint.
  - Use "custom" with two Color nodes for a simple two-stop brand-colour gradient.
  - Enable Reverse to flip the palette direction.

### `displacement` (Displacement)

Warps the input texture by using a second texture as a displacement map. The brightness values of the displacement map shift pixel positions in the source. Strength controls how far pixels are moved, and channel selects which map channels drive the displacement axes.

- Inputs:
  - `texture` texture
  - `displacement` texture
  - `strength` number
- Outputs:
  - `texture` texture
- Controls:
  - `strength` (slider; default `0.1`; 0 to 1)
  - `channel` (select; default `rg`; one of `r`, `rg`, `rgb`)
- Tips:
  - Feed a noise shader into the displacement map input for organic, fluid-like distortion.
  - Animate the strength value with an LFO to pulse the distortion in and out.
  - The rg channel mode gives independent horizontal and vertical displacement; use r for horizontal only. rgb works like rg but the blue channel scales the amount per pixel.

### `emulator` (Emulator)

Runs a retro game ROM in the browser with EmulatorJS (libretro cores). Upload a ROM in the editor (stored in IndexedDB), pick a system (or auto-detect from the file), and Load. The emulator canvas is exposed as a Video texture and its sound as an Audio output, so you can route them through other nodes. It shows one controller inlet per player the core supports — feed them with the Gamepad node or a CLASP receive carrying a ControllerState. Resize the node to resize the emulator. Only one emulator can run at a time.

Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `start` trigger
  - `stop` trigger
  - `reset` trigger
  - `controller0` data
  - `controller1` data
  - `controller2` data
  - `controller3` data
- Outputs:
  - `texture` texture
  - `audio` audio
  - `running` boolean
  - `system` string
- Controls:
  - `rom` (asset-picker; default —)
  - `core` (select; default `auto`; one of `auto` (Auto-detect from file), `nes` (NES), `snes` (SNES), `n64` (N64), `gb` (Game Boy), `gbc` (Game Boy Color), `gba` (GBA), `genesis` (Genesis), `sms` (Master System), `psx` (PlayStation), `pce` (PC Engine), `atari2600` (Atari 2600))
  - `volume` (number; default `0.5`; 0 to 1)
  - `pathToData` (text; default `https://cdn.emulatorjs.org/4.2.3/data/`)
- Tips:
  - Upload a ROM via the ROM picker, then press Load.
  - Wire a Gamepad → Player 1, and Video → Main Output, Audio → Audio Output.
  - A CLASP receive whose value is a ControllerState can drive a remote player.
  - Drag the bottom-right corner to resize the emulator.

### `feedback` (Feedback FX)

Feeds the output back into itself: each frame, the last frame is zoomed, rotated, shifted, hue-shifted and faded by Amount, then mixed under the source. Moving sources leave trails; a little zoom makes tunnels.

- Inputs:
  - `source` texture
  - `reset` trigger: Clear the trail
  - `u_amount` number
  - `u_zoom` number
  - `u_rotate` number
  - `u_offset_x` number
  - `u_offset_y` number
  - `u_hue` number
  - `u_blur` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_amount` (slider; default `0.9`; 0 to 1)
  - `u_zoom` (slider; default `1.01`; 0.8 to 1.2)
  - `u_rotate` (slider; default `0`; -10 to 10)
  - `u_offset_x` (slider; default `0`; -0.05 to 0.05)
  - `u_offset_y` (slider; default `0`; -0.05 to 0.05)
  - `u_hue` (slider; default `0`; -30 to 30)
  - `u_blur` (slider; default `0`; 0 to 4)
  - `u_mode` (select; default `lighten`; one of `lighten` (Lighten (trails)), `add` (Add (glow)), `over` (Over (source on top)))
- Tips:
  - Amount near 1 gives long trails; around 0.8 they fade fast. Above 1.0 zoom pulls the trail outward, below pulls it in.
  - Small Rotate plus Zoom makes a spiral tunnel; Hue Shift cycles the colours as the trail ages.
  - Wire an LFO or audio level into Zoom or Rotate, and a trigger into Reset to clear it on a beat.

### `frame-delay` (Frame Delay)

Keeps the last frames of its source and shows the one from the chosen number of frames ago. Mix it with the live source in Blend for echoes, or difference them to see motion.

- Inputs:
  - `source` texture
  - `frames` number
- Outputs:
  - `texture` texture
  - `delay` number: The delay actually used, in frames (capped by memory)
- Controls:
  - `frames` (number; default `30`; 1 to 600): How far back to show; at 60 fps, 60 frames is one second
  - `resolution` (select; default `half`; one of `full` (Full), `half` (Half), `quarter` (Quarter)): Lower resolution holds more frames in the same memory
- Tips:
  - Delay is capped by GPU memory (256 MB): the Delay output shows the delay actually used. Half or Quarter resolution holds four or sixteen times more frames.
  - Blend the delayed and live feeds in Difference mode to light up only what moved.

### `gradient-texture` (Gradient Texture)

Fills the frame with a linear gradient from Color 1 to Color 2, turned by Angle. A quick background, or a mask to fade between two images with Blend.

- Inputs:
  - `u_angle` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_color1` (color; default `[1,0,0.5]`)
  - `u_color2` (color; default `[0,0.5,1]`)
  - `u_angle` (slider; default `0`; 0 to 6.28)
  - `width` (number; default `1280`; 16 to 4096): Output width in pixels
  - `height` (number; default `720`; 16 to 4096): Output height in pixels
- Tips:
  - Wire a Time node through Wrap into Angle for a slowly turning gradient.
  - Use it as the B input of Blend in Multiply mode to darken one side of an image.

### `image-fx-chroma-key` (Chroma Key FX)

Removes a key color (green by default) by making matching pixels transparent, so the source can be composited over another layer with a Blend node. Similarity widens the keyed range, Smoothness softens the matte edge, and Spill Removal kills colored fringing.

- Inputs:
  - `source` texture
  - `u_similarity` number
  - `u_smoothness` number
  - `u_spill` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_key_color` (color; default `#00ff00`)
  - `u_similarity` (slider; default `0.4`; 0 to 1)
  - `u_smoothness` (slider; default `0.1`; 0 to 0.5)
  - `u_spill` (slider; default `0.1`; 0 to 1)
- Tips:
  - Set Key Color by sampling your actual backdrop, then raise Similarity until it clears.
  - Feed the keyed output and a background into a Blend node to composite.

### `image-fx-color-map` (Color Map FX)

Looks up each pixel's brightness in a list of colours: dark pixels take the first colour, bright ones the last. Pick one of Color Ramp's palettes or Custom to edit your own gradient. Repeat and Offset cycle through the colours for psychedelic banding.

- Inputs:
  - `source` texture
  - `u_offset` number
  - `u_repeat` number
  - `u_mix` number
- Outputs:
  - `texture` texture
- Controls:
  - `palette` (select; default `viridis`; one of `viridis` (Viridis), `rainbow` (Rainbow), `heat` (Heat), `fire` (Fire), `ice` (Ice), `cool` (Cool), `grayscale` (Grayscale), `custom` (Custom gradient)): A Color Ramp palette, or Custom to edit the colours
  - `u_colors` (gradient; default *(5 items)*; used when palette = custom)
  - `u_offset` (slider; default `0`; 0 to 1)
  - `u_repeat` (slider; default `1`; 1 to 8)
  - `u_mix` (slider; default `1`; 0 to 1)
- Tips:
  - Fire or Heat on a webcam gives a thermal-camera look; two colours make a duotone.
  - Animate Offset with a Time node to make the colours flow through the image.
  - Mix below 1 tints the original instead of replacing it.

### `image-fx-crop` (Crop FX)

Cuts each edge in by a fraction of the frame. Fill stretches what is left to the full frame; In place keeps it where it was and clears the rest, ready to layer with Blend.

- Inputs:
  - `source` texture
  - `u_left` number
  - `u_right` number
  - `u_top` number
  - `u_bottom` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_left` (slider; default `0.1`; 0 to 0.49)
  - `u_right` (slider; default `0.1`; 0 to 0.49)
  - `u_top` (slider; default `0.1`; 0 to 0.49)
  - `u_bottom` (slider; default `0.1`; 0 to 0.49)
  - `u_mode` (select; default `fill`; one of `fill` (Fill the frame), `inplace` (In place (rest clear)))
- Tips:
  - Animate Left and Right together with an LFO for a letterbox that breathes.
  - Use In place with Blend to cut a window in one image over another.

### `image-fx-crt` (CRT FX)

Bends the image as if on curved glass, darkens alternate lines, adds the red-green-blue stripes of a tube's aperture mask and darkens the corners. Each part has its own amount.

- Inputs:
  - `source` texture
  - `u_curvature` number
  - `u_scanlines` number
  - `u_mask` number
  - `u_vignette` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_curvature` (slider; default `0.15`; 0 to 0.5)
  - `u_scanlines` (slider; default `0.4`; 0 to 1)
  - `u_mask` (slider; default `0.3`; 0 to 1)
  - `u_vignette` (slider; default `0.4`; 0 to 1)
- Tips:
  - Pair with Glow FX for the bloom of a real tube.
  - For scanlines alone, Scanlines FX is lighter.

### `image-fx-dither` (Dither FX)

Applies a 4×4 ordered (Bayer) dither pattern while quantizing colors, for a classic 1-bit / GameBoy / newsprint look. Levels sets the palette depth; Pixel Scale enlarges the dither cells.

- Inputs:
  - `source` texture
  - `u_levels` number
  - `u_scale` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_levels` (slider; default `3`; 2 to 8)
  - `u_scale` (slider; default `1`; 1 to 8)
- Tips:
  - Levels = 2 gives a stark 1-bit look; raise it for more tonal range.
  - Increase Pixel Scale for a chunkier, more visible dither grid.

### `image-fx-edges` (Edges FX)

Detects edges with a Sobel filter on the GPU and shows them as white lines on black. Threshold sets how strong an edge must be to show. It is the Edge Detection shader preset as a node; CV Canny gives thinner, cleaner lines through OpenCV.

- Inputs:
  - `source` texture
  - `u_threshold` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_threshold` (slider; default `0.1`; 0 to 1)
- Tips:
  - Blend the edges over the original in Screen mode for a comic look.
  - Lower Threshold for more detail, raise it to keep only bold outlines.

### `image-fx-emboss` (Emboss FX)

Shades the image as if its brightness were height, lit from Light angle: edges facing the light brighten, those facing away darken, and flat areas turn mid grey. Colour blends the source colour back in.

- Inputs:
  - `source` texture
  - `u_strength` number
  - `u_angle` number
  - `u_size` number
  - `u_color_mix` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_strength` (slider; default `2`; 0 to 10)
  - `u_angle` (slider; default `135`; 0 to 360)
  - `u_size` (slider; default `1`; 0.5 to 6)
  - `u_color_mix` (slider; default `0`; 0 to 1)
- Tips:
  - Rotate the light with an LFO for a slowly turning relief.
  - Raise Size for broad, soft relief; keep it at 1 for crisp engraved lines.

### `image-fx-film-grain` (Film Grain FX)

Adds fresh random grain 24 times a second, with an optional gentle brightness flicker. Grain size sets how coarse it is; Mono grain keeps it grey instead of coloured.

- Inputs:
  - `source` texture
  - `u_amount` number
  - `u_size` number
  - `u_flicker` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_amount` (slider; default `0.12`; 0 to 0.6)
  - `u_size` (slider; default `1.5`; 1 to 6)
  - `u_flicker` (slider; default `0.03`; 0 to 0.3)
  - `u_mono` (toggle; default `true`)
- Tips:
  - A small Amount (0.05–0.1) takes the clean digital edge off generated visuals.
  - Coarse coloured grain with flicker reads as old VHS.

### `image-fx-glitch` (Glitch FX)

Applies a GPU glitch effect to the source texture: random block offsets, scanline jumps, and RGB split that re-roll over time. Runs every frame on the GPU.

- Inputs:
  - `source` texture
  - `u_intensity` number
  - `u_speed` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_intensity` (slider; default `0.5`; 0 to 1)
  - `u_speed` (slider; default `5`; 0 to 20)
- Tips:
  - Drive Intensity from an audio or LFO node for beat-reactive glitching.
  - Keep Speed low for sparse, punctuated glitches; raise it for constant chaos.

### `image-fx-glow` (Glow FX)

Takes the parts brighter than Threshold, blurs them at half resolution, and adds them back on top, so highlights bloom. Radius sets the halo size and Intensity how strong it is.

- Inputs:
  - `source` texture
  - `u_threshold` number
  - `u_radius` number
  - `u_intensity` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_threshold` (slider; default `0.6`; 0 to 1)
  - `u_radius` (slider; default `8`; 0 to 32)
  - `u_intensity` (slider; default `1.2`; 0 to 4)
- Tips:
  - Lower Threshold until only the lights you want are glowing, then raise Intensity.
  - Wire an audio level into Intensity for a glow that pumps with the music.

### `image-fx-kaleidoscope` (Kaleidoscope FX)

Reflects the source into radial mirror segments for a kaleidoscope effect. Segments sets how many mirror wedges; Rotation spins the pattern.

- Inputs:
  - `source` texture
  - `u_segments` number
  - `u_rotation` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_segments` (slider; default `6`; 2 to 16)
  - `u_rotation` (slider; default `0`; 0 to 6.28)
- Tips:
  - Connect a Time node to Rotation for a continuously turning kaleidoscope.
  - Feed a moving source (webcam, shader) for the most striking results.

### `image-fx-lens` (Lens FX)

Distorts the image radially. A positive Amount bulges it like a fisheye (barrel); a negative one pinches it (pincushion). Zoom crops back in to hide the edges.

- Inputs:
  - `source` texture
  - `u_amount` number
  - `u_zoom` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_amount` (slider; default `0.4`; -1 to 1)
  - `u_zoom` (slider; default `1`; 0.5 to 2)
- Tips:
  - A small negative Amount undoes the barrel of a wide webcam lens.
  - Wire an audio level into Amount for a bass-driven bulge.

### `image-fx-levels` (Levels FX)

Remaps brightness: anything below In black becomes black, above In white becomes white, Gamma bends the middle, and Out black/white set the final range. Setting Out black above Out white inverts the image.

- Inputs:
  - `source` texture
  - `u_in_black` number
  - `u_in_white` number
  - `u_gamma` number
  - `u_out_black` number
  - `u_out_white` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_in_black` (slider; default `0`; 0 to 1)
  - `u_in_white` (slider; default `1`; 0 to 1)
  - `u_gamma` (slider; default `1`; 0.1 to 5)
  - `u_out_black` (slider; default `0`; 0 to 1)
  - `u_out_white` (slider; default `1`; 0 to 1)
- Tips:
  - Pull In black up and In white down to add punch to a flat webcam.
  - Out black 1, Out white 0 is an invert; set Gamma below 1 to lift the shadows.

### `image-fx-luma-key` (Luma Key FX)

Keys out by brightness: pixels darker than Threshold become transparent (or brighter ones, with Key out bright). Softness feathers the edge. Layer the result over another image with Blend.

- Inputs:
  - `source` texture
  - `u_threshold` number
  - `u_softness` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_threshold` (slider; default `0.2`; 0 to 1)
  - `u_softness` (slider; default `0.1`; 0 to 0.5)
  - `u_invert` (toggle; default `false`)
- Tips:
  - Key the black background off a shader so only its shapes sit over the webcam.
  - For a green screen use Chroma Key FX instead.

### `image-fx-lut` (LUT FX)

Colour grades an image or video through a 3D lookup table, the format colourists, editors and camera makers share as .cube files. Pick a built-in look (teal and orange, warm, cool, film, black and white, sepia) or a .cube file from your library or the web. Mix blends between the original and the graded picture.

- Inputs:
  - `source` texture
  - `u_mix` number
  - `url` string: A .cube file on the web; overrides the file
- Outputs:
  - `texture` texture
- Controls:
  - `look` (select; default `teal-orange`; one of `teal-orange` (Teal and orange), `warm` (Warm), `cool` (Cool), `film` (Film (soft contrast, muted)), `mono` (Black and white), `sepia` (Sepia), `identity` (None (identity)), `file` (A .cube file…))
  - `file` (asset-picker; default —; used when look = file)
  - `url` (text; default `""`; used when look = file)
  - `u_mix` (slider; default `1`; 0 to 1)
- Tips:
  - Camera makers publish LUTs that turn their log footage into normal colour: load one for a webcam or a log recording.
  - Mix below 1 gives a subtler grade; animate it for a look that fades in.
  - Chain it after Color Correction: fix exposure first, then grade.

### `image-fx-mirror` (Mirror FX)

Keeps one half (left, right, top or bottom) and mirrors it onto the other, for instant symmetry; Top-left quarter mirrors one corner onto all four.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
- Controls:
  - `u_mode` (select; default `left`; one of `left` (Left half), `right` (Right half), `top` (Top half), `bottom` (Bottom half), `quad` (Top-left quarter))
- Tips:
  - Mirror a webcam left half for a symmetric face.
  - For more than four mirrors, use Kaleidoscope FX.

### `image-fx-normal-map` (Normal Map FX)

Treats brightness as height and outputs the surface direction at each pixel as colour (a tangent-space normal map), the purple-blue image 3D materials use to fake bumps. Strength sets how steep the bumps are.

- Inputs:
  - `source` texture
  - `u_strength` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_strength` (slider; default `3`; 0 to 20)
  - `u_flip_y` (toggle; default `false`)
- Tips:
  - Feed a noise texture in and wire the output to a 3D material's normal map for a bumpy surface.
  - Turn on Flip green if the bumps look inverted in an engine that uses the DirectX convention.

### `image-fx-painterly` (Painterly FX)

A Kuwahara filter: around each pixel it averages four small squares and keeps the flattest one, so smooth areas turn into flat patches while edges stay crisp, like oil paint. Brush size sets the patch size.

- Inputs:
  - `source` texture
  - `u_radius` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_radius` (slider; default `3`; 1 to 5)
- Tips:
  - Brush size 2–3 keeps faces readable; 5 is very abstract (and the slowest).
  - Follow it with Edges FX blended on top for an inked cartoon.

### `image-fx-pixel-sort` (Pixel Sort FX)

Sorts pixels along rows (or columns) by brightness, but only those whose brightness is inside the Range, so mid-tones melt into streaks while shadows and highlights hold. Live re-sorts every frame for short streaks on video; Accumulate keeps sorting the same image, so streaks grow until you Reset.

- Inputs:
  - `source` texture
  - `reset` trigger: Start sorting again from the source (Accumulate mode)
  - `u_low` number
  - `u_high` number
  - `steps` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_low` (slider; default `0.25`; 0 to 1)
  - `u_high` (slider; default `0.85`; 0 to 1)
  - `u_direction` (select; default `horizontal`; one of `horizontal` (Horizontal), `vertical` (Vertical))
  - `u_reverse` (toggle; default `false`)
  - `steps` (number; default `24`; 1 to 96): Sort steps each frame: longer streaks cost more
  - `mode` (select; default `live`; one of `live` (Live), `accumulate` (Accumulate)): Live sorts each new frame; Accumulate keeps sorting the last result until Reset
  - `resolution` (select; default `half`; one of `full` (Full), `half` (Half), `quarter` (Quarter)): Lower resolution sorts longer streaks for the same cost
- Tips:
  - Narrow the Range to sort only part of the image; widen it to melt everything.
  - Accumulate on a still image or a paused video makes the classic long pixel-sort streaks.
  - Each step is a full pass on the GPU: raise Steps for longer streaks, or lower Resolution to keep it fast.

### `image-fx-pixelate` (Pixelate FX)

Snaps the image to a coarse grid for a blocky, retro mosaic look. Pixels sets the grid resolution (lower = chunkier).

- Inputs:
  - `source` texture
  - `u_pixels` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_pixels` (slider; default `64`; 4 to 512)
- Tips:
  - Automate Pixels from an audio envelope to "resolve" the image on a beat.
  - Stack with Posterize for a true 8-bit aesthetic.

### `image-fx-posterize` (Posterize FX)

Reduces each color channel to a small number of levels for a flat, screen-printed / poster look. Lower Levels = stronger banding.

- Inputs:
  - `source` texture
  - `u_levels` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_levels` (slider; default `4`; 2 to 16)
- Tips:
  - Combine with Pixelate for a true lo-fi 8-bit aesthetic.
  - Posterizing after a Blur gives clean cel-shaded regions.

### `image-fx-rgb-shift` (RGB Shift FX)

Offsets the red and blue channels in opposite directions for a chromatic-aberration / VHS look. Amount sets the separation distance; Angle sets the direction.

- Inputs:
  - `source` texture
  - `u_amount` number
  - `u_angle` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_amount` (slider; default `0.01`; 0 to 0.1)
  - `u_angle` (slider; default `0`; 0 to 6.28)
- Tips:
  - A small Amount (0.005–0.02) reads as a subtle lens fringe; large values look broken/glitchy.
  - Animate Angle with a Time node for a swirling color split.

### `image-fx-scanlines` (Scanlines FX)

Darkens alternating horizontal lines for a CRT / broadcast look. Lines sets the density, Intensity the contrast, and Scroll rolls the lines up or down.

- Inputs:
  - `source` texture
  - `u_count` number
  - `u_intensity` number
  - `u_speed` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_count` (slider; default `240`; 20 to 800)
  - `u_intensity` (slider; default `0.4`; 0 to 1)
  - `u_speed` (slider; default `0`; -5 to 5)
- Tips:
  - Pair with RGB Shift and Vignette for a full retro-TV chain.
  - A small non-zero Scroll adds subtle life; large values look like a vertical-hold glitch.

### `image-fx-threshold` (Threshold FX)

Turns pixels brighter than Threshold white and the rest black, with Softness blurring the boundary. Keep colour shows the original colours in the bright areas instead of white. It runs on the GPU every frame; use CV Threshold when you need OpenCV's exact methods.

- Inputs:
  - `source` texture
  - `u_threshold` number
  - `u_softness` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_threshold` (slider; default `0.5`; 0 to 1)
  - `u_softness` (slider; default `0.02`; 0 to 0.5)
  - `u_invert` (toggle; default `false`)
  - `u_keep_color` (toggle; default `false`)
- Tips:
  - Feed the result into Blend as a mask, or into Blob Track to find shapes.
  - Wire an LFO into Threshold to sweep a moving contour through the image.

### `image-fx-tile` (Tile FX)

Repeats the source Across × Down times. Mirror tiles flips every other one so the edges meet seamlessly, like a kaleidoscope on a grid.

- Inputs:
  - `source` texture
  - `u_count_x` number
  - `u_count_y` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_count_x` (slider; default `3`; 1 to 16)
  - `u_count_y` (slider; default `3`; 1 to 16)
  - `u_mirror` (toggle; default `false`)
- Tips:
  - Mirror tiles with a moving source makes a seamless wallpaper.
  - Wire a counter into Across for a grid that grows on each beat.

### `image-fx-tilt-shift` (Tilt-Shift FX)

Blurs more the further a pixel is from the Focus height, keeping a Sharp band in the middle. A touch of extra Saturation completes the toy-model look.

- Inputs:
  - `source` texture
  - `u_focus` number
  - `u_width` number
  - `u_blur` number
  - `u_saturation` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_focus` (slider; default `0.5`; 0 to 1)
  - `u_width` (slider; default `0.15`; 0 to 0.5)
  - `u_blur` (slider; default `8`; 0 to 24)
  - `u_saturation` (slider; default `1.2`; 0 to 2)
- Tips:
  - Works best on footage seen from above, like streets or crowds.
  - Animate Focus height slowly to rack focus up and down the frame.

### `image-fx-zoom-blur` (Zoom Blur FX)

Averages samples along lines from Centre outward, so the image streaks away from that point. Strength sets the streak length.

- Inputs:
  - `source` texture
  - `u_strength` number
  - `u_center_x` number
  - `u_center_y` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_strength` (slider; default `0.15`; 0 to 0.6)
  - `u_center_x` (slider; default `0.5`; 0 to 1)
  - `u_center_y` (slider; default `0.5`; 0 to 1)
- Tips:
  - Wire a kick envelope into Strength for a punch on every beat.
  - Move Centre to follow a tracked point, such as a hand from MediaPipe.

### `image-loader` (Image Loader)

Loads a still image from a URL, local file, or the built-in asset library and outputs it as a texture. Also provides the image dimensions and a loading state. Supports reload via trigger input.

- Inputs:
  - `url` string
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `assetId` (asset-picker; default —)
  - `url` (text; default `""`)
  - `crossOrigin` (select; default `anonymous`; one of `anonymous`, `use-credentials`, `none`)
- Tips:
  - Use the reload trigger input to swap images at runtime without rebuilding connections.
  - Set cross-origin to none when loading local files to avoid unnecessary CORS restrictions.
  - The loading output can gate downstream nodes so they only process after the image is ready.

### `noise-texture` (Noise Texture)

Draws animated fractal noise: Scale sets the size of the blobs, Octaves adds finer detail, Speed sets how fast it drifts. Use it as a mask, a displacement map, or a living background.

- Inputs:
  - `u_scale` number
  - `u_speed` number
  - `u_octaves` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_scale` (slider; default `5`; 0.1 to 20)
  - `u_speed` (slider; default `1`; 0 to 5)
  - `u_octaves` (slider; default `4`; 1 to 8)
  - `width` (number; default `1280`; 16 to 4096): Output width in pixels
  - `height` (number; default `720`; 16 to 4096): Output height in pixels
- Tips:
  - Feed it into Displacement or Normal Map FX for organic surfaces.
  - Color Map FX turns the grey noise into fire, ice or any palette.

### `pixel-at` (Pixel At)

Samples one point of its source and outputs its colour and brightness, read back from the GPU without holding up the frame (a frame or two late). Move the point with the X and Y sliders or wire them.

- Inputs:
  - `source` texture
  - `x` number
  - `y` number
- Outputs:
  - `color` array: [r, g, b, a], each 0–1
  - `r` number
  - `g` number
  - `b` number
  - `brightness` number
- Controls:
  - `x` (slider; default `0.5`; 0 to 1): 0–1 from the left
  - `y` (slider; default `0.5`; 0 to 1): 0–1 from the bottom, like shader positions
- Tips:
  - Point it at a spot in a webcam image and wire Brightness to trigger something when a light turns on.
  - Wire Pointer X/Y in to read whatever is under the mouse on the output.

### `shader` (Shader)

Runs custom GLSL fragment shaders with automatic uniform detection. Declared uniforms become input ports so other nodes can feed values into the shader. Includes Shadertoy compatibility mode and a library of built-in presets for common effects and generators.

Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `iChannel0` texture
  - `iChannel1` texture
  - `iChannel2` texture
  - `iChannel3` texture
- Outputs:
  - `texture` texture
- Controls:
  - `preset` (select; default `custom`; one of `custom`, `--- Generators ---`, `gradient`, `noise`, `plasma`, `circles`, `waves`, `voronoi`, `--- Effects ---`, `chromatic-aberration`, `pixelate`, `vignette`, `glitch`, `edge-detect`, `kaleidoscope`, `scanlines`, and 10 more (see the control in the app))
  - `code` (code; default (10-line text; see the app))
  - `vertexCode` (code; default `""`)
  - `shadertoy` (toggle; default `true`)
- Tips:
  - Start with a preset and modify the code to learn how the uniform-to-port system works.
  - Disable Shadertoy mode if you want to write standard WebGL shaders with your own varying setup.
  - iChannel0 to iChannel3 are always available, and iMouse follows a drag on Main Output's preview (Shadertoy's format).
  - Connect a time node to a float uniform for animations that stay in sync with the rest of your flow.

### `shape-texture` (Shape Texture)

Draws one shape: a circle, rectangle, regular polygon or ring, sized, rotated and placed anywhere, with a soft edge. Handy as a mask, a spotlight, or a beat-reactive graphic.

- Inputs:
  - `u_size` number
  - `u_sides` number
  - `u_thickness` number
  - `u_softness` number
  - `u_rotation` number
  - `u_pos_x` number
  - `u_pos_y` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_shape` (select; default `circle`; one of `circle` (Circle), `rectangle` (Rectangle), `polygon` (Polygon), `ring` (Ring))
  - `u_size` (slider; default `0.3`; 0 to 1)
  - `u_sides` (slider; default `6`; 3 to 12; used when u_shape = polygon)
  - `u_thickness` (slider; default `0.05`; 0.005 to 0.5; used when u_shape = ring)
  - `u_softness` (slider; default `0.005`; 0 to 0.2)
  - `u_rotation` (slider; default `0`; 0 to 360)
  - `u_pos_x` (slider; default `0.5`; 0 to 1)
  - `u_pos_y` (slider; default `0.5`; 0 to 1)
  - `u_fill_color` (color; default `[1,1,1]`)
  - `u_bg_color` (color; default `[0,0,0]`)
  - `width` (number; default `1280`; 16 to 4096): Output width in pixels
  - `height` (number; default `720`; 16 to 4096): Output height in pixels
- Tips:
  - Wire a kick envelope into Size for a shape that pulses with the beat.
  - Use it as a mask: Blend two images in Multiply mode with the shape.

### `snapshot` (Snapshot)

Captures and holds a still frame from any texture input. On each trigger pulse it latches the current source frame and keeps emitting it until the next capture. Enable Continuous to pass frames through live. Outputs the held texture, raw image data, and dimensions.

- Inputs:
  - `source` texture
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `imageData` data
  - `width` number
  - `height` number
  - `captured` trigger
- Controls:
  - `continuous` (toggle; default `false`): Capture every frame instead of only on trigger
  - `mirror` (toggle; default `false`)
- Tips:
  - Wire any texture-producing node (shader, webcam, video) into Source and a trigger into Capture.
  - Use the Captured output to chain actions that should run only when a new frame is latched.
  - Continuous mode turns this into a mirror/passthrough; leave it off to freeze on demand.

### `test-pattern` (Test Pattern)

Draws an alignment pattern: a pixel grid, colour bars or concentric circles, always with a centre cross and a border. The moving line shows the chain is updating every frame.

Also listed under `projection` in the palette.

- Inputs:
  - `u_cell` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_pattern` (select; default `grid`; one of `grid` (Grid), `bars` (Color bars), `circles` (Circles))
  - `u_cell` (slider; default `64`; 8 to 512)
  - `u_moving` (toggle; default `true`)
  - `width` (number; default `1280`; 16 to 4096): Output width in pixels
  - `height` (number; default `720`; 16 to 4096): Output height in pixels
- Tips:
  - Send it to an output window to line up a projector before the show.
  - Put it through an effect to see exactly what the effect does to straight lines.

### `text-overlay` (Text Overlay)

Draws text over the Source texture (or over black when unwired). {value} and {value2} in the text are replaced by the Value inputs, so “SCORE {value}” with a Counter wired in becomes a live score. A Subtitle input adds a smaller second line, and Text wired in replaces the Text control.

- Inputs:
  - `source` texture
  - `text` string
  - `value` any
  - `value2` any
  - `subtitle` string
- Outputs:
  - `texture` texture
- Controls:
  - `text` (text; default `SCORE {value}`)
  - `subtitle` (text; default `""`)
  - `position` (select; default `top-left`; one of `top-left`, `top`, `top-right`, `center`, `bottom-left`, `bottom`, `bottom-right`)
  - `size` (number; default `36`; 8 to 300)
  - `font` (select; default `mono`; one of `mono`, `sans`, `serif`)
  - `color` (color; default `#ffffff`)
  - `glow` (color; default `#00e5ff`)
  - `glowAmount` (slider; default `0.6`; 0 to 1)
  - `box` (toggle; default `false`)
  - `decimals` (number; default `0`; 0 to 6)
- Tips:
  - Put it last before Main Output so the text sits on top of everything.
  - Center position with a big size makes a title or GAME OVER screen.
  - Numbers are rounded to Number Decimals.

### `texture-display` (Texture Display)

Renders an input texture directly onto a visible canvas in the node. This is the simplest way to preview any texture output without routing it to the main output. It has no controls and no outputs.

Also listed under `outputs` in the palette.

- Inputs:
  - `texture` texture
- Outputs: none
- Tips:
  - Place one after each major processing step to visually debug your texture pipeline.
  - This node does not pass the texture through, so branch the connection if you also need to continue the chain.
  - Use it alongside the main-output node to compare intermediate results with the final render.

### `tracking-overlay` (Tracking Overlay)

Turns tracking data into the overlay look from hand-tracking and body-tracking videos: a skeleton of thin lines with small square joints, a bracketed box tagged with what it is and where, live fingertip coordinates, and a web of lines between all fingertips. Wire a Webcam texture into Source and the Landmarks output of MediaPipe Hand, Pose or Face into Landmarks; it recognises which one it got. Label and Note print big next to the box, for showing the note a gesture plays.

- Inputs:
  - `source` texture
  - `landmarks` data
  - `landmarks2` data
  - `label` string
  - `note` number
- Outputs:
  - `texture` texture
- Controls:
  - `style` (select; default `tech`; one of `tech` (Tech HUD (lines, squares, read-outs)), `neon` (Neon glow), `dots` (Dots only))
  - `color` (color; default `#ffffff`)
  - `accent` (color; default `#00ffcc`)
  - `showBox` (toggle; default `true`)
  - `showCoords` (toggle; default `true`)
  - `web` (toggle; default `true`)
  - `lineWidth` (slider; default `1.5`; 0.5 to 6)
  - `dim` (slider; default `0.25`; 0 to 1)
  - `strings` (number; default `0`; 0 to 48): Horizontal lines across the video, like harp strings, so you can see where each note is (0 = off).
  - `stringsTop` (slider; default `0.15`; 0 to 1)
  - `stringsBottom` (slider; default `0.85`; 0 to 1)
- Tips:
  - Wire MediaPipe Hand → All Hands into Landmarks to draw both hands and web them together.
  - Use a second tracker (Pose or Face) on Landmarks 2 to layer body and hands.
  - Neon looks best with Dim Video around 0.5; Tech HUD with a white Color and a bright Accent.

### `transform-2d` (Transform 2D)

Applies scale, rotation, and translation transforms to a texture. All parameters accept external inputs so they can be animated. This is the standard way to reposition or resize a texture layer before blending or display.

- Inputs:
  - `texture` texture
  - `scaleX` number
  - `scaleY` number
  - `rotate` number
  - `translateX` number
  - `translateY` number
- Outputs:
  - `texture` texture
- Controls:
  - `scaleX` (slider; default `1`; 0.1 to 5)
  - `scaleY` (slider; default `1`; 0.1 to 5)
  - `rotate` (slider; default `0`; -180 to 180)
  - `translateX` (slider; default `0`; -1 to 1)
  - `translateY` (slider; default `0`; -1 to 1)
- Tips:
  - Drive the rotation input with an LFO for a continuously spinning texture effect.
  - Scale values below 1.0 shrink the texture, revealing the border; combine with blend to composite over a background.
  - Translation values are normalized, so 0.5 moves the texture halfway across the frame.

### `video-player` (Video Player)

Plays a video file from a URL and outputs its frames as a texture. Provides playback controls including play, pause, seek, loop, and playback rate. Also outputs current time, duration, and a normalized progress value.

Also listed under `inputs` in the palette.

- Inputs:
  - `url` string
  - `play` trigger
  - `pause` trigger
  - `seek` number
- Outputs:
  - `texture` texture
  - `video` video
  - `playing` boolean
  - `time` number
  - `duration` number
  - `progress` number
  - `audio` audio: The clip's sound (also plays through LATCH's output, so recordings include it)
- Controls:
  - `url` (text; default `""`)
  - `autoplay` (toggle; default `false`)
  - `loop` (toggle; default `true`)
  - `playbackRate` (number; default `1`; 0.25 to 4)
  - `volume` (slider; default `0.5`; 0 to 1)
- Tips:
  - Use the progress output (0 to 1) with map-range to sync other parameters to the video timeline.
  - Set loop to true and connect a metronome to the seek input to create rhythmic video scrubbing.
  - The video element output can be shared with other nodes that accept raw video for additional processing.

### `webcam-snapshot` (Webcam Snapshot)

Captures a single still frame from the webcam each time it receives a trigger. Unlike the continuous webcam node, this only updates on demand. Outputs the captured texture, raw image data, and dimensions.

- Inputs:
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `imageData` data
  - `width` number
  - `height` number
  - `captured` trigger
- Controls:
  - `device` (select; default `default`)
  - `resolution` (select; default `720p`; one of `480p` (480p (640x480)), `720p` (720p (1280x720)), `1080p` (1080p (1920x1080)))
  - `mirror` (toggle; default `false`)
- Tips:
  - Connect an interval node to the trigger input to capture frames at a controlled rate lower than full video.
  - Use the captured trigger output to chain actions that should happen only after a new frame is taken.
  - The imageData output carries raw pixel data suitable for analysis nodes or the function node.

## OpenCV nodes (`opencv`)

### `cv-background-subtraction` (CV Background Subtraction)

Learns the static background of a feed over time (OpenCV.js MOG2, CPU) and outputs a white-on-black mask of the moving foreground, plus the foreground pixel ratio for reacting to overall motion. Keep the camera still so only moving subjects light up. The subtractor adapts continuously — History sets how fast it forgets.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `foreground` number
  - `loading` boolean
- Controls:
  - `history` (number; default `500`; 1 to 5000)
  - `varThreshold` (slider; default `16`; 1 to 100)
  - `detectShadows` (toggle; default `true`)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Hold the source steady; the model needs a few seconds to learn the background.
  - Lower Sensitivity (varThreshold) to catch subtler motion at the cost of more noise.
  - Drive a gate/envelope from the Foreground output to trigger on movement; pair with CV Morphology to clean the mask.

### `cv-blur` (CV Blur)

Blurs the source frame (OpenCV.js, CPU). Gaussian is a smooth low-pass blur; Median removes salt-and-pepper noise while preserving edges. Kernel size is forced to an odd value.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `mode` (select; default `gaussian`; one of `gaussian` (Gaussian), `median` (Median))
  - `kernel` (slider; default `5`; 1 to 51)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Use Median to clean speckle noise before edge detection.
  - Larger kernels blur more but cost more CPU — raise Frame Interval if needed.

### `cv-canny` (CV Canny Edges)

Runs the Canny edge detector (OpenCV.js, CPU) and outputs a white-on-black edge texture. The low/high thresholds control the hysteresis: lower values find more edges.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `lowThreshold` (slider; default `50`; 0 to 255)
  - `highThreshold` (slider; default `150`; 0 to 255)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Keep the high threshold roughly 2-3x the low threshold for clean edges.
  - Feed a blurred source (CV Blur) first to suppress noise edges.

### `cv-contours` (CV Contours)

Thresholds the source, finds external contours (OpenCV.js, CPU), and draws them over the original frame. Outputs the annotated texture plus a list of contour bounding boxes and areas, filtered by Min Area to drop noise.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `contours` data
  - `count` number
  - `loading` boolean
- Controls:
  - `threshold` (slider; default `127`; 0 to 255)
  - `minArea` (number; default `100`; 0 to 100000)
  - `color` (color; default `#00ff00`)
  - `lineWidth` (slider; default `2`; 1 to 8)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Raise Min Area to ignore small noise blobs.
  - Feed a clean binary mask (CV Threshold + CV Morphology) for the best contours.

### `cv-corners` (CV Corners)

Finds strong corner features (OpenCV.js Shi-Tomasi goodFeaturesToTrack, CPU) and draws a marker on each over the source frame. Outputs the annotated texture plus the corner count. Useful for tracking, motion analysis, or reactive visuals that respond to scene detail.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `count` number
  - `loading` boolean
- Controls:
  - `maxCorners` (slider; default `100`; 1 to 1000)
  - `quality` (slider; default `0.01`; 0.001 to 0.5)
  - `minDistance` (slider; default `10`; 1 to 100)
  - `radius` (slider; default `4`; 1 to 20)
  - `color` (color; default `#ff3030`)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Lower Quality to accept weaker corners (more points); raise it for only the strongest.
  - Increase Min Distance to spread markers out and avoid clusters.
  - Drive visuals from the Count output to react to how much detail/texture is in the scene.

### `cv-grayscale` (CV Grayscale)

Converts the source frame to grayscale using OpenCV.js (WASM, CPU). OpenCV downloads from a CDN on first use. Frame Interval throttles processing to skip frames on heavy feeds.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Raise Frame Interval if a large live feed stutters.

### `cv-morphology` (CV Morphology)

Applies a morphological operation (OpenCV.js, CPU). Erode shrinks bright regions, Dilate grows them, Open removes small specks, Close fills small holes, and Gradient outlines shapes. Best applied to a thresholded/binary mask.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `operation` (select; default `dilate`; one of `erode` (Erode), `dilate` (Dilate), `open` (Open), `close` (Close), `gradient` (Gradient))
  - `kernel` (slider; default `3`; 1 to 31)
  - `iterations` (number; default `1`; 1 to 10)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Open then Close is a common way to clean a binary mask.
  - Pair with CV Threshold to refine a mask before finding contours.

### `cv-optical-flow` (CV Optical Flow)

Computes dense optical flow (OpenCV.js Farneback, CPU) between consecutive frames and renders it as the classic flow field: hue encodes motion direction and brightness encodes speed. Also outputs the mean motion magnitude as a number for triggering on movement.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `motion` number
  - `loading` boolean
- Controls:
  - `winSize` (slider; default `15`; 3 to 51)
  - `levels` (number; default `3`; 1 to 6)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Hold the camera still — only moving regions light up.
  - Larger Window Size smooths the flow but costs more CPU; raise Frame Interval if it stutters.
  - Drive a gate or envelope from the Motion output to react to movement in the scene.

### `cv-threshold` (CV Threshold)

Converts the source to grayscale and binarizes it (OpenCV.js, CPU). Fixed uses a manual cutoff, Otsu picks the cutoff automatically, and Adaptive computes a local threshold per region — best for uneven lighting.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
  - `width` number
  - `height` number
  - `loading` boolean
- Controls:
  - `mode` (select; default `binary`; one of `binary` (Fixed), `otsu` (Otsu (auto)), `adaptive` (Adaptive))
  - `threshold` (slider; default `127`; 0 to 255; used when mode = binary)
  - `blockSize` (number; default `11`; 3 to 99; used when mode = adaptive)
  - `c` (number; default `2`; -20 to 20; used when mode = adaptive)
  - `invert` (toggle; default `false`)
  - `interval` (number; default `2`; 1 to 60)
- Tips:
  - Use Adaptive mode for documents or scenes with uneven lighting.
  - Enable Invert to swap foreground/background for masking.

## Data nodes (`data`)

### `array-contains` (Array Contains)

Checks whether a given value exists in an array. Returns a boolean result and the index where the value was found, or -1 if it was not found.

- Inputs:
  - `array` array
  - `value` any
- Outputs:
  - `result` boolean
  - `index` number
- Controls:
  - `value` (text; default `""`)
- Tips:
  - Index is -1 when the value is not found (and Array Get treats -1 as the LAST element), so gate any Array Get lookup with the Result output.
  - Matching is structural: NaN finds NaN and plain objects/arrays match by content; 1 and "1" are different.
  - Connect the boolean result to a Gate node to conditionally pass data based on membership.

### `array-filter-nulls` (Filter Nulls)

Removes null, undefined, and optionally empty string values from an array. Returns the cleaned array along with a count of how many elements were removed. Useful for sanitizing data before further processing.

- Inputs:
  - `array` array
- Outputs:
  - `result` array
  - `removed` number
- Controls:
  - `removeEmpty` (toggle; default `true`)
  - `removeNaN` (toggle; default `false`)
- Tips:
  - Enable the Remove Empty Strings toggle when working with user input or CSV data.
  - Chain this before Array Length to get an accurate count of meaningful values.

### `array-first-last` (Array First/Last)

Extracts the first and last elements from an array and outputs them individually. Also provides the array length. This is a quick way to peek at the boundaries of a list without indexing manually.

- Inputs:
  - `array` array
- Outputs:
  - `first` any
  - `last` any
  - `length` number
- Tips:
  - Use this after Array Sort to grab the minimum and maximum values in one step.
  - Check the length output to guard against empty arrays before using the element values.

### `array-get` (Array Get)

Retrieves the element at a specific index in an array. Outputs the value and a boolean indicating whether the index was valid. You can set a default value to use when the index is out of bounds.

- Inputs:
  - `array` array
  - `index` number
- Outputs:
  - `value` any
  - `found` boolean
- Controls:
  - `index` (number; default `0`)
  - `default` (text; default `""`)
- Tips:
  - Use negative indices to count from the end of the array.
  - Set a meaningful default value to avoid passing undefined downstream.

### `array-join` (Array Join)

Joins all elements of an array into a single string using a configurable separator. This is the inverse of splitting a string into an array. Useful for building comma-separated lists, paths, or display text from array data.

- Inputs:
  - `array` array
- Outputs:
  - `result` string
- Controls:
  - `separator` (text; default `,`)
- Tips:
  - Type \n in the separator for a newline (\t for a tab) to produce multi-line output.
  - null/undefined elements become empty slots (doubled separators); run Filter Nulls first to drop them.
  - Object and array elements are joined as JSON.

### `array-length` (Array Length)

Returns the number of elements in an array and a boolean indicating whether the array is empty. This is a lightweight way to check the size of any list before processing it.

- Inputs:
  - `array` array
- Outputs:
  - `length` number
  - `isEmpty` boolean
- Tips:
  - Use the isEmpty output with a Gate to skip processing on empty arrays.
  - Combine with Counter to track how array sizes change over time.

### `array-push` (Array Push)

Returns a copy of the input array with one value added at the start or end. It is stateless: every frame it rebuilds the result from the current inputs, so it does not accumulate values over time on its own.

- Inputs:
  - `array` array
  - `value` any
- Outputs:
  - `result` array
- Controls:
  - `position` (select; default `end`; one of `end`, `start`)
- Tips:
  - To accumulate values over time, store the list in a Function node with getState/setState.
  - Chain multiple Array Push nodes together to append several values in sequence.

### `array-range` (Array Range)

Generates an array of sequential numbers from Start up to (but not including) End, spaced by Step. Counts down automatically when End is below Start. Capped at 10,000 elements. Useful for creating index lists, iteration sequences, or evenly spaced numeric data.

- Inputs:
  - `start` number
  - `end` number
  - `step` number
- Outputs:
  - `result` array
- Controls:
  - `start` (number; default `0`)
  - `end` (number; default `10`)
  - `step` (number; default `1`)
- Tips:
  - Use a fractional step value like 0.1 to generate fine-grained numeric sequences.
  - Pair with Array Get and a Counter to step through a generated sequence one element at a time.

### `array-reverse` (Array Reverse)

Reverses the order of elements in an array. The first element becomes the last, and the last becomes the first. This does not modify the original array.

- Inputs:
  - `array` array
- Outputs:
  - `result` array
- Tips:
  - Combine with Array Sort to quickly switch between ascending and descending order.
  - Use after Array Slice to reverse just a portion of the original array.

### `array-slice` (Array Slice)

Extracts a portion of an array from Start (inclusive) to End (exclusive). A negative Start counts from the end. End -1 means through the last element; other negative values count from the end (-2 drops the last two).

- Inputs:
  - `array` array
  - `start` number
  - `end` number
- Outputs:
  - `result` array
- Controls:
  - `start` (number; default `0`)
  - `end` (number; default `-1`)
- Tips:
  - Leave End at -1 to slice from Start through the last element.
  - Wire Start/End (e.g. page * size and page * size + size) to implement pagination.

### `array-sort` (Array Sort)

Sorts the elements of an array in ascending or descending order. Supports auto-detection of type as well as explicit numeric or alphabetic sorting. Returns a new sorted array.

- Inputs:
  - `array` array
- Outputs:
  - `result` array
- Controls:
  - `direction` (select; default `ascending`; one of `ascending`, `descending`)
  - `type` (select; default `auto`; one of `auto`, `numeric`, `alphabetic`, `natural`)
- Tips:
  - Auto sorts numerically when every element is a number (or numeric string), otherwise alphabetically.
  - Use "natural" to order labels like "item2" before "item10".
  - Use "numeric" to force number ordering; non-numeric elements sort last.
  - Chain with Array First/Last to quickly extract the minimum or maximum value.

### `array-unique` (Array Unique)

Removes duplicate values from an array, keeping only the first occurrence of each value. Useful for deduplicating lists of IDs, tags, or any repeated data.

- Inputs:
  - `array` array
- Outputs:
  - `result` array
- Tips:
  - Apply this after Array Push when accumulating values that may repeat.
  - Combine with Array Length to compare the count before and after deduplication.

### `batch` (Batch)

Collects a stream into lists and sends them as it goes: every Items per batch items, and/or every so many milliseconds (whatever has arrived by then). Overlap repeats the last few items in the next batch, for a sliding window over sensor readings or recent notes. Send now forces a batch out.

- Inputs:
  - `item` any
  - `add` trigger: When wired, each trigger adds the current Item; unwired, each change of Item is added
  - `flush` trigger: Send what is pending as a batch
- Outputs:
  - `batch` array: The latest batch (held until the next)
  - `done` trigger: Fires with each batch
  - `pending` number: Items waiting for the next batch
- Controls:
  - `size` (number; default `10`; 0 to …): 0: no size limit (use the time limit or Send now)
  - `interval` (number; default `0`; 0 to …): Also send whatever has arrived this often (0 = off)
  - `overlap` (number; default `0`; 0 to …): Items each batch repeats from the one before: a sliding window
- Tips:
  - Sensor readings with Items per batch 30 and Overlap 29 give a 30-reading window every reading, for averages and gestures.
  - Every (ms) 1000 sends a second's worth of events at a time, to an HTTP request or MQTT.
  - Wire Split's New item into Add to batch a long list into chunks.

### `csv` (CSV)

Reads CSV (spreadsheet text) into rows you can index, filter and map, and writes rows back out as CSV. With a header row, each row is an object keyed by column name (row.score); without, an array. Feed it text from HTTP Request, or paste it into the control. Wire an array of objects into Rows to write to get CSV out.

- Inputs:
  - `text` string: Text to read (from HTTP Request, or pasted into the control)
  - `data` array: An array of objects (or of arrays) to turn into CSV
- Outputs:
  - `rows` array: One object per row (keyed by the header), or one array per row without a header
  - `columns` array: The header's column names
  - `count` number
  - `text` string: Rows to write, as CSV text
  - `error` string
- Controls:
  - `text` (text; default `""`; multi-line)
  - `header` (toggle; default `true`)
  - `typed` (toggle; default `true`): Turn 42 and true into values instead of text
  - `delimiter` (text; default `""`): Empty guesses (comma, tab, semicolon…)
- Tips:
  - Rows into Split steps through a table, one row per frame or per Next trigger.
  - Exported from Excel or Sheets as CSV, a table drops straight in.
  - A tab-separated file guesses the separator by itself; set it if a file confuses it.

### `debounce` (Debounce)

Waits until the input stops changing for the Delay, then outputs it. While the input is still changing the output HOLDS the last settled value (it never goes blank), and Pending is 1. Ideal for handling rapid user input or noisy sensor data.

- Inputs:
  - `value` any
  - `delay` number
- Outputs:
  - `result` any
  - `pending` boolean
- Controls:
  - `delay` (number; default `300`; 0 to …)
- Tips:
  - Set the delay to 300ms or more for text input to avoid excessive downstream updates.
  - Use Throttle instead if you need regular updates at a fixed interval rather than waiting for silence.

### `format-number` (Format Number)

Formats a number as a locale-aware string with support for decimal, percent, and currency styles. You can control the number of decimal places and the currency code. The output is a display-ready string.

- Inputs:
  - `value` number
- Outputs:
  - `result` string
- Controls:
  - `style` (select; default `decimal`; one of `decimal`, `percent`, `currency`)
  - `currency` (text; default `USD`; used when style = currency)
  - `decimals` (number; default `2`; 0 to 20)
  - `locale` (text; default `""`)
- Tips:
  - Set the style to "currency" and specify a currency code like "EUR" or "JPY" for localized money formatting.
  - Use the decimals control to round values for cleaner display output.
  - Percent style expects a 0-1 fraction (0.25 → 25%).
  - Leave Locale blank to use the system locale, or enter a tag like "de-DE" or "ja-JP".

### `html-select` (HTML Select)

Finds elements in a web page's HTML with a CSS selector (the same ones stylesheets use) and gives you their text, or an attribute such as a link's href. The page is only read, never run: its scripts don't execute and nothing in it loads.

- Inputs:
  - `html` string: A page's HTML (from HTTP Request)
  - `selector` string
- Outputs:
  - `first` string
  - `all` array
  - `count` number
  - `error` string: Set when the selector is not valid CSS
- Controls:
  - `selector` (text; default `h1`): Any CSS selector: h2, .price, a[href], #news li
  - `attribute` (text; default `""`): Take this attribute (href, src) instead of the text
- Tips:
  - HTTP Request (as text) into HTML; "h2 a" with attribute href lists the headline links.
  - Many sites block requests from other origins; a site's RSS feed through XML is often easier.
  - All matches into Split steps through them one at a time.

### `join` (Join)

The other half of Split: gathers items back into a list. It finishes a list after Items per list items, or whenever Finish fires (with Items per list at 0, only then), outputs it, and starts gathering the next. Wire a trigger into Add to say exactly when an item arrives, which also counts the same value twice; unwired, it adds the value each time it changes.

- Inputs:
  - `item` any
  - `add` trigger: When wired, each trigger adds the current Item (counts repeats); unwired, each change of Item is added
  - `flush` trigger: Output what has been collected now
  - `reset` trigger: Throw away what has been collected
- Outputs:
  - `array` array: The last finished list (held until the next)
  - `done` trigger: Fires when a list is finished
  - `collected` number: Items gathered towards the next list
- Controls:
  - `count` (number; default `0`; 0 to …): 0 collects until Finish fires
- Tips:
  - Split's New item into Add and Done into Finish rebuilds a list after processing each item.
  - Items per list 4 with a sensor in Item and a Metronome in Add samples four readings at a time.
  - Reset throws away a half-gathered list.

### `json-parse` (JSON Parse)

Parses a JSON string into a structured object. Optionally extracts a nested value using a dot-notation path. If parsing fails, the error output provides the reason.

- Inputs:
  - `input` string
- Outputs:
  - `output` any
  - `error` string
  - `found` boolean
- Controls:
  - `path` (text; default `""`)
- Tips:
  - Use the path field to drill into deeply nested responses without needing separate Object Get nodes.
  - Connect the error output to a Monitor node to debug malformed JSON from external sources.
  - Found is 0 when the Path does not resolve, so a missing key is distinguishable from a null value.

### `json-stringify` (JSON Stringify)

Converts a JavaScript object into a JSON string. Supports pretty-printed output with indentation for readability. Useful for preparing data to send over HTTP, WebSocket, or MQTT connections.

- Inputs:
  - `input` any
- Outputs:
  - `output` string
- Controls:
  - `pretty` (toggle; default `false`)
- Tips:
  - Enable pretty print when sending output to a Monitor or Console for easier debugging.
  - Pair with HTTP Request to serialize request bodies as JSON.

### `object-create` (Object Create)

Builds a new object from up to three key/value pairs. Type each key in its control (or wire a string into the key input); each value can be any type. Pairs with an empty key or no value are omitted.

- Inputs:
  - `key1` string
  - `value1` any
  - `key2` string
  - `value2` any
  - `key3` string
  - `value3` any
- Outputs:
  - `result` data
- Controls:
  - `key1` (text; default `""`)
  - `key2` (text; default `""`)
  - `key3` (text; default `""`)
- Tips:
  - Leave a key empty to skip that pair and create objects with fewer properties.
  - Chain with Object Merge to combine the result with an existing object.

### `object-entries` (Object Entries)

Converts an object into an array of [key, value] pairs. Also outputs the total count of entries. This is useful for iterating over object properties or transforming objects into tabular data.

- Inputs:
  - `object` data
- Outputs:
  - `entries` array
  - `count` number
- Tips:
  - Use Array Get on the entries output to access specific key/value pairs by position.
  - Combine with Array Length to verify the number of properties before processing.

### `object-get` (Object Get)

Reads a value from an object using a dot-notation path such as "data.items[0].name". Returns the value and a boolean indicating whether the path resolved successfully. A default value can be specified for missing paths.

- Inputs:
  - `object` data
  - `path` string
- Outputs:
  - `value` any
  - `found` boolean
- Controls:
  - `defaultPath` (text; default `""`)
  - `default` (text; default `""`)
- Tips:
  - Use bracket notation in the path to access array indices, like "items[2].id".
  - Check the found output before using the value to handle missing data gracefully.
  - Default is parsed as JSON when possible (5 → number, true → boolean), otherwise used as text.

### `object-has` (Object Has)

Checks whether an object contains a property at a given dot-notation path. Returns true if the path exists, false otherwise. Useful for validating data shape before accessing values.

- Inputs:
  - `object` data
  - `path` string
- Outputs:
  - `result` boolean
- Controls:
  - `defaultPath` (text; default `""`)
- Tips:
  - Use this before Object Get to avoid passing undefined into downstream nodes.
  - Connect the result to a Gate to conditionally route data based on property existence.

### `object-keys` (Object Keys)

Extracts all property names from an object and returns them as an array of strings. Also outputs the total number of keys. Useful for inspecting object structure or iterating over properties.

- Inputs:
  - `object` data
- Outputs:
  - `keys` array
  - `count` number
- Tips:
  - Feed the keys array into Array Contains to check for a specific property by name.
  - Use the count output to detect empty objects without inspecting individual keys.

### `object-merge` (Object Merge)

Performs a shallow merge of two objects, with properties from object B overriding those in object A when keys collide. Returns a new merged object. This is equivalent to a JavaScript spread operation.

- Inputs:
  - `a` data
  - `b` data
- Outputs:
  - `result` data
- Tips:
  - Use Object Create to build partial objects, then merge them together.
  - Chain multiple Object Merge nodes to combine more than two objects.

### `object-set` (Object Set)

Sets a property on an object at a given dot-notation path and returns a new object with the change applied. The original object is not mutated. Intermediate path segments are created automatically if they do not exist.

- Inputs:
  - `object` data
  - `path` string
  - `value` any
- Outputs:
  - `result` data
- Controls:
  - `defaultPath` (text; default `""`)
- Tips:
  - Use dot-notation paths like "user.settings.theme" to set deeply nested values in one step.
  - Chain with Object Get to read, modify, and write back a single property.

### `object-values` (Object Values)

Extracts all property values from an object and returns them as an array. Also outputs the total count of values. Useful when you need the data from an object without its keys.

- Inputs:
  - `object` data
- Outputs:
  - `values` array
  - `count` number
- Tips:
  - Use this with Array Sort to rank the values extracted from an object.
  - Combine with Object Keys to create parallel arrays of keys and values for processing.

### `parse-float` (Parse Float)

Parses a string into a floating-point number. Returns the parsed value and a boolean indicating whether the conversion was valid. A configurable default is returned when parsing fails.

- Inputs:
  - `value` string
- Outputs:
  - `result` number
  - `valid` boolean
- Controls:
  - `default` (number; default `0`)
- Tips:
  - Use the valid output to filter out non-numeric strings before performing math.
  - It is lenient: leading numbers are read and trailing text ignored ("12.5px" → 12.5). Use To Number to reject such strings.

### `parse-int` (Parse Int)

Parses a string into an integer with configurable radix (base). Supports decimal, hexadecimal, binary, and other bases. Returns the parsed integer and a validity flag.

- Inputs:
  - `value` string
- Outputs:
  - `result` number
  - `valid` boolean
- Controls:
  - `radix` (number; default `10`; 2 to 36)
  - `default` (number; default `0`)
- Tips:
  - Set the radix to 16 to parse hex strings — a leading "#" or "0x" is accepted (e.g. "#ff0000").
  - With radix 2 or 8 the "0b" / "0o" prefixes are accepted too.
  - Use the valid output to catch and handle non-numeric input before it reaches downstream nodes.

### `router` (Router)

Routes an input value to one of four outputs based on a numeric route index (the Route input, or the Route control when unwired; clamped to 0-3). Only the selected output receives the value; all others remain inactive. Useful for demultiplexing data streams or directing flow based on state.

- Inputs:
  - `value` any
  - `route` number
- Outputs:
  - `out0` any
  - `out1` any
  - `out2` any
  - `out3` any
- Controls:
  - `route` (number; default `0`; 0 to 3)
- Tips:
  - Connect a Counter node to the route input to cycle through outputs sequentially.
  - Use an Expression node to compute the route index dynamically from input data.

### `scene-morph` (Scene Morph)

Moves every control in two saved scenes (Control Panel → Save scene) between their values: numbers and colours glide, everything else switches halfway. Amount 0 is scene A, 1 is scene B; wire an LFO, a MIDI fader or a Cue List into it to automate a whole piece. The flow's saved values don't change while it morphs; Recall A writes scene A in. On Stop the controls return to their saved values.

- Inputs:
  - `a` any: A scene's name, or its number (0 = the first)
  - `b` any
  - `amount` number: 0 = scene A, 1 = scene B
  - `recall` trigger: Writes scene A into the flow (like clicking it in the Control Panel)
- Outputs:
  - `scene` string: The name of the scene the morph is closer to
  - `status` string
- Controls:
  - `a` (text; default `0`): Name or number; a wired Scene A replaces it
  - `b` (text; default `1`)
  - `amount` (slider; default `0`; 0 to 1)
- Tips:
  - An LFO into Amount breathes between two looks.
  - A Cue List's Value into Amount scripts the morph over a show.
  - Wire scene names into A and B to step through several scenes.

### `split` (Split)

Turns a list into a stream of items. Unwired, it hands out one item per frame until the end; wire a Metronome or a button into Next to step through on demand. A new list starts over from the first item. Index and Count say where it is, New item fires with each one and Done with the last. Loop goes round again.

- Inputs:
  - `array` array
  - `next` trigger: When wired, each trigger gives the next item; unwired, it gives one per frame
  - `reset` trigger: Back to the first item
- Outputs:
  - `item` any
  - `index` number: 0-based position of Item in the list
  - `count` number: How many items the list has
  - `trigger` trigger: Fires with each item (wire it into Join or Batch's Add)
  - `done` trigger: Fires with the last item
- Controls:
  - `loop` (toggle; default `false`): Start again from the first item after the last
- Tips:
  - CSV rows into List and a Metronome into Next plays through a table, one row per beat.
  - New item into Join's Add collects the processed items back into a list.
  - Done into another node's trigger starts the next step when the list is finished.

### `store` (Store)

Remembers a value under a name and keeps it when the page is reloaded or the app restarts: a high score, a calibration, the last scene. Store nodes with the same name share one value, in this flow or across all flows. Wire Set to choose when to remember Value; with Set unwired it remembers Value each time it changes. Values stay on this computer, in this browser: they are not saved in the flow file, and a flow played natively or exported starts with none and keeps its own. Wait for Ready before deciding a value is missing. Anything kept under "All flows" can be read by any flow you open, including ones imported from a file, so don't keep secrets there.

- Inputs:
  - `value` any: What to remember
  - `set` trigger: Remember Value now; unwired, Value is remembered whenever it changes
  - `get` trigger: Read the value from storage again (another window may have changed it)
  - `clear` trigger: Forget the value
  - `key` string
- Outputs:
  - `value` any: The remembered value
  - `exists` boolean
  - `ready` boolean: True once the remembered value has been read: before that, Has value is false even if one is saved
  - `changed` trigger: Fires when the remembered value changes (from any Store with this name)
  - `error` string
- Controls:
  - `key` (text; default `my-value`): Store nodes with the same name share a value
  - `scope` (select; default `flow`; one of `flow` (This flow), `all` (All flows))
- Tips:
  - A high score: Max of the score and this Value, into Value, with Set fired at game over.
  - A button into Set remembers a calibration (a sensor's resting value) for next time.
  - Two Stores with the same name pass a value between parts of a flow, or between flows with "All flows".
  - Clear starts a remembered value over.

### `texture-to-data` (Texture to Data)

Converts a GPU texture into CPU-accessible image data in one of several formats: raw ImageData, base64, or blob. Supports both single-shot capture via trigger and continuous frame extraction. Also outputs the image dimensions.

- Inputs:
  - `texture` texture
  - `trigger` trigger
- Outputs:
  - `data` data
  - `width` number
  - `height` number
- Controls:
  - `format` (select; default `imageData`; one of `imageData`, `base64`, `blob`)
  - `continuous` (toggle; default `false`)
- Tips:
  - Enable continuous mode for real-time frame analysis, but be mindful of performance costs.
  - Use base64 format when the image data needs to be sent as a string over HTTP or WebSocket.

### `throttle` (Throttle)

Limits how often the output changes: a new input value passes immediately if the Interval has elapsed since the last update (leading edge); changes inside the window are held and the LATEST one is emitted when the window closes (trailing edge). A return to low (0 / false / nothing) passes immediately, so trigger pulses survive. Good for rate-limiting high-frequency data.

- Inputs:
  - `value` any
  - `interval` number
- Outputs:
  - `result` any
- Controls:
  - `interval` (number; default `100`; 0 to …)
- Tips:
  - Set the interval to match your target frame rate when throttling visual updates.
  - Use Debounce instead if you only care about the final settled value after input stops.

### `to-array` (To Array)

Converts a value into an array using one of three modes: wrap places the value inside a single-element array, split divides a string by a separator, and from attempts to convert iterable values. Useful for normalizing input into array form.

- Inputs:
  - `value` any
- Outputs:
  - `result` array
- Controls:
  - `mode` (select; default `wrap`; one of `wrap`, `split`, `from`)
  - `separator` (text; default `,`; used when mode = split)
  - `trim` (toggle; default `false`; used when mode = split)
- Tips:
  - Use split mode with a comma separator to turn CSV-style strings into arrays (type \n to split lines).
  - An unconnected / null value becomes an empty array.
  - Use wrap mode to ensure a value is always an array before feeding it to array-processing nodes.

### `to-boolean` (To Boolean)

Converts any value to a boolean. In truthy mode, standard JavaScript truthiness rules apply. In strict mode, only true, 1 and the strings "true", "1", "yes" and "on" (any case, trimmed) produce true; everything else is false. Useful for normalizing toggle states from various data sources.

- Inputs:
  - `value` any
- Outputs:
  - `result` boolean
- Controls:
  - `mode` (select; default `truthy`; one of `truthy`, `strict`)
- Tips:
  - Use strict mode when parsing string-based boolean values from JSON or query parameters.
  - Connect the output to a Gate node to open or close data flow based on the converted value.

### `to-number` (To Number)

Converts any value to a number. Strings are parsed strictly (the whole string must be numeric; empty strings are invalid), booleans become 0 or 1, and invalid or infinite values fall back to the configurable default. The valid output indicates whether the conversion succeeded.

- Inputs:
  - `value` any
- Outputs:
  - `result` number
  - `valid` boolean
- Controls:
  - `default` (number; default `0`)
- Tips:
  - Set a sensible default to prevent NaN from propagating through math operations.
  - Use Parse Int or Parse Float instead when you need more control over the parsing behavior.

### `to-string` (To String)

Converts any value to a string representation. Supports default conversion, JSON serialization, and fixed-precision numeric formatting. The precision control applies only in fixed mode.

- Inputs:
  - `value` any
- Outputs:
  - `result` string
- Controls:
  - `format` (select; default `default`; one of `default`, `json`, `fixed`)
  - `precision` (number; default `2`; 0 to 20; used when format = fixed)
- Tips:
  - Use json format mode for objects and arrays to get a complete string representation.
  - Use fixed mode with a precision of 0 to display whole numbers without decimal places.

### `xml` (XML)

Turns XML into nested data and back. Each element becomes a key; repeated elements become an array; attributes appear as @name and an element's own text as #text (or the value itself when it has no attributes). Good for RSS and Atom feeds, SVG files and the config formats of other tools.

- Inputs:
  - `text` string
  - `data` data
- Outputs:
  - `data` data: Elements as nested objects; attributes as @name, text beside them as #text
  - `text` string
  - `error` string: What is wrong with the XML, with its line
- Controls:
  - `text` (text; default `""`; multi-line)
  - `pretty` (toggle; default `true`)
- Tips:
  - An RSS feed from HTTP Request: data.rss.channel.item is the list of posts.
  - Object Get with a path like rss.channel.item.0.title picks one value out.
  - Numbers in attributes come out as numbers.

### `yaml` (YAML)

Turns YAML into data and back. YAML is the indented, human-friendly format used for settings and show files: a handy way to keep a set of cues, colours or parameters as text you can read and edit. Mistakes are reported with their line.

- Inputs:
  - `text` string
  - `data` data
- Outputs:
  - `data` data
  - `text` string
  - `error` string: What is wrong with the YAML, with its line
- Controls:
  - `text` (text; default `""`; multi-line)
- Tips:
  - Keep a show's settings in a YAML text control and read values out with Object Get.
  - Data into Data to write gives YAML text to copy or send.
  - Anything JSON can say, YAML can too, more readably.

## AI (Local) nodes (`ai`)

### `agent` (Agent)

Give it a goal in plain words and press Run: it looks at the flow it is in and works toward the goal with LATCH's own agent tools. With Allowed To set to Only look, it reads the flow and answers (what does this flow do, why is nothing coming out). With Change the flow, it can add, wire, set and remove nodes, and asks you before each change; every change is its own undo step and glows on the canvas. It never plays or stops the flow, imports files, switches flows or reads your screen or saved connections. Runs on Chrome's built-in model or your own endpoint; small models manage small, concrete goals.

- Inputs:
  - `goal` string: What to do, instead of the Goal written on the node. You are asked to allow each one before it runs.
  - `run` trigger: Starts working on the goal (ignored while it is already working).
  - `stop` trigger: Stops it; a question waiting for you is withdrawn.
- Outputs:
  - `say` string: What it said about its work.
  - `done` trigger: Pulses when a run ends, however it ended.
  - `busy` boolean
  - `steps` data: Each tool it used this run: tool, args, ok, and what it got back.
  - `status` string
- Controls:
  - `goal` (text; default *(long text)*; multi-line)
  - `may` (select; default `read`; one of `read` (Only look), `ask` (Change the flow, asking me first)): Only look: it reads the flow and answers. Change the flow: it can add, wire, set and remove nodes, and asks you before each change (or once for the rest of the run).
  - `engine` (select; default `chrome`; one of `chrome` (Chrome's built-in), `endpoint` (Your endpoint)): Chrome's built-in model needs no download from LATCH. Your endpoint is a server you choose (Ollama, llama-server, LM Studio or a hosted API); bigger models plan much better.
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `calls` (number; default `6`; 1 to 20): It stops after this many replies from the model in one run.
- Tips:
  - Be concrete: "add an LFO and wire it into the Gain of the Oscillator" works better than "make it nicer".
  - Wire a Textbox into Goal to give it new goals while the flow plays: it shows you each goal that comes in on a wire and asks before working on it. A wired Run starts at most 10 s after the last run ended; the Run button always works.
  - A flow opened from a file keeps its Agent switched off until you enable it, like a code node.

### `clone-voice` (Clone Voice)

Listens to a recording of someone speaking and makes a voice of it, which Text to Speech speaks with: wire Voice into Text to Speech's Voice, set its Engine to Zonos3 mini, and it reads any text, in 44 languages, sounding like them. It all happens on your machine (Zyphra's ZONOS3 Mini: 0.9 GB downloaded once, and it needs WebGPU). Only clone your own voice, or that of someone who said yes, and tell people when what they hear is a clone.

Also listed under `audio` in the palette.

- Inputs:
  - `url` string: An audio file on the web; overrides the file
  - `clone` trigger
  - `forget` trigger: Deletes the voice made from this recording
- Outputs:
  - `voice` data: Into Text to Speech's Voice (its engine set to Zonos3 mini)
  - `progress` number: 0–1, while the model downloads (once)
  - `done` trigger
  - `status` string
- Controls:
  - `file` (asset-picker; default —)
  - `url` (text; default `""`)
  - `permission` (toggle; default `false`): The person speaking said yes to having their voice cloned, or it's your own. Clone does nothing until this is on
- Tips:
  - Ten to thirty seconds of one person speaking plainly, with no music or room echo, works best. It listens to the first minute.
  - The voice is kept in this browser with the flow, by recording, so it's there when you come back without cloning again. It isn't in the flow's file: whoever you send the flow to doesn't get it. Forget deletes it.
  - Pick another recording and Clone it to have two: going back to the first brings its voice back.
  - An app you export makes the voice again on its own computer: wire a Constant of 1 into Clone, which fires once as the flow starts.

### `depth-estimation` (Depth Estimation)

Runs monocular depth estimation in the browser and outputs the depth map as a texture (white = near, black = far). Enable Colorize for a jet-style heatmap. The first run downloads the model; raise Frame Interval if it stutters on live video.

- Inputs:
  - `source` texture
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `depth` data
  - `loading` boolean
  - `error` string
  - `progress` number
  - `done` trigger
- Controls:
  - `interval` (number; default `30`; 1 to 120)
  - `colorize` (toggle; default `false`)
  - `model` (select; default `""`; one of `` (Default — depth-anything-v2-small (~27 MB) · slow here (CPU)), `Xenova/depth-anything-small-hf` (Depth Anything Small (~28 MB) · slow here (CPU)), `Xenova/dpt-hybrid-midas` (DPT Hybrid MiDaS (~190 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Feed the depth texture into a Displacement or Shader node for 2D→3D parallax.
  - Use a higher Frame Interval (or the Trigger input) for heavier models on a live feed.

### `eeg-classify` (EEG Classify)

Teach it two of your own brain states, then use them live. Wire Muse EEG's EEG (all samples) into EEG, press Play, then Record A while you're in the first state (eyes closed and relaxed, say) and Record B in the second (eyes open, doing mental arithmetic). Record two or three takes of each, alternating, then Train: it learns which pattern of rhythms across the electrodes goes with which state, reports how well that holds on takes it didn't learn from, and from then on says which state you are in, several times a second. The model is saved in the flow.

- Inputs:
  - `eeg` data: A reader's EEG output, every sample: Muse EEG's EEG (all samples).
  - `recordA` trigger: Records one take of state A, Take Length long.
  - `recordB` trigger: Records one take of state B.
  - `train` trigger: Learns from every take so far, and saves the model in the flow.
  - `clear` trigger: Forgets the takes (the saved model stays until the next Train).
- Outputs:
  - `state` string: The name of the state it thinks you are in.
  - `index` number: 0 for A, 1 for B; -1 with no model yet.
  - `confidence` number: How sure, 0.5 (a guess) to 1.
  - `probB` number: How likely state B is, 0–1: a smooth value to map.
  - `accuracy` number: Cross-validated accuracy of the model, 0–1 (-1 until each state has two takes).
  - `recording` number: Progress through the take being recorded, 0–1 (0 when not recording).
  - `status` string
- Controls:
  - `nameA` (text; default `Rest`)
  - `nameB` (text; default `Focus`)
  - `takeSec` (number; default `10`; 3 to 60): How long each Record takes. Several short takes of each state train better than one long one.
  - `windowSec` (select; default `1`; one of `0.5` (0.5 s (faster, noisier)), `1` (1 s), `2` (2 s (steadier, slower))): How much EEG each answer looks at. Takes effect at the next Train.
  - `bandSet` (select; default `alpha-beta`; one of `alpha-beta` (Alpha + beta (focus, rest, eyes closed)), `theta-alpha-beta` (Theta + alpha + beta (drowsy, meditation)), `motor` (Four bands, 8–30 Hz (imagined movement))): Which brain rhythms it compares. Takes effect at the next Train.
  - `notch` (select; default `0`; one of `0` (Off), `50` (50 Hz), `60` (60 Hz)): Removes hum from the mains supply. The rhythms used are all below 30 Hz, so it seldom matters.
- Tips:
  - Start with an easy pair: eyes closed against eyes open. Alpha rhythm makes it obvious, and you can see it working before trying subtler states.
  - Sit still and relax your jaw while recording: blinks and clenches are bigger than brain signals.
  - Accuracy near 0.5 means it found nothing to tell the states apart: record cleaner takes, or pick other Rhythms.
  - Wire B Probability through a Smooth node to drive a light, a sound or a shader.

### `feature-extraction` (Text Embed)

Converts text into a numeric embedding vector using a transformer model. The resulting high-dimensional vector captures semantic meaning, making it useful for similarity comparisons and clustering. Runs entirely in the browser.

- Inputs:
  - `text` string
  - `trigger` trigger
- Outputs:
  - `embedding` data
  - `dimensions` number
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `model` (select; default `""`; one of `` (Default — all-MiniLM-L6-v2 (~90 MB) · slow here (CPU)), `Xenova/bge-small-en-v1.5` (BGE Small (384-dim) (~130 MB) · slow here (CPU)), `Xenova/gte-small` (GTE Small (384-dim) (~130 MB) · slow here (CPU)), `nomic-ai/nomic-embed-text-v1.5` (Nomic Embed v1.5 (768-dim) (~550 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Connect the trigger input to control when extraction runs, since it can be computationally expensive.
  - Use the dimensions output to verify the embedding size matches what downstream nodes expect.

### `image-captioning` (Caption Image)

Generates a natural language description of an image using a vision-language model. Takes a picture (a Webcam, an image, any texture) and produces a text caption. The frame interval control limits how often captioning runs on video streams. Set Engine to Your endpoint to caption with a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B on llama-server, Gemma 4 or Qwen 3.5 on Ollama).

- Inputs:
  - `image` texture: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.
  - `trigger` trigger
- Outputs:
  - `caption` string
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `engine` (select; default `local`; one of `local` (On this device), `endpoint` (Your endpoint)): On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `interval` (number; default `60`; 1 to 300)
  - `model` (select; default `""`; one of `` (Default — SmolVLM-256M-Instruct (~300 MB) · slow here (CPU)), `HuggingFaceTB/SmolVLM-500M-Instruct` (SmolVLM 500M (~600 MB) · slow here (CPU)), `onnx-community/LFM2-VL-450M-ONNX` (LFM2-VL 450M (GPU, fast) (~320 MB) · won't run here (needs webgpu)), `onnx-community/Qwen3.5-0.8B-ONNX-OPT` (Qwen 3.5 0.8B (GPU, reads text) (~620 MB) · won't run here (needs webgpu)), `onnx-community/Qwen3.5-2B-ONNX` (Qwen 3.5 2B (GPU, sharper) (~1.5 GB) · won't run here (needs webgpu)), `onnx-community/gemma-4-E2B-it-ONNX` (Gemma 4 E2B (GPU, sees most) (~3.2 GB) · won't run here (needs webgpu)), `onnx-community/Janus-Pro-1B-ONNX` (Janus-Pro 1B (~2.4 GB) · won't run here (needs webgpu)), `Xenova/trocr-base-handwritten` (TrOCR Handwritten (~1.2 GB) · slow here (CPU)); used when engine = local): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Increase the frame interval when processing live video to reduce CPU and memory usage.
  - Feed the caption output into Text Generate or Sentiment Analysis for further language processing.

### `image-classification` (Classify Image)

Classifies images using a Vision Transformer model and returns ranked labels with confidence scores. Outputs the top K predictions along with the highest-scoring label and its score. Useful for sorting, filtering, or reacting to visual content.

- Inputs:
  - `image` texture: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.
  - `trigger` trigger
- Outputs:
  - `labels` data
  - `topLabel` string
  - `topScore` number
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `topK` (number; default `5`; 1 to 10)
  - `interval` (number; default `30`; 1 to 120)
  - `model` (select; default `""`; one of `` (Default — vit-base-patch16-224 (~350 MB) · slow here (CPU)), `Xenova/resnet-50` (ResNet-50 (~100 MB) · slow here (CPU)), `onnx-community/mobilenetv4_conv_small.e2400_r224_in1k` (MobileNetV4 Small (~20 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Lower the Top K value to reduce noise when you only care about the most likely class.
  - Connect the topLabel output to a Gate node to trigger actions only when a specific class is detected.

### `llm` (LLM (Streaming))

Streams text from a chat LLM into the Text output as it writes. Engine picks where it runs: on your GPU via WebLLM (MLC; weights download once), Chrome's built-in model, or your own endpoint (an AI Endpoint connection: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab such as Janus-Pro 7B, Gemma 4 E4B or Qwen 3.5 9B; wire an Image in to ask its vision model about a picture). Press Generate or pulse the Generate input. This GPU needs WebGPU (Chrome/Edge desktop, or other WebGPU-capable browsers); without it, or without Chrome's built-in model, the Supported output is false. Weights download once (~1–4 GB) and are cached.

- Inputs:
  - `prompt` string
  - `system` string
  - `trigger` trigger
  - `image` texture: With Engine: Your endpoint, a picture for its vision model to answer about (Janus-Pro 7B, Gemma 4, Qwen 3.5…)
- Outputs:
  - `text` string
  - `generating` boolean
  - `done` trigger
  - `supported` boolean
- Controls:
  - `engine` (select; default `gpu`; one of `gpu` (This GPU), `chrome` (Chrome's built-in), `endpoint` (Your endpoint)): This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `model` (select; default `Llama-3.2-1B-Instruct-q4f16_1-MLC`; one of `Llama-3.2-1B-Instruct-q4f16_1-MLC` (Llama 3.2 1B (~0.9 GB)), `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` (Qwen2.5 0.5B (~0.9 GB)), `Qwen3-0.6B-q4f16_1-MLC` (Qwen3 0.6B (~0.9 GB)), `Qwen3.5-0.8B-q4f32_1-MLC` (Qwen 3.5 0.8B (~1.9 GB)), `SmolLM2-360M-Instruct-q4f16_1-MLC` (SmolLM2 360M (~0.4 GB)), `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC` (TinyLlama 1.1B (~0.7 GB)), `OLMo-2-0425-1B-Instruct-q4f16_1-MLC` (OLMo 2 1B (~1.0 GB)), `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (Qwen2.5 1.5B (~1.6 GB)), `Qwen3-1.7B-q4f16_1-MLC` (Qwen3 1.7B (~1.8 GB)), `Qwen3.5-2B-q4f16_1-MLC` (Qwen 3.5 2B (~2.2 GB)), `SmolLM2-1.7B-Instruct-q4f16_1-MLC` (SmolLM2 1.7B (~1.8 GB)), `gemma-2-2b-it-q4f16_1-MLC` (Gemma 2 2B (~1.9 GB)), `gemma-4-E2B-it-q4f16_1-MLC` (Gemma 4 E2B (~3.4 GB)), `Llama-3.2-3B-Instruct-q4f16_1-MLC` (Llama 3.2 3B (~2.3 GB)), `Qwen2.5-3B-Instruct-q4f16_1-MLC` (Qwen2.5 3B (~2.5 GB)), `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` (Hermes 3 (Llama 3.2 3B) (~2.3 GB)), and 13 more (see the control in the app); used when engine = gpu)
  - `prompt` (text; default `""`)
  - `system` (text; default `""`)
  - `maxTokens` (number; default `512`; 16 to 4096)
  - `temperature` (slider; default `0.7`; 0 to 2)
- Tips:
  - Start with Llama 3.2 1B — it is the smallest/fastest; larger models need more VRAM.
  - Wire a Retrieve node’s Context into the Prompt (or System) to ground answers in your own documents (RAG).
  - Watch the Generating output to drive a "thinking" indicator; Done pulses when the stream finishes.

### `llm-json` (LLM → JSON)

Turns words into data you can wire: a local LLM answers with one JSON object of the shape you give, so its fields can drive colours, speeds, scenes or messages. Give the shape as an example object ({"mood": "calm", "speed": 0.5}) or as a JSON Schema (for choices, use "enum"). The model is held to the shape as it writes; Valid says whether every field came back with the right type. Runs on your GPU through WebLLM (WebGPU); weights download once and are cached.

- Inputs:
  - `prompt` string
  - `system` string
  - `shape` any: A JSON Schema or an example object (text or object); overrides the control
  - `trigger` trigger
- Outputs:
  - `json` any
  - `valid` boolean
  - `text` string
  - `error` string
  - `generating` boolean
  - `done` trigger
  - `supported` boolean
- Controls:
  - `engine` (select; default `gpu`; one of `gpu` (This GPU), `chrome` (Chrome's built-in), `endpoint` (Your endpoint)): This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `model` (select; default `Llama-3.2-1B-Instruct-q4f16_1-MLC`; one of `Llama-3.2-1B-Instruct-q4f16_1-MLC` (Llama 3.2 1B (~0.9 GB)), `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` (Qwen2.5 0.5B (~0.9 GB)), `Qwen3-0.6B-q4f16_1-MLC` (Qwen3 0.6B (~0.9 GB)), `Qwen3.5-0.8B-q4f32_1-MLC` (Qwen 3.5 0.8B (~1.9 GB)), `SmolLM2-360M-Instruct-q4f16_1-MLC` (SmolLM2 360M (~0.4 GB)), `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC` (TinyLlama 1.1B (~0.7 GB)), `OLMo-2-0425-1B-Instruct-q4f16_1-MLC` (OLMo 2 1B (~1.0 GB)), `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (Qwen2.5 1.5B (~1.6 GB)), `Qwen3-1.7B-q4f16_1-MLC` (Qwen3 1.7B (~1.8 GB)), `Qwen3.5-2B-q4f16_1-MLC` (Qwen 3.5 2B (~2.2 GB)), `SmolLM2-1.7B-Instruct-q4f16_1-MLC` (SmolLM2 1.7B (~1.8 GB)), `gemma-2-2b-it-q4f16_1-MLC` (Gemma 2 2B (~1.9 GB)), `gemma-4-E2B-it-q4f16_1-MLC` (Gemma 4 E2B (~3.4 GB)), `Llama-3.2-3B-Instruct-q4f16_1-MLC` (Llama 3.2 3B (~2.3 GB)), `Qwen2.5-3B-Instruct-q4f16_1-MLC` (Qwen2.5 3B (~2.5 GB)), `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` (Hermes 3 (Llama 3.2 3B) (~2.3 GB)), and 13 more (see the control in the app); used when engine = gpu)
  - `prompt` (text; default `""`; multi-line)
  - `shape` (text; default *(long text)*; multi-line)
  - `system` (text; default `""`; multi-line)
  - `maxTokens` (number; default `256`; 16 to 4096)
  - `temperature` (slider; default `0.3`; 0 to 2)
- Tips:
  - Wire JSON into Object Get to pull out one field.
  - For a fixed set of answers, use a schema: {"type":"object","properties":{"mood":{"enum":["calm","wild","sad"]}},"required":["mood"]}.
  - A low Temperature (0–0.3) gives steadier answers; raise Max Tokens if Valid is false because the reply was cut off.
  - Feed Speech Recognition into the Prompt to turn spoken requests into settings.

### `mediapipe-audio` (Audio Classifier)

Classifies audio input using the MediaPipe YamNet model, identifying sounds like speech, music, and environmental noise (521 kinds). Outputs the top category, confidence score, and convenience booleans for speech and music detection. All Categories lists the top few (Max Results, above Min Score); Scores holds every kind by name, so a sound can be listened for even when it is not the loudest.

- Inputs:
  - `audio` audio
- Outputs:
  - `category` string
  - `confidence` number
  - `categories` data
  - `scores` data
  - `isSpeech` boolean
  - `isMusic` boolean
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `classifyInterval` (number; default `500`; 100 to 5000)
  - `maxResults` (slider; default `5`; 1 to 20)
  - `scoreThreshold` (slider; default `0.3`; 0 to 1)
- Tips:
  - Raise the min score threshold to filter out low-confidence classifications.
  - Use the isSpeech output to trigger speech recognition only when someone is actually talking.
  - Listen for one sound: wire Scores into Object Get with its name as the path ("Clapping", "Whistling", "Finger snapping", "Singing", "Laughter") and set Default to 0. The score goes from 0 to 1; Edge turns it into a trigger.

### `mediapipe-face` (Face Mesh)

Detects 468 face landmarks and blendshapes from a video feed using MediaPipe Face Mesh. Provides head rotation angles, individual expression values like mouth open and eye blink, and multiple visualization styles. Runs in real time in the browser.

- Inputs:
  - `video` video
- Outputs:
  - `landmarks` data
  - `blendshapes` data
  - `headRotation` data
  - `pitch` number: Degrees: + looking down, − looking up
  - `yaw` number: Degrees: + turned to the person's left, − to their right
  - `roll` number: Degrees: + head tilted toward the person's right shoulder
  - `faceBox` data
  - `mouthOpen` number
  - `eyeBlinkLeft` number
  - `eyeBlinkRight` number
  - `browRaise` number
  - `smile` number
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `showOverlay` (toggle; default `true`)
  - `overlayColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `1`; 0.5 to 3)
  - `meshMode` (select; default `mesh`; one of `mesh` (Mesh), `contours` (Contours), `points` (Points), `bbox` (Bounding Box))
  - `showExpressions` (toggle; default `true`)
- Tips:
  - Use the blendshape outputs like smile or mouthOpen to drive parameters in a Shader node.
  - Switch the overlay style to "contours" for a cleaner visualization that highlights facial outlines only.

### `mediapipe-gesture` (Gesture Recognition)

Recognizes hand gestures from a video feed using MediaPipe. Identifies common gestures like thumbs up, open palm, and pointing, and outputs the gesture name, confidence, and hand landmarks. Can track multiple hands simultaneously.

- Inputs:
  - `video` video
- Outputs:
  - `gesture` string
  - `confidence` number
  - `landmarks` data
  - `handedness` string
  - `handCount` number
  - `allGestures` data
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `showOverlay` (toggle; default `true`)
  - `overlayColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `2`; 1 to 5)
  - `confidenceThreshold` (slider; default `0.5`; 0 to 1)
- Tips:
  - Increase the min confidence threshold to reduce false positives in noisy environments.
  - Use the gesture string output with a Gate node to trigger different actions for different gestures.

### `mediapipe-hand` (Hand Tracking)

Tracks hand landmarks in real time from a video feed using MediaPipe. Outputs 21 landmark points per hand, world-space coordinates, handedness, and fingertip positions. Supports multiple visualization modes including skeleton, mesh, and bounding box.

- Inputs:
  - `video` video
- Outputs:
  - `landmarks` data
  - `worldLandmarks` data
  - `handedness` string
  - `confidence` number
  - `gestureType` string
  - `fingerTips` data
  - `allHands` data
  - `handCount` number
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `handIndex` (slider; default `0`; 0 to 1)
  - `showOverlay` (toggle; default `true`)
  - `vizMode` (select; default `skeleton`; one of `skeleton` (Skeleton), `mesh` (Mesh), `both` (Both), `bbox` (Bounding Box))
  - `overlayColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `2`; 1 to 5)
  - `pointSize` (slider; default `4`; 2 to 10)
  - `colorByHand` (toggle; default `true`)
- Tips:
  - Use the fingerTips output to get just the five fingertip positions without parsing the full landmark array.
  - Enable "Color by Hand" to visually distinguish left and right hands in the overlay.

### `mediapipe-object` (Object Detection (MediaPipe))

Detects objects in a video stream using the MediaPipe EfficientDet model. Returns bounding boxes, labels, and confidence scores for each detected object. Includes a label filter to focus on specific object categories.

- Inputs:
  - `video` video
- Outputs:
  - `detections` data
  - `count` number
  - `filtered` data
  - `topLabel` string
  - `topConfidence` number
  - `topBox` data
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `minConfidence` (slider; default `0.5`; 0 to 1)
  - `maxResults` (slider; default `10`; 1 to 20)
  - `labelFilter` (text; default `""`)
  - `showOverlay` (toggle; default `true`)
  - `overlayColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `2`; 1 to 5)
  - `showLabels` (toggle; default `true`)
- Tips:
  - Use the label filter to restrict detections to only the categories you care about, like "person" or "car".
  - Connect the topBox output to a Shader node to highlight the most confident detection visually.

### `mediapipe-pose` (Pose Estimation)

Detects 33 body pose landmarks from a video feed using MediaPipe Pose. Provides both normalized and world-space coordinates, per-landmark visibility scores, and convenient outputs for key body points like shoulders, elbows, and hips.

- Inputs:
  - `video` video
- Outputs:
  - `landmarks` data
  - `worldLandmarks` data
  - `visibility` data
  - `nose` data
  - `leftShoulder` data
  - `rightShoulder` data
  - `leftElbow` data
  - `rightElbow` data
  - `leftWrist` data
  - `rightWrist` data
  - `leftHip` data
  - `rightHip` data
  - `detected` boolean
  - `loading` boolean
  - `people` data: Everyone in view, up to Max people: a list of { id, landmarks, worldLandmarks, x, y, size }. An id stays with its person
  - `count` number: How many people are in view
- Controls:
  - `enabled` (toggle; default `true`)
  - `maxPeople` (slider; default `1`; 1 to 6): How many bodies to follow; each one more costs frame time. The People output lists them all, the other outputs follow one
  - `showOverlay` (toggle; default `true`)
  - `vizMode` (select; default `skeleton`; one of `skeleton` (Skeleton), `points` (Points), `bbox` (Bounding Box))
  - `overlayColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `2`; 1 to 5)
  - `pointSize` (slider; default `4`; 2 to 10)
  - `showVisibility` (toggle; default `true`)
- Tips:
  - Enable "Fade by Visibility" to make occluded or low-confidence landmarks less prominent in the overlay.
  - Use the individual joint outputs like leftWrist directly instead of parsing the full landmarks array.
  - For several people, raise Max People and read the People output: Object Get with the path "[0].worldLandmarks" is the first person in view, ready for Body → Avatar.

### `mediapipe-segmentation` (Selfie Segmentation)

Separates a person from the background in a video feed using MediaPipe Selfie Segmentation. Outputs a mask that can be used for cutout effects, background blur, or custom compositing. Runs in real time in the browser.

- Inputs:
  - `video` video
- Outputs:
  - `mask` data
  - `detected` boolean
  - `loading` boolean
- Controls:
  - `enabled` (toggle; default `true`)
  - `showOverlay` (toggle; default `true`)
  - `overlayMode` (select; default `mask`; one of `mask` (Mask Only), `cutout` (Cutout), `blur` (Blur BG))
  - `overlayColor` (color; default `#00ff00`)
  - `maskOpacity` (slider; default `0.5`; 0 to 1)
- Tips:
  - Use the "Blur BG" overlay mode for a quick virtual background effect without additional nodes.
  - Adjust mask opacity to blend the segmentation visualization with the original video.

### `object-detection` (Detect Objects)

Detects and locates objects in images using a transformer-based model. Returns a list of detected objects with bounding boxes, labels, and confidence scores. The threshold control filters out low-confidence detections.

- Inputs:
  - `image` texture: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.
  - `trigger` trigger
- Outputs:
  - `objects` data
  - `count` number
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `threshold` (slider; default `0.5`; 0.1 to 1)
  - `interval` (number; default `30`; 1 to 120)
  - `model` (select; default `""`; one of `` (Default — detr-resnet-50 (~160 MB) · slow here (CPU)), `Xenova/yolos-tiny` (YOLOS Tiny (~27 MB) · slow here (CPU)), `onnx-community/dfine_s_coco-ONNX` (D-FINE Small (COCO) (~24 MB) · slow here (CPU)), `onnx-community/rtdetr_v2_r18vd-ONNX` (RT-DETR v2 R18 (~66 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Lower the threshold to catch more objects at the cost of more false positives.
  - Use the count output to trigger logic only when a certain number of objects are in the scene.

### `object-detection-live` (Detect Objects (Live))

Runs object detection continuously on a live texture or video feed and outputs an annotated texture with bounding boxes drawn over the source frame. Detection is throttled by Frame Interval while the overlay redraws every frame so the passthrough stays smooth. Also outputs the raw detection list, count, and the highest-confidence label.

- Inputs:
  - `source` texture
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `detections` data
  - `count` number
  - `topLabel` string
  - `loading` boolean
  - `error` string
- Controls:
  - `model` (select; default `Xenova/yolos-tiny`; one of `Xenova/yolos-tiny` (YOLOS Tiny (~27 MB, fastest)), `onnx-community/dfine_s_coco-ONNX` (D-FINE-S (~41 MB, NMS-free)), `onnx-community/rtdetr_v2_r18vd-ONNX` (RT-DETRv2 R18 (~81 MB, accurate)), `Xenova/detr-resnet-50` (DETR ResNet-50 (~160 MB)))
  - `threshold` (slider; default `0.5`; 0.1 to 1)
  - `interval` (number; default `20`; 1 to 120)
  - `showBoxes` (toggle; default `true`)
  - `showLabels` (toggle; default `true`)
  - `boxStyle` (select; default `box`; one of `box` (Outline), `corners` (Corner Brackets), `filled` (Filled))
  - `colorMode` (select; default `class`; one of `class` (Per-class), `uniform` (Uniform (Box Color)))
  - `boxColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `0`; 0 to 8)
- Tips:
  - Wire a webcam or video texture into Source; raise Frame Interval if playback stutters.
  - YOLOS Tiny is the fastest; D-FINE-S and RT-DETRv2 are newer NMS-free transformer detectors with higher accuracy; DETR ResNet-50 is the heaviest.
  - The model downloads on first run — watch the Loading output until the first detections appear.

### `object-detection-yolo` (Detect Objects (YOLO))

Runs a raw YOLO ONNX detector on a live feed via onnxruntime-web, drawing COCO bounding boxes over the source frame. Defaults to YOLOv10-S — NMS-free (one-to-one head), small (~29 MB), and fast — with YOLOv10-M and the heavier YOLOv9 GELAN models also available. Higher control than the transformers.js path (custom letterbox decode). The model downloads once on first run and is cached; detection is throttled by Frame Interval while the overlay redraws every frame.

- Inputs:
  - `source` texture
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `detections` data
  - `count` number
  - `topLabel` string
  - `loading` boolean
  - `error` string
- Controls:
  - `modelUrl` (select; default *(long text)*; one of `https://huggingface.co/onnx-community/yolov10s/resolve/main/onnx/model.onnx` (YOLOv10-S (COCO, ~29 MB, NMS-free)), `https://huggingface.co/onnx-community/yolov10m/resolve/main/onnx/model.onnx` (YOLOv10-M (COCO, ~62 MB, NMS-free)), `https://huggingface.co/Xenova/yolov9-onnx/resolve/main/gelan-c.onnx` (GELAN-C (COCO, ~102 MB)), `https://huggingface.co/Xenova/yolov9-onnx/resolve/main/yolov9-c.onnx` (YOLOv9-C (COCO, ~205 MB)))
  - `threshold` (slider; default `0.25`; 0.05 to 1)
  - `iou` (slider; default `0.45`; 0.1 to 0.9)
  - `interval` (number; default `30`; 1 to 120)
  - `showBoxes` (toggle; default `true`)
  - `showLabels` (toggle; default `true`)
  - `boxStyle` (select; default `box`; one of `box` (Outline), `corners` (Corner Brackets), `filled` (Filled))
  - `colorMode` (select; default `class`; one of `class` (Per-class), `uniform` (Uniform (Box Color)))
  - `boxColor` (color; default `#00ff00`)
  - `lineWidth` (slider; default `0`; 0 to 8)
- Tips:
  - YOLOv10-S downloads in ~29 MB and needs no NMS; the YOLOv9 models are larger but offered for parity.
  - Confidence filters weak detections. IoU only applies to the YOLOv8/v9 models (YOLOv10 is NMS-free, so it ignores it).
  - Paste your own yolov8n.onnx / yolov10n.onnx URL into Model for an even smaller/faster model.

### `retrieve` (Retrieve)

Ranks a corpus of pre-embedded documents by cosine similarity to a query embedding and returns the top-K. This is the retrieval step of in-browser RAG: it lets a small, short-context LLM answer over far more text than fits in its window. Pure and offline — no model call here.

- Inputs:
  - `corpus` data
  - `query` data
- Outputs:
  - `matches` data
  - `context` string
  - `bestText` string
- Controls:
  - `topK` (number; default `3`)
- Tips:
  - Feed Corpus as an array of { vector, text } objects — embed each document once with Text Embed.
  - Embed the user question with Text Embed and wire it to Query.
  - Wire the Context output into a Template / Text Generation prompt to ground the model in the retrieved text.

### `segment-anything` (Segment Anything)

Point at something in an image or video and this cuts it out. Segment Anything (SlimSAM, ~40 MB) finds the object under the point and outputs its mask (white = object) and the cut-out. Wire an XY Pad, a mouse position or a detection box centre into Point X/Y to pick what to cut out live.

- Inputs:
  - `source` texture
  - `x` number
  - `y` number
  - `trigger` trigger
- Outputs:
  - `cutout` texture
  - `mask` texture
  - `score` number
  - `loading` boolean
  - `error` string
  - `progress` number
  - `done` trigger
- Controls:
  - `x` (slider; default `0.5`; 0 to 1)
  - `y` (slider; default `0.5`; 0 to 1)
  - `interval` (number; default `15`; 1 to 300)
  - `background` (select; default `transparent`; one of `transparent`, `black`, `white`)
  - `model` (select; default `""`; one of `` (Default — slimsam-77-uniform (~40 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Point Y counts from the top (0 = top, 1 = bottom).
  - On a still image, moving the point is fast: the image is only encoded again when it changes or on Trigger.
  - Feed the Mask into Blend or a Shader to composite the object over something else.

### `segment-everything` (Segment Everything)

Finds every object in an image or video frame without being told where to look. It asks Segment Anything (SlimSAM, ~40 MB, the same model as the Segment Anything node) about a grid of points, keeps the confident answers and drops the duplicates. Outputs a coloured map of the segments, the picture with them laid over it, one segment as a mask, and the list (each with its box, score and size).

- Inputs:
  - `source` texture
  - `index` number
  - `trigger` trigger
- Outputs:
  - `segments` texture
  - `overlay` texture
  - `mask` texture
  - `list` data
  - `count` number
  - `loading` boolean
  - `error` string
  - `progress` number
  - `done` trigger
- Controls:
  - `perSide` (number; default `8`; 2 to 16): A grid of this many points across and down asks the model what is under each: more finds smaller things, but takes longer
  - `minScore` (slider; default `0.8`; 0.5 to 1)
  - `minSize` (slider; default `0.5`; 0 to 20): Leave out segments smaller than this share of the picture
  - `maxSegments` (number; default `32`; 1 to 64)
  - `index` (number; default `0`; 0 to 63): Which segment the Mask output shows: 0 is the largest
  - `opacity` (slider; default `0.5`; 0 to 1)
  - `interval` (number; default `60`; 1 to 600): Look at the picture again every this many frames (a still one is only run again when it changes; Trigger runs it now)
  - `model` (select; default `""`; one of `` (Default — slimsam-77-uniform (~40 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Segments are numbered by size: Mask Index 0 is the largest. Wire a counter or a Cue List into Mask Index to step through them.
  - More points per side finds smaller things: 8 asks 64 questions, 16 asks 256 (each new picture is about 2–3 s more on top, on a laptop GPU).
  - It is slow on video (seconds per run on most machines): raise Frame Interval, or run it on Trigger.
  - The Segment List works where object detections do: each item has a label, a score and a box in pixels.

### `sentiment-analysis` (Sentiment)

Analyzes text and classifies it as positive or negative, outputting both a label and numeric scores. Returns separate positive and negative confidence values. Useful for monitoring tone in chat messages, reviews, or transcribed speech.

- Inputs:
  - `text` string
  - `trigger` trigger
- Outputs:
  - `sentiment` string
  - `score` number
  - `positive` number
  - `negative` number
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `model` (select; default `""`; one of `` (Default — distilbert-base-uncased-finetuned-sst-2-english (~270 MB) · slow here (CPU)), `Xenova/bert-base-multilingual-uncased-sentiment` (Multilingual BERT (~700 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Connect this after Speech to Text to get real-time sentiment from spoken input.
  - Use the score output with an Expression node to create custom thresholds for sentiment-based branching.

### `speech-recognition` (Speech to Text)

Transcribes audio to text in the browser, with Whisper or Moonshine (pick the model; Moonshine Tiny is quick enough for live talk). Manual transcribes on a trigger, Continuous in chunks, VAD when the level drops after speech, and Voice transcribes each whole thing someone says, found by Silero voice detection (or the level), and supports barge-in: wire your voice node's Speaking into Talking and Barge In into its Stop, and it stops talking when someone talks over it.

- Inputs:
  - `audio` audio
  - `trigger` trigger
  - `talking` boolean: Wire a voice's Speaking here: while on, only clear speech counts, and it fires Barge In. It reads the voice a frame late, so the voice can be one this node stops
- Outputs:
  - `text` string
  - `partial` string
  - `speaking` boolean
  - `loading` boolean
  - `error` string
  - `speechStart` trigger
  - `bargeIn` trigger
  - `progress` number
  - `done` trigger
- Controls:
  - `mode` (select; default `manual`; one of `manual` (Manual (on trigger)), `continuous` (Continuous (auto-chunk)), `vad` (VAD (voice detection)), `voice` (Voice (barge-in)))
  - `detector` (select; default `silero`; one of `silero` (Silero (2 MB)), `level` (Level (no download)); used when mode = voice): Silero hears speech, not music or noise (a 2 MB download); Level needs none
  - `bufferDuration` (number; default `5`; 1 to 30; used when mode is manual or continuous or vad): How much audio to keep for one transcription
  - `vadThreshold` (number; default `0.01`; 0.001 to 0.1; used when mode = vad): How loud counts as speech in VAD mode
  - `vadSilenceDuration` (number; default `500`; 100 to 2000; used when mode is vad or voice): The quiet that ends what someone says
  - `chunkInterval` (number; default `3000`; 1000 to 10000; used when mode = continuous): How often Continuous mode transcribes
  - `model` (select; default `""`; one of `` (Default — whisper-tiny.en (~150 MB) · slow here (CPU)), `onnx-community/whisper-base.en` (Whisper Base (~145 MB) · slow here (CPU)), `onnx-community/whisper-small.en` (Whisper Small (~480 MB) · slow here (CPU)), `onnx-community/moonshine-tiny-ONNX` (Moonshine Tiny · English, quick (~76 MB) · slow here (CPU)), `onnx-community/moonshine-base-ONNX` (Moonshine Base · English (~155 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Voice mode is the one for conversations: it waits for the end of a sentence (Pause) and ignores clicks, music and noise that the level-based VAD mode would hear.
  - Speech Start pulses as soon as someone starts talking: use it to show the character listening.
  - Increase the buffer duration in continuous mode to get longer, more coherent transcription chunks.
  - Use headphones or a microphone with echo cancellation, so the voice coming from the speakers is not heard as a person.

### `text-generation` (Text Generate)

Generates text using a local language model running in the browser. Takes a prompt and produces a completion with configurable length and temperature. Good for creative text, dialogue, or data augmentation tasks.

- Inputs:
  - `prompt` string
  - `trigger` trigger
- Outputs:
  - `text` string
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `prompt` (text; default `Once upon a time`)
  - `maxTokens` (number; default `50`; 10 to 200)
  - `temperature` (slider; default `0.7`; 0.1 to 2)
  - `model` (select; default `""`; one of `` (Default — TinyLlama-1.1B-Chat-v1.0 (~640 MB) · slow here (CPU)), `onnx-community/Qwen2.5-0.5B-Instruct` (Qwen2.5 0.5B Instruct (~0.3 GB) · slow here (CPU)), `onnx-community/Qwen2.5-1.5B-Instruct` (Qwen2.5 1.5B Instruct (~0.9 GB) · slow here (CPU)), `onnx-community/Qwen3-0.6B-ONNX` (Qwen3 0.6B (~0.4 GB) · slow here (CPU)), `onnx-community/Qwen3-1.7B-ONNX` (Qwen3 1.7B (~1 GB) · slow here (CPU)), `HuggingFaceTB/SmolLM2-360M-Instruct` (SmolLM2 360M (~0.3 GB) · slow here (CPU)), `HuggingFaceTB/SmolLM2-1.7B-Instruct` (SmolLM2 1.7B (~1 GB) · slow here (CPU)), `onnx-community/Llama-3.2-1B-Instruct-ONNX` (Llama 3.2 1B (~0.8 GB (q4f16)) · slow here (CPU)), `onnx-community/Llama-3.2-3B-Instruct-ONNX` (Llama 3.2 3B (~1.8 GB (q4f16)) · slow here (CPU)), `onnx-community/gemma-3-1b-it-ONNX` (Gemma 3 1B (~0.8 GB) · slow here (CPU)), `onnx-community/gemma-3-270m-it-ONNX` (Gemma 3 270M (~0.2 GB) · slow here (CPU)), `onnx-community/Phi-4-mini-instruct-ONNX` (Phi-4 Mini (~2.4 GB (q4f16)) · slow here (CPU)), `onnx-community/Qwen3-0.6B-heretic-abliterated-uncensored-ONNX` (Qwen3 0.6B Abliterated (~0.4 GB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Lower the temperature toward 0.1 for more predictable, deterministic outputs.
  - Use String Template to build structured prompts from multiple inputs before feeding them in.

### `text-to-image` (Text to Image)

Makes a picture from a prompt with Janus-Pro 1B (DeepSeek), on your GPU: press Generate and the image appears on the output, 384 by 384 pixels (about half a minute on an Apple M1), with Progress counting up as it draws. Each press gives a new picture for the same prompt. The model downloads once (about 2.4 GB) through the AI Model Manager and is cached. Janus-Pro 7B is not offered: it has no in-browser build and would not fit a tab. Its weights are under the DeepSeek Model License (commercial use allowed, with use restrictions).

Needs WebGPU (Chrome, Edge, or the desktop app).

- Inputs:
  - `prompt` string
  - `trigger` trigger
- Outputs:
  - `texture` texture
  - `generating` boolean
  - `progress` number: 0 to 1 through the picture being made
  - `done` trigger
  - `error` string
  - `loading` boolean
- Controls:
  - `prompt` (text; default *(long text)*; multi-line)
  - `model` (select; default `""`; one of `` (Default — Janus-Pro-1B-ONNX (~2.4 GB) · won't run here (needs webgpu))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Wire an LLM (or LLM → JSON) into the Prompt to have a model write prompts for you.
  - Feed the Image into Image FX, LUT FX or a Feedback loop, or onto a 3D material.
  - Short, concrete prompts work best: a subject, a setting and a style ("…, watercolour").

### `text-to-speech` (Text to Speech)

Speaks text aloud. The System voice is the browser's own: offline, no download, but the browser plays it, so recordings don't hear it. Kokoro is a natural-sounding voice model that plays through LATCH's master (so Record Audio and Main Output's recording hear it) and gives a Level for a mouth. Kokoro is opt in: its text-to-sound step is GPL-licensed, so LATCH doesn't include it; press Allow Kokoro to load it (about 92 MB, once), in this browser and in flows played natively. Zonos3 mini also plays through the master: a larger model (0.9 GB, once, and WebGPU) that reads 44 languages, takes a Mood, and speaks as a voice you made with Clone Voice, wired into Voice. Trigger to speak once, or turn on Auto Speak to read the text whenever it changes.

- Inputs:
  - `text` string
  - `trigger` trigger
  - `stop` trigger: Stops speaking at once: wire Speech to Text's Barge In here
  - `cloned` data: A voice from Clone Voice, instead of the one picked (Zonos3 mini)
- Outputs:
  - `speaking` boolean
  - `level` number: The voice's loudness, 0–1, for a mouth or a light (not the system voice's)
  - `status` string
  - `spoken` number: How many characters of the text the voice has reached; the whole length once it's done. Wire it into Speech Actions' Spoken so an avatar acts as the voice reaches each tag
- Controls:
  - `text` (text; default `""`)
  - `autoSpeak` (toggle; default `false`)
  - `engine` (select; default `system`; one of `system` (System voice), `kokoro` (Kokoro (92 MB)), `zonos` (Zonos3 mini (0.9 GB))): The system voice is offline with no download, but recordings can't hear it; Kokoro and Zonos3 mini sound natural and play through the master. Kokoro is opt in (92 MB, once). Zonos3 mini needs WebGPU (0.9 GB, once), speaks 44 languages with a mood, and as a cloned voice
  - `voice` (text; default `""`; used when engine = system)
  - `kokoroVoice` (select; default `af_heart`; one of `af_heart` (Heart (US, female)), `af_bella` (Bella (US, female)), `af_nicole` (Nicole (US, female, soft)), `af_aoede` (Aoede (US, female)), `af_kore` (Kore (US, female)), `af_sarah` (Sarah (US, female)), `am_fenrir` (Fenrir (US, male)), `am_michael` (Michael (US, male)), `am_puck` (Puck (US, male)), `bf_emma` (Emma (UK, female)), `bf_isabella` (Isabella (UK, female)), `bm_george` (George (UK, male)), `bm_fable` (Fable (UK, male)); used when engine = kokoro)
  - `zonosVoice` (select; default `English/Savannah_en-American_F_1`; one of `English/Savannah_en-American_F_1` (Savannah (US, female)), `English/Wyatt_en-American_M_1` (Wyatt (US, male)), `English/Imogen_en-British_F_1` (Imogen (UK, female)), `English/Rupert_en-British_M_1` (Rupert (UK, male)), `English/Cillian_en-Irish_M_1` (Cillian (Irish, male)), `English/Jett_en-energetic_M_1` (Jett (energetic, male)), `English/Thaddeus_en-announcervoice_M_1` (Thaddeus (announcer, male)), `English/Willow_en-asrm_F_1` (Willow (whispery, female)), `English/Morgana_en-witch_F_1` (Morgana (witch, female)), `English/Sakura_en-anime_F_1` (Sakura (anime, female)), `French/Gaspard_fr_M_1` (Gaspard (French, male)), `German/Liesel_de_F_1` (Liesel (German, female)), `German/Wolfgang_de_M_1` (Wolfgang (German, male)), `Hindi/Ananya_hi_F_1` (Ananya (Hindi, female)), `Hindi/Arjun_hi_M_1` (Arjun (Hindi, male)), `Italian/Ginevra_it_F_1` (Ginevra (Italian, female)), and 11 more (see the control in the app); used when engine = zonos)
  - `language` (select; default `en_us`; one of `en_us` (English (US)), `en_gb` (English (UK)), `ar` (Arabic), `bn` (Bengali), `bg` (Bulgarian), `cs` (Czech), `da` (Danish), `nl` (Dutch), `fi` (Finnish), `fr_fr` (French), `ka` (Georgian), `de` (German), `el` (Greek), `gu` (Gujarati), `he` (Hebrew), `hi` (Hindi), and 28 more (see the control in the app); used when engine = zonos): The text's: any voice can read any of them, with its own accent
  - `mood` (select; default `""`; one of `` (As it reads), `happy` (Happy), `sad` (Sad), `angry` (Angry), `calm` (Calm), `scared` (Scared), `confused` (Confused); used when engine = zonos)
  - `rate` (slider; default `1`; 0.1 to 2): Zonos3 mini keeps it between about 0.7 and 1.3
  - `pitch` (slider; default `1`; 0 to 2; used when engine = system)
  - `volume` (slider; default `1`; 0 to 1)
- Tips:
  - Pair with Speech to Text or LLM for a full voice loop.
  - Auto Speak re-reads only when the text actually changes, so it will not repeat every frame.
  - Some browsers require a user interaction on the page before audio will play.
  - For barge-in, wire Speaking into Speech to Text's Talking (Voice mode) and its Barge In into Stop.
  - Zonos3 mini reads numbers and signs as they're written: spell out what it should say ("twenty past four", "dollars").
  - Kokoro runs in its own worker, so a long sentence never stalls the visuals.
  - Spoken follows the voice word by word. Some system voices (network ones) report no words: there it's estimated from the time.

### `text-transformation` (Text Transform)

Transforms text using T5/Flan models for summarization, translation, or paraphrasing. Select a task and the model rewrites the input accordingly. Runs locally in the browser with no external API calls.

- Inputs:
  - `text` string
  - `trigger` trigger
- Outputs:
  - `result` string
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `text` (text; default `""`)
  - `task` (select; default `summarize`; one of `summarize` (Summarize), `translate` (Translate to French), `paraphrase` (Paraphrase))
  - `maxTokens` (number; default `100`; 10 to 500)
  - `model` (select; default `""`; one of `` (Default — flan-t5-small (~300 MB) · slow here (CPU)), `Xenova/flan-t5-base` (Flan-T5 Base (~900 MB) · slow here (CPU)), `Xenova/t5-small` (T5 Small (~240 MB) · slow here (CPU))): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Increase max tokens for longer summaries or translations.
  - Chain with String Template to add task-specific prefixes before the input text.

### `vector-memory` (Vector Memory)

A stateful, incrementally-built RAG corpus. Pulse Add to store the current Vector + Text; pulse Clear to empty it. The accumulated Corpus output wires straight into the Retrieve node, so a small, short-context LLM can answer over text gathered across a whole session. Pure and offline — no model call here.

- Inputs:
  - `vector` data
  - `text` string
  - `add` trigger
  - `clear` trigger
- Outputs:
  - `corpus` data
  - `count` number
- Controls:
  - `maxSize` (number; default `0`)
- Tips:
  - Embed each document chunk with Text Embed, then pulse Add to remember it.
  - Wire the Corpus output into the Retrieve node’s Corpus input to rank by relevance.
  - Set Max Size > 0 to cap the corpus (oldest entries are evicted) and bound memory in long-running sets; 0 means unlimited.
  - All embeddings must come from the same model — a dimension mismatch is ignored rather than stored.

### `vla` (Vision-Language-Action)

Runs a vision-language model (SmolVLM) on an image plus a natural-language instruction and outputs the model’s response — an answer or a chosen action. This is the "VLM-as-policy" pattern: the model reasons over what it sees and the instruction, then emits a short action/command in text. Runs entirely in the browser (WebGPU or WASM); load the model from the AI Model Manager (Vision-Language). A true robotics VLA action head is not yet browser-runnable, so a vision-language model stands in. Set Engine to Your endpoint for a bigger vision model on a server you choose (an AI Endpoint connection: Janus-Pro 7B, Gemma 4, Qwen 3.5).

- Inputs:
  - `image` texture: A picture: wire a Webcam, Image Loader or any texture. Read only when the node runs.
  - `instruction` string
  - `trigger` trigger
- Outputs:
  - `action` string
  - `loading` boolean
  - `progress` number
  - `done` trigger
  - `error` string
- Controls:
  - `engine` (select; default `local`; one of `local` (On this device), `endpoint` (Your endpoint)): On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `instruction` (text; default *(long text)*)
  - `maxTokens` (number; default `64`; 8 to 256)
  - `interval` (number; default `120`; 1 to 600)
  - `model` (select; default `""`; one of `` (Default — SmolVLM-256M-Instruct (~300 MB) · slow here (CPU)), `HuggingFaceTB/SmolVLM-500M-Instruct` (SmolVLM 500M (~600 MB) · slow here (CPU)), `onnx-community/LFM2-VL-450M-ONNX` (LFM2-VL 450M (GPU, fast) (~320 MB) · won't run here (needs webgpu)), `onnx-community/Qwen3.5-0.8B-ONNX-OPT` (Qwen 3.5 0.8B (GPU, reads text) (~620 MB) · won't run here (needs webgpu)), `onnx-community/Qwen3.5-2B-ONNX` (Qwen 3.5 2B (GPU, sharper) (~1.5 GB) · won't run here (needs webgpu)), `onnx-community/gemma-4-E2B-it-ONNX` (Gemma 4 E2B (GPU, sees most) (~3.2 GB) · won't run here (needs webgpu)), `onnx-community/Janus-Pro-1B-ONNX` (Janus-Pro 1B (~2.4 GB) · won't run here (needs webgpu)); used when engine = local): Default uses the model chosen for this task in AI Models (the one named here unless you changed it there).
- Tips:
  - Wire a Webcam (or any picture) into Image and pulse Run; read the Action output.
  - Phrase the Instruction to constrain the output, e.g. "Reply with exactly one of: left, right, forward, stop."
  - Wire Action into an LLM, Switch, or expression node to drive behavior; Done pulses when a result lands.
  - SmolVLM 256M is fastest; 500M is more capable. Raise Frame Interval on live video to limit cost.

## Code nodes (`code`)

### `counter` (Counter)

Maintains a count that responds to increment, decrement, and reset triggers (rising edges), stepping by Step within Min…Max. Set Value jumps the count whenever the wired value changes (clamped to the range), so increments keep working afterwards. The normalized output gives a 0-1 value based on the min/max range. Wrap mode makes the counter loop back to the opposite bound when it exceeds a limit.

- Inputs:
  - `increment` trigger (takes several wires): Takes several wires: any of them steps it
  - `decrement` trigger (takes several wires): Takes several wires: any of them steps it
  - `reset` trigger (takes several wires): Takes several wires: any of them resets it
  - `set` number
  - `step` number: Overrides the Step control: wire a changing value to add it on each Increment (an accumulator)
- Outputs:
  - `count` number
  - `normalized` number
  - `atMin` boolean
  - `atMax` boolean
- Controls:
  - `min` (number; default `0`)
  - `max` (number; default `100`)
  - `step` (number; default `1`)
  - `wrap` (toggle; default `false`)
- Tips:
  - Connect a trigger node to increment for a manual step sequencer.
  - Enable wrap mode and use normalized output to drive cyclic animations.
  - Wire atMin and atMax to toggle or gate nodes to build conditional logic around boundaries.
  - Wire a value into Step and a trigger into Increment to add up amounts (an accumulator); widen Min and Max to fit.
  - Increment, Decrement and Reset take several wires: a key, a button and a beat can all step the same count.

### `expression` (Expression)

Evaluates a single-line math expression using up to four numeric inputs. Standard JavaScript Math functions like sin, cos, abs, and floor are available without the Math prefix. The built-in variable t provides elapsed time in seconds.

- Inputs:
  - `a` number
  - `b` number
  - `c` number
  - `d` number
- Outputs:
  - `result` number
  - `error` string
- Controls:
  - `expression` (text; default `a + b`)
- Tips:
  - Use t for time-based expressions without needing an external oscillator.
  - Chain multiple expression nodes for staged calculations rather than writing one complicated expression.
  - The error output tells you about syntax problems at runtime, so connect it to a console during setup.

### `function` (Function)

Runs custom JavaScript with up to four generic inputs. The host globals (window, document, fetch, localStorage, the Electron bridge, …) are shadowed so node code stays focused on data — it is restricted, not a hardened sandbox, so only run flows you trust. You can maintain state across frames and return values to downstream nodes. The error output fires when your code throws.

- Inputs:
  - `a` any
  - `b` any
  - `c` any
  - `d` any
- Outputs:
  - `result` any
  - `error` string
- Controls:
  - `code` (code; default (6-line text; see the app))
- Tips:
  - Use getState/setState to persist values between frames instead of relying on closures.
  - To give an object, wrap it: return { result: { x: 1 } }. An object returned on its own goes out by its keys, and Result stays empty.
  - Connect the error output to a console node during development to surface runtime issues quickly.

### `template` (Template)

Builds a string by replacing placeholders with live input values. Placeholders use double-brace syntax like {{a}} through {{d}}. Any input type is automatically converted to its string representation before insertion.

- Inputs:
  - `a` any
  - `b` any
  - `c` any
  - `d` any
- Outputs:
  - `output` string
- Controls:
  - `template` (text; default `Value: {{a}}`)
- Tips:
  - Use template output to drive a textbox or console node for formatted debug displays.
  - Combine with json-parse to build structured string payloads from multiple data sources.
  - Placeholders for disconnected inputs resolve to an empty string, so unused slots are safe to leave in the template.

### `toggle` (Toggle)

A flip-flop that alternates between true and false each time its trigger fires. Separate set and reset inputs allow forcing the state directly. The number output emits 1 or 0, which is convenient for math operations downstream.

- Inputs:
  - `trigger` trigger
  - `set` trigger
  - `reset` trigger
- Outputs:
  - `value` boolean
  - `inverted` boolean
  - `number` number
- Controls:
  - `initial` (toggle; default `false`)
- Tips:
  - Use the inverted output to drive two mutually exclusive signal paths without an extra node.
  - Wire a beat-detect trigger into the toggle input for rhythm-synced on/off effects.
  - Combine with a gate node to let signals through only while the toggle is active.

### `value-delay` (Value Delay)

Delays the pass-through of any value by a configurable number of frames (up to 3600). The node buffers incoming values and releases them after the specified frame count; until the buffer has filled it outputs nothing. This is useful for creating time-offset effects or comparing a signal with its past self.

- Inputs:
  - `input` any
- Outputs:
  - `output` any
- Controls:
  - `frames` (number; default `1`; 1 to 300)
- Tips:
  - Set frames to 1 to get the previous frame value, which is useful for computing velocity or change detection.
  - Chain several value-delay nodes at different frame counts to build a visual trail or echo effect.
  - Higher frame counts consume more memory, so keep the delay under 60 frames for complex flows.

## 3D nodes (`3d`)

### `ambient-light-3d` (Ambient Light)

Adds a base layer of uniform light that illuminates all objects equally regardless of their position or orientation. Use it to prevent completely black shadows and ensure minimum visibility across the entire scene.

- Inputs:
  - `intensity` number
  - `color` data: A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"
- Outputs:
  - `light` light3d
  - `object` object3d
- Controls:
  - `color` (color; default `#ffffff`)
  - `intensity` (slider; default `0.5`; 0 to 2)
- Tips:
  - Keep intensity low (0.1 to 0.3) so directional and point lights can still define shape.
  - Pair with a directional light to simulate outdoor lighting with soft fill.
  - Tint the color slightly blue or warm orange to set the overall mood before adding other lights.

### `box-3d` (Box 3D)

Creates a rectangular box mesh with configurable width, height, and depth. It is the most common primitive for building architectural elements, platforms, and placeholder geometry in a 3D scene.

- Inputs:
  - `width` number
  - `height` number
  - `depth` number
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `width` (number; default `1`)
  - `height` (number; default `1`)
  - `depth` (number; default `1`)
  - `color` (color; default `#808080`)
- Tips:
  - Connect a Material 3D node to the material input to override the default flat color.
  - Set one dimension very small to approximate a wall or panel.
  - Use Transform 3D after this node to rotate or reposition the box without editing its own controls.

### `camera-3d` (Camera 3D)

Defines the viewpoint used to render a 3D scene, in perspective (with foreshortening, like an eye) or orthographic (parallel lines stay parallel). Mode sets how it moves: Fixed sits at Position looking at Target; Orbit circles Target at a Yaw, Pitch and Distance (Auto-rotate makes a turntable); Follow trails behind a wired object, smoothly, turning with it; First person looks out from Position by Yaw and Pitch. Shake jolts it, dying away. Connect it to Render 3D alongside a scene.

- Inputs:
  - `posX` number
  - `posY` number
  - `posZ` number
  - `targetX` number
  - `targetY` number
  - `targetZ` number
  - `yaw` number: Degrees around; overrides the Yaw control
  - `pitch` number: Degrees up; overrides the Pitch control
  - `distance` number: Overrides the Distance control
  - `follow` object3d: The object to follow (its heading too)
  - `shake` trigger: A jolt of camera shake, dying away
- Outputs:
  - `camera` camera3d
- Controls:
  - `mode` (select; default `fixed`; one of `fixed` (Fixed), `orbit` (Orbit), `follow` (Follow), `first-person` (First person)): Fixed: Position looking at Target. Orbit: around Target. Follow: behind an object. First person: from Position, looking by Yaw and Pitch
  - `yaw` (number; default `0`; -360 to 360; used when mode is orbit or first-person): 0 looks at the front (from +Z)
  - `pitch` (number; default `20`; -85 to 85; used when mode is orbit or first-person): Up from level
  - `distance` (number; default `6`; 0.1 to 1000; used when mode is orbit or follow): From Target (orbit) or behind the object (follow)
  - `autoRotate` (number; default `0`; -360 to 360; used when mode = orbit): Keeps turning around Target
  - `shakeAmount` (number; default `0.3`; 0 to 5): How hard Shake jolts it
  - `type` (select; default `perspective`; one of `perspective`, `orthographic`)
  - `fov` (number; default `50`; 10 to 120)
  - `near` (number; default `0.1`)
  - `far` (number; default `1000`)
  - `orthoSize` (number; default `5`)
  - `posX` (number; default `0`)
  - `posY` (number; default `2`)
  - `posZ` (number; default `5`)
  - `targetX` (number; default `0`)
  - `targetY` (number; default `0`)
  - `targetZ` (number; default `0`)
  - `audioListener` (toggle; default `false`): Hear 3D Panner sounds from this camera's position and direction (one camera at a time)
- Tips:
  - Orbit with Pointer X into Yaw and Y into Pitch lets you look around a model by moving the mouse.
  - Follow a Transform 3D that you move to make a chase camera; it turns as the object turns.
  - Shake from an Edge on the audio level jolts the view on every beat.
  - Lower the FOV (30-40) for a telephoto look or raise it (90+) for a wide-angle feel.
  - Switch to orthographic mode for UI mockups or isometric game views.
  - Animate the position inputs with an LFO or time node to create camera sweeps.
  - Turn on Audio listener so 3D Panner sounds are heard from where the camera is, facing where it looks.

### `clip-player` (Clip Player)

Plays the animations that come with a 3D model, such as a character's walk, run or wave. Wire a 3D Model into Object and its Object output on to Scene 3D. Clip picks an animation by name or number (the 3D Model's Clips output lists them); changing it crossfades. Play and Stop control it, Speed changes the pace (negative plays backwards), and Done fires when a clip that doesn't loop finishes.

- Inputs:
  - `object` object3d: A model with animations (from 3D Model)
  - `play` trigger: From the start
  - `stop` trigger
  - `speed` number: Overrides the Speed control
  - `clip` any: A clip's name or number; overrides the Clip control
- Outputs:
  - `object` object3d: The model, animated: on to Scene 3D
  - `time` number: Seconds into the clip
  - `done` trigger: Fires when a clip that doesn't loop reaches its end
  - `playing` boolean
  - `clipName` string
  - `clips` array: Every clip the model has
- Controls:
  - `clip` (text; default `""`): A clip's name or number (0 is the first); empty plays the first
  - `speed` (number; default `1`; -10 to 10): 1 is as made; negative plays backwards
  - `loop` (toggle; default `true`)
  - `autoPlay` (toggle; default `true`)
  - `fade` (number; default `0.3`; 0 to 5): Blend time when the clip changes
- Tips:
  - A Switch or a Cue List into Clip changes a character from idle to walk on a cue, blended by Crossfade.
  - Turn Loop off and chain Done into the next Play for one-shot moves.
  - Speed from an audio level makes a character dance faster with the music.

### `collide-3d` (Collide 3D)

Tests one point against every position in Targets, as spheres: the player’s Radius plus half of each target’s size. Touching is true while overlapping; Hit fires once when a new contact starts (then waits Cooldown seconds), and Hit Count adds them up. Nearest Distance is the gap to the closest target, handy for near-miss sounds or a proximity glow.

- Inputs:
  - `x` number
  - `y` number
  - `z` number
  - `positions` data
  - `radius` number
- Outputs:
  - `hit` trigger
  - `touching` boolean
  - `impact` number
  - `hits` number
  - `nearest` number
  - `nearestIndex` number
- Controls:
  - `x` (number; default `0`)
  - `y` (number; default `0`)
  - `z` (number; default `0`)
  - `radius` (number; default `0.5`; 0 to 50)
  - `targetSize` (number; default `0.8`; 0 to 50): Match the Size of the Instances 3D drawing the targets (each target’s own s scales it).
  - `cooldown` (number; default `0.8`; 0 to 10)
- Tips:
  - Wire the same Positions into Instances 3D and here, and the player’s X / Y / Z from whatever moves it.
  - Hit → Counter Reset restarts a score; Hit → a sound trigger makes the crash.
  - Nearest Distance → Remap → a light’s intensity gives a danger glow.
  - Impact jumps to 1 on a hit and fades to 0 over the cooldown: wire it into an LFO amplitude for camera shake, or a light for a flash.

### `cylinder-3d` (Cylinder 3D)

Generates a cylinder mesh with independent top and bottom radii. Setting one radius to zero produces a cone, making this node flexible for columns, pipes, and tapered shapes.

- Inputs:
  - `radiusTop` number
  - `radiusBottom` number
  - `height` number
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `radiusTop` (number; default `0.5`)
  - `radiusBottom` (number; default `0.5`)
  - `height` (number; default `1`)
  - `radialSegments` (number; default `32`; 3 to 64)
  - `color` (color; default `#808080`)
- Tips:
  - Set Radius Top to 0 to create a cone.
  - Increase the segment count for smoother silhouettes when the cylinder is large on screen.
  - Combine with Transform 3D to lay the cylinder on its side for log or pipe shapes.

### `depth-mesh-3d` (Depth to 3D)

Turns a depth map into 3D: wire Depth Estimation's Depth Data into Depth, and the picture it looked at into Color. Point Cloud unprojects every pixel through a camera, so the photo comes out with its own perspective, coloured pixel by pixel (a live camera keeps colouring it while the depth updates at the model's pace). Relief makes a closed solid in millimetres, nearer things standing up from a base, ready for a slicer: press Export for an STL (the point cloud exports as PLY). Out comes an object for Scene 3D.

- Inputs:
  - `depth` data: Depth Estimation's Depth Data (nearer is brighter)
  - `color` texture: The picture the depth came from: paints the points or the relief
  - `size` number: Overrides the Size control
  - `scatter` number: Overrides the Scatter control: the bass or a beat bursts the cloud apart
- Outputs:
  - `object` object3d
  - `count` number: Points, or the relief’s triangles
  - `status` string
- Controls:
  - `mode` (select; default `cloud`; one of `cloud` (Point Cloud), `relief` (Relief (to print)))
  - `size` (number; default `2`; 0.01 to 1000): About how wide it is in the scene
  - `cut` (slider; default `0.15`; 0 to 0.95): Leaves out what is farther than this (0 keeps everything)
  - `detail` (number; default `2`; 1 to 8; used when mode = cloud): A point for every Nth pixel: 1 is the most points
  - `depth` (slider; default `1`; 0.05 to 5; used when mode = cloud): How deep the cloud is, for its distance from the camera
  - `fov` (slider; default `60`; 10 to 150; used when mode = cloud): The camera's, in degrees: wider spreads the far points out
  - `pointSize` (slider; default `0.02`; 0.001 to 0.3; used when mode = cloud)
  - `scatter` (slider; default `0`; 0 to 2; used when mode = cloud): Breaks the cloud into particles drifting this far out (0 holds it together)
  - `printWidth` (number; default `60`; 1 to 1000; used when mode = relief)
  - `reliefHeight` (number; default `4`; 0.1 to 200; used when mode = relief): The nearest point, from the bed
  - `base` (number; default `0.6`; 0 to 50; used when mode = relief): The farthest kept point, from the bed
  - `smooth` (number; default `0.5`; 0 to 10; used when mode = relief)
  - `cells` (number; default `160`; 8 to 400; used when mode = relief): Cells across: more is finer and slower
  - `invert` (toggle; default `false`; used when mode = relief): Far things stand up instead (a mould)
  - `colorHex` (color; default `#9ad7ff`): Without a Color picture
- Tips:
  - Cut Background drops the far wall behind a person; raise it until only they are left.
  - Depth Estimation guesses relative depth, not distances: set Depth to taste.
  - For a print, a still photo through Image Loader gives a steadier relief than a live camera.
  - Relief Height is the nearest point and Base the farthest kept one, both from the bed.
  - Wire the bass (Audio Analyzer, with some Release) into Scatter: the cloud bursts into particles on each kick and gathers again.

### `directional-light-3d` (Directional Light)

Emits parallel light rays from a given direction, simulating a distant source like the sun. All objects receive the same angle of light regardless of their position. Supports shadow casting for grounded, realistic scenes.

- Inputs:
  - `intensity` number
  - `color` data: A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `light` light3d
  - `object` object3d
- Controls:
  - `color` (color; default `#ffffff`)
  - `intensity` (slider; default `1`; 0 to 5)
  - `posX` (number; default `5`)
  - `posY` (number; default `5`)
  - `posZ` (number; default `5`)
  - `castShadow` (toggle; default `true`)
- Tips:
  - Position the light high and to the side (e.g., 5, 5, 5) for classic three-quarter lighting.
  - Enable Cast Shadow and add a plane underneath objects to see ground shadows.
  - Combine with a low-intensity Ambient Light to fill in shadow areas.

### `environment-3d` (Environment)

Lights a scene the way the world does: from every direction at once, so shiny and metal materials get real reflections. Place it between Scene 3D and Render 3D. The light can come from a built-in studio, a physical sky with a sun you can move (with real shadows), or an HDRI photo of a place.

- Inputs:
  - `scene` scene3d
  - `hdri` string
  - `intensity` number
  - `sunElevation` number
  - `sunAzimuth` number
- Outputs:
  - `scene` scene3d
  - `status` string
  - `error` string
- Controls:
  - `source` (select; default `room`; one of `room` (Studio (no file)), `sky` (Sky (sun, haze, clouds)), `hdri` (HDRI file (.hdr)))
  - `intensity` (slider; default `1`; 0 to 4)
  - `background` (toggle; default `true`)
  - `blur` (slider; default `0`; 0 to 1; used when background = true)
  - `backgroundIntensity` (slider; default `1`; 0 to 4; used when background = true)
  - `onlyLight` (toggle; default `true`): Hides Scene 3D's fallback lights so this light shows as it is. Lights you wire into the scene stay.
  - `sunElevation` (slider; default `20`; -10 to 90; used when source = sky)
  - `sunAzimuth` (slider; default `180`; 0 to 360; used when source = sky)
  - `haze` (slider; default `2`; 0 to 20; used when source = sky)
  - `clouds` (slider; default `0.4`; 0 to 1; used when source = sky)
  - `sunLight` (toggle; default `true`; used when source = sky)
  - `sunIntensity` (slider; default `2`; 0 to 10; used when source = sky and sunLight = true)
  - `hdriUrl` (text; default `""`; used when source = hdri): An equirectangular .hdr. Or wire Open File's URL into HDRI URL.
- Tips:
  - Physical and metallic materials (Material 3D) show it best; matte ones just look evenly lit.
  - Wire an LFO or Time into Sun Elevation for a day going by: the sky, the light and the shadows all follow.
  - Blur the background to keep the light of a place but soften what is behind your subject.
  - Pair with Render 3D's Tone Mapping (ACES or AgX): skies and HDRIs are brighter than a screen can show.
  - Free HDRIs: polyhaven.com (CC0). Pick one with Open File and wire its URL in.

### `gltf-loader` (3D Model)

Loads a 3D model from a URL, your library or the samples (a robot, a dog, Boxy…) and outputs it as a scene object: glTF or GLB (the best choice), OBJ, FBX or USD/USDZ. Format Auto reads the type from the end of the URL. Models with animations list them in Clips; a Clip Player plays them. Loading is true while it downloads, and Error says what went wrong.

- Inputs:
  - `url` string
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
  - `loading` boolean
  - `error` string
  - `clips` array: The names of the model's animations (for a Clip Player)
- Controls:
  - `url` (text; default `""`)
  - `file` (asset-picker; default —): A model from your library, or a sample (the robot, the dog…); a URL overrides it
  - `format` (select; default `auto`; one of `auto` (Auto), `gltf` (glTF / GLB), `obj` (OBJ), `fbx` (FBX), `usd` (USD / USDZ)): Auto reads it from the end of the URL (.glb, .gltf, .obj, .fbx, .usdz); choose one when the URL doesn't say
  - `posX` (number; default `0`)
  - `posY` (number; default `0`)
  - `posZ` (number; default `0`)
  - `scale` (number; default `1`; 0.001 to 100)
- Tips:
  - Use the scale control to normalize models that were exported at different unit scales.
  - Clips into a Clip Player's Clip picks an animation by name; wire the Object through the Clip Player to Scene 3D.
  - Host GLB files on a CORS-enabled server or use local file paths in Electron.

### `gpu-particles` (GPU Particles)

Moves up to a million particles on the GPU each frame and gives their positions as a buffer: wire Positions into Points 3D and that into Scene 3D. Pick a motion (Swirl, a Fountain, an Orbit) and steer it with A–D, or choose Custom and write the step yourself in WGSL: you get each particle's p (position) and v (velocity), its index fi, time t and dt, A–D and hash(x) for randomness, like the Shader node's GLSL. Needs WebGPU for the GPU (Chrome or Edge on desktop, Safari 26); elsewhere the presets run on the CPU, up to 20,000.

- Inputs:
  - `a` number
  - `b` number
  - `c` number
  - `d` number
  - `reset` trigger
- Outputs:
  - `positions` buffer: x, y, z, 1 per particle (into Points 3D)
  - `count` number
  - `status` string
- Controls:
  - `kernel` (select; default `swirl`; one of `swirl` (Swirl), `fountain` (Fountain), `orbit` (Orbit), `custom` (Custom (WGSL)))
  - `count` (number; default `50000`; 1 to 1000000)
  - `speed` (slider; default `1`; 0 to 4)
  - `a` (slider; default `0.5`; 0 to 1)
  - `b` (slider; default `0.5`; 0 to 1)
  - `c` (slider; default `0.5`; 0 to 1)
  - `d` (slider; default `0.5`; 0 to 1)
  - `seed` (number; default `1`; 0 to 9999)
  - `code` (code; default (4-line text; see the app); used when kernel = custom)
- Tips:
  - Wire an Audio Analyzer level into A: the swirl gets wilder with the music.
  - In Custom, `if (length(p) > 3.0) { p = p * 0.1; }` keeps particles near the middle.
  - Count changes restart the system; A–D change it live.

### `group-3d` (Group 3D)

Combines multiple 3D objects into a single group that can be positioned as one unit. Moving or transforming the group affects all children together, which simplifies scene organization.

- Inputs:
  - `objects` object3d (takes several wires)
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `posX` (number; default `0`)
  - `posY` (number; default `0`)
  - `posZ` (number; default `0`)
- Tips:
  - Nest groups inside other groups to build a hierarchy for complex assemblies.
  - Apply a single Transform 3D to the group instead of transforming each child individually.
  - Connect several primitive shapes to the objects input to build compound objects.

### `heightfield-3d` (Heightfield 3D)

Lays a flat grid on the ground and lifts every point by the brightness of the Height Map texture: white is Height above black. Feed it a photo for terrain, a Noise or a shader for an animated landscape, or a Webcam for a living relief of your face. Color Map paints it; without one it takes Color. Resolution sets how many grid points there are along each side.

- Inputs:
  - `heightMap` texture: Brighter = higher; a live texture moves the surface
  - `colorMap` texture: Paints the surface (the height map itself works too)
  - `height` number: Overrides the Height control
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `width` (number; default `4`; 0.01 to 1000)
  - `depth` (number; default `4`; 0.01 to 1000)
  - `height` (number; default `1`; -100 to 100): How high white lifts above black
  - `resolution` (number; default `128`; 2 to 512): Grid steps along each side: more is finer and slower
  - `color` (color; default `#8fb37a`)
  - `roughness` (slider; default `0.9`; 0 to 1)
  - `wireframe` (toggle; default `false`)
- Tips:
  - A blurred texture gives smoother hills; a sharp one gives cliffs and steps.
  - Wire the same texture into Height Map and Color Map for terrain that is shaded by its own height.
  - Negative Height carves into the ground instead of rising out of it.
  - Wireframe with a moving noise texture is a classic synthwave landscape.

### `instances-3d` (Instances 3D)

Draws one shape many times, fast (a single GPU draw call however many copies). Without inputs it lays out Count copies as a grid, ring, spiral, line or random cloud. Wire a Positions list (from Point Stream 3D, or any array of {x, y, z} / [x, y, z], optionally with s for size) to place them yourself. Wire a Values list (numbers 0–1, like Audio Analyzer’s Spectrum) to drive each copy’s height or size and blend its colour from low to high.

- Inputs:
  - `positions` data
  - `values` data
  - `material` material3d
  - `count` number
  - `spin` number
- Outputs:
  - `object` object3d
  - `count` number
- Controls:
  - `shape` (select; default `box`; one of `box`, `sphere`, `cone`, `cylinder`, `octahedron`, `tetrahedron`, `torus`)
  - `layout` (select; default `grid`; one of `grid` (Grid (floor)), `ring` (Ring), `spiral` (Spiral (sunflower)), `line` (Line), `random` (Random cloud)): Used when Positions is not wired.
  - `count` (number; default `64`; 1 to 5000)
  - `spacing` (number; default `1.2`; 0.05 to 20)
  - `size` (number; default `0.8`; 0.01 to 20)
  - `valueMode` (select; default `height`; one of `height` (Height (bars stand on the floor)), `scale` (Size), `none` (Color only))
  - `valueScale` (number; default `4`; 0 to 50)
  - `color` (color; default `#3a7bff`)
  - `color2` (color; default `#ff3df0`)
  - `emissive` (slider; default `0.25`; 0 to 2)
  - `seed` (number; default `1`; 0 to 9999)
- Tips:
  - Audio Analyzer → Spectrum into Values with the Grid or Ring layout makes a sound-reactive city.
  - Point Stream 3D → Positions with the Octahedron shape makes an asteroid field.
  - Wire it straight into Scene 3D (not through a Group: a group copies objects once and would freeze the instances).
  - Spin rotates every copy in place (radians); wire Time into it.

### `lathe-3d` (Lathe 3D)

Builds a solid by spinning a profile around the vertical axis, the way a potter shapes clay on a wheel. The profile is a list of points, each a radius (how far out) and a height, from the bottom up; Segments sets how smooth it is around, and Angle less than 360 leaves a slice open to show the inside.

- Inputs:
  - `profile` array: Points as radius, height pairs: [r, h, r, h…] or [[r, h], …]; overrides the Profile control
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `profile` (text; default *(long text)*): Radius, height pairs from bottom to top, separated by ;
  - `segments` (number; default `32`; 3 to 128): Steps around the axis (3 makes a prism)
  - `angle` (number; default `360`; 1 to 360): How far round to spin (less than 360 cuts it open)
  - `color` (color; default `#808080`)
- Tips:
  - Wire a list of numbers into Profile (from a Math or Code node) to animate the shape: a breathing vase.
  - Segments 4 to 8 gives faceted, low-poly shapes; 64 and up looks perfectly round.
  - Start and end the profile at radius 0 to close the top and bottom.

### `line-3d` (Line 3D)

Draws a path through a list of points in 3D. With Thickness 0 it is a thin line, cheap enough for thousands of points; give it a thickness and it becomes a tube you can light, colour with a material and cast shadows with. Smooth bends a curve through the points, and Closed joins the end back to the start for loops and rings.

- Inputs:
  - `points` array: x, y, z triples: [x, y, z, x, y, z…], [[x, y, z], …] or {x, y, z} items; overrides the Points control
  - `thickness` number: Overrides the Thickness control
  - `material` material3d: For a tube (Thickness above 0)
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `points` (text; default *(long text)*): x, y, z for each point, separated by ;
  - `thickness` (number; default `0`; 0 to 10): 0 = a thin line; more = a tube this wide
  - `smooth` (toggle; default `false`): A curve through the points instead of straight segments
  - `closed` (toggle; default `false`): Join the last point back to the first
  - `color` (color; default `#e0e0e0`)
- Tips:
  - Wire a list of numbers that changes every frame (from a Code node or a sensor) to draw a live trace or a plot in 3D.
  - Smooth with a few points makes graceful arcs; Closed + Smooth gives an organic loop.
  - For a glowing neon line, give it a thickness and a Material 3D with emissive colour.

### `material-3d` (Material 3D)

Creates a PBR (physically based rendering) material that controls how surfaces look under lighting. Supports metalness, roughness, opacity, emissive glow, wireframe mode, and texture map inputs for detailed surfaces.

- Inputs:
  - `colorMap` texture
  - `normalMap` texture
  - `roughnessMap` texture
  - `metalnessMap` texture
  - `metalness` number
  - `roughness` number
  - `opacity` number
  - `color` data: A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"
  - `emissive` data: The glow colour, as Color
  - `emissiveIntensity` number
- Outputs:
  - `material` material3d
- Controls:
  - `type` (select; default `standard`; one of `standard`, `basic`, `phong`, `physical`)
  - `color` (color; default `#808080`)
  - `metalness` (slider; default `0`; 0 to 1)
  - `roughness` (slider; default `0.5`; 0 to 1)
  - `opacity` (slider; default `1`; 0 to 1)
  - `wireframe` (toggle; default `false`)
  - `side` (select; default `front`; one of `front`, `back`, `double`)
  - `emissive` (color; default `#000000`)
  - `emissiveIntensity` (number; default `0`; 0 to 10)
- Tips:
  - Set metalness to 1 and roughness near 0 for a mirror-like chrome finish.
  - Use the physical type for the most accurate PBR response to lighting.
  - Connect texture maps to the color, normal, or roughness inputs for realistic detail without extra geometry.

### `particles-3d` (Particles 3D)

Throws out particles that live a while, drift, change colour and fade: sparks, embers, smoke, snow, fountains. Shape picks a jet (Cone), all directions (Sphere) or a Point; Rate is how many a second, Lifetime how long each lives, Speed how fast they leave. Colour and size go from Start to End over each particle's life, and Gravity pulls them down (or up, negative). Burst throws out a batch at once, for hits and beats. Put it in Scene 3D like any object.

- Inputs:
  - `rate` number: Particles a second; overrides the Rate control
  - `burst` trigger: Throws out Burst count particles at once
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
  - `count` number: Particles alive now
- Controls:
  - `shape` (select; default `cone`; one of `cone` (Cone (a jet)), `sphere` (Sphere (all ways)), `point` (Point)): Where particles start and which way they go
  - `rate` (number; default `40`; 0 to 5000): Particles a second; 0 for bursts only
  - `burstCount` (number; default `100`; 1 to 5000)
  - `lifetime` (number; default `2`; 0.05 to 60)
  - `speed` (number; default `2`; 0 to 100)
  - `spread` (number; default `25`; 0 to 90): Cone: how wide the jet opens
  - `size` (number; default `0.15`; 0.001 to 10)
  - `endSize` (number; default `0.2`; 0 to 5): Size at the end of life, as a share of Size
  - `startColor` (color; default `#ffd27a`)
  - `endColor` (color; default `#ff3b1f`)
  - `gravity` (number; default `0`; -50 to 50): Downward pull (negative floats up, like smoke)
  - `glow` (toggle; default `true`): Particles add up into light (sparks, fire); off for smoke and snow
- Tips:
  - Sparks: Cone, Glow on, Gravity 3, short Lifetime. Smoke: Glow off, grey colours, Gravity −0.5, a big End size.
  - Rate 0 and Burst from an Edge on the audio level gives a puff of particles on every beat.
  - Snow: Sphere around the scene, white, Glow off, Gravity 0.5, slow Speed and a long Lifetime.
  - A Transform 3D after it moves and turns the whole emitter.

### `physics-body` (Physics Body)

Puts a 3D object in a Physics World: wire World from a Physics World node and Object from a Box 3D, a model or any 3D node, then Object on into Scene 3D. A body that Falls drops, bounces, tumbles and knocks others over; one that Stays is a wall, ramp or table; one that Follows its position goes wherever you put the object (a hand-tracked paddle) and shoves what falls. Its shape is fitted to the object. Push gives it a shove of Push X/Y/Z metres per second, whatever its mass. Hit fires when it lands on or runs into something, and Force says how hard (louder sounds for harder hits).

- Inputs:
  - `world` physics
  - `object` object3d
  - `push` trigger
  - `pushX` number
  - `pushY` number
  - `pushZ` number
  - `reset` trigger
- Outputs:
  - `object` object3d
  - `x` number
  - `y` number
  - `z` number
  - `speed` number
  - `hit` trigger
  - `touching` boolean
  - `force` number
  - `status` string
- Controls:
  - `moves` (select; default `dynamic`; one of `dynamic` (Falls (gravity, pushes)), `fixed` (Stays (walls, ramps)), `kinematic` (Follows its position))
  - `shape` (select; default `box`; one of `box` (Box (fits its bounds)), `ball` (Ball (fits its bounds)), `hull` (Hull (its outline, convex)), `mesh` (Mesh (its exact triangles))): Fitted to the object, scale included. Mesh is for bodies that stay or follow: a falling body that is a Mesh uses its Hull.
  - `mass` (number; default `1`; 0.001 to 10000; used when moves = dynamic)
  - `bounce` (slider; default `0.3`; 0 to 1): 0 lands dead, 1 bounces back as high. Two bodies bounce as the bouncier one.
  - `friction` (slider; default `0.5`; 0 to 2): 0 slides like ice. Two bodies grip as the slipperier one.
  - `drag` (slider; default `0`; 0 to 5; used when moves = dynamic): Air resistance: slows it down, falling included (1 is floaty).
  - `spinDrag` (slider; default `0.05`; 0 to 10; used when moves = dynamic): Slows its spinning, so a rolling ball comes to rest (3 stops one in a few metres; 0 rolls on for ever).
  - `upright` (toggle; default `false`; used when moves = dynamic): Never tips or spins: for a player or a character.
  - `fast` (toggle; default `false`; used when moves = dynamic): For something quick and small (a bullet, a ball shot hard): checks between steps so it can’t pass through a thin body that moves (walls that stay stop it anyway).
  - `pushX` (number; default `0`)
  - `pushY` (number; default `5`)
  - `pushZ` (number; default `0`)
- Tips:
  - A falling body starts where its object is: set that with Transform 3D (or the Box’s Pos inputs). Move it later and Reset to start from there.
  - Hit → an envelope or a drum, Force → Remap → its volume: every landing makes a sound as hard as it hit.
  - For a paddle, wire hand or mouse X/Y into the Transform 3D before a body that Follows its position.
  - Wire the object straight into Scene 3D (or a Group 3D you don’t move): the body’s position is its place in the scene.
  - A Mesh shape matches a model exactly, for a floor, a bowl or a track that Stays; falling things are Box, Ball or Hull.
  - A ball rolls on and on across a flat floor: Spin Drag of 2–4 brings it to rest.

### `physics-world` (Physics World)

Makes a physics world for Physics Body nodes: wire World into each Body, and the objects wired through them fall, bounce, stack and knock each other over. Gravity pulls down at 9.81 m/s² (one unit is a metre), and an invisible Floor at Floor Y catches them. Speed slows time down (0.25 is slow motion) or pauses it (0); Reset puts every body back where it started. Runs Rapier, which loads with the first physics node.

- Inputs:
  - `gravityX` number
  - `gravityY` number
  - `gravityZ` number
  - `speed` number
  - `reset` trigger
- Outputs:
  - `world` physics
  - `bodies` number
  - `status` string
- Controls:
  - `gravityY` (number; default `-9.81`; -50 to 50)
  - `gravityX` (number; default `0`; -50 to 50)
  - `gravityZ` (number; default `0`; -50 to 50)
  - `speed` (slider; default `1`; 0 to 4): 1 is real time, 0 pauses, 0.25 is slow motion.
  - `floor` (toggle; default `true`): An invisible ground at Floor Y that bodies land on. Add a Plane 3D to see it.
  - `floorY` (number; default `0`; used when floor = true)
- Tips:
  - Wire a phone’s tilt (Device Motion) into Gravity X and Z to tip the world.
  - Gravity Y of 0 floats everything: push bodies around in space.
  - Turn Floor off to let things fall forever, or build your own ground from a Box 3D with a Physics Body that Stays.
  - Wire a key or a beat into Reset to drop everything again.

### `pick-3d` (Pick 3D)

Answers "what is under this point?" for a 3D scene. Wire the same Scene and Camera that go into Render 3D, and a Pointer's X and Y: Hit says whether the pointer is over something, Object and Name say what, Point and Normal say exactly where on its surface, and Changed fires as the pointer moves from one object to another. With X and Y at 0.5 it is what the camera looks straight at.

- Inputs:
  - `scene` scene3d
  - `camera` camera3d
  - `x` number: 0–1 from the left (Pointer X)
  - `y` number: 0–1 from the bottom (Pointer Y)
- Outputs:
  - `hit` boolean: Something is under the point
  - `object` object3d: The nearest object under the point
  - `name` string: Its name (a glTF part's name), or its type
  - `point` array: Where the ray meets it, [x, y, z]
  - `normal` array: Which way the surface faces there, [x, y, z]
  - `distance` number: From the camera
  - `changed` trigger: Fires when the object under the point changes (onto, off or across)
- Controls:
  - `x` (number; default `0.5`; 0 to 1): Used when X is not wired
  - `y` (number; default `0.5`; 0 to 1): Used when Y is not wired
- Tips:
  - Pointer Down + Hit makes a click on a 3D object; Changed is a hover in or out.
  - Point into a Transform 3D moves a marker to where you point, on any surface.
  - Name tells parts of a glTF model apart (the names come from the model file).
  - Only visible objects are picked: hide one to make it click-through.

### `plane-3d` (Plane 3D)

Creates a flat rectangular surface. Planes are useful as ground floors, walls, backgrounds, or shadow-receiving surfaces beneath other objects.

- Inputs:
  - `width` number
  - `height` number
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `width` (number; default `1`)
  - `height` (number; default `1`)
  - `color` (color; default `#808080`)
- Tips:
  - Place a large plane at Y=0 to act as a ground that catches shadows from directional lights.
  - Set the material side to double so the plane is visible from both sides.
  - Scale up width and height rather than using Transform 3D scale to keep UV coordinates consistent.

### `point-light-3d` (Point Light)

Emits light equally in all directions from a single point in space, similar to a bare light bulb. Intensity falls off with distance based on the decay setting. Works well for indoor scenes and localized highlights.

- Inputs:
  - `intensity` number
  - `color` data: A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `light` light3d
  - `object` object3d
- Controls:
  - `color` (color; default `#ffffff`)
  - `intensity` (slider; default `1`; 0 to 5)
  - `distance` (number; default `0`; 0 to …)
  - `decay` (number; default `2`; 0 to 5)
  - `posX` (number; default `0`)
  - `posY` (number; default `2`)
  - `posZ` (number; default `0`)
  - `castShadow` (toggle; default `false`)
- Tips:
  - Set distance to 0 for infinite range, or use a positive value to limit the light radius.
  - Increase decay for a more realistic, physically based falloff.
  - Place several point lights at low intensity around a room for soft, even indoor illumination.

### `point-stream-3d` (Point Stream 3D)

Keeps Count points flowing along the stream and respawns each one at the far end, at a fresh random spot across Spread X / Spread Y. Wire Positions into Instances 3D to draw them. Toward the camera, the stream runs from End − Length up to End on Z; points that reach End fire Passed. Speed can be wired, so a score can make it faster.

- Inputs:
  - `speed` number
  - `reset` trigger
  - `paused` boolean
  - `playerX` number
  - `playerY` number
  - `playerZ` number
- Outputs:
  - `positions` data
  - `passed` trigger
  - `passedCount` number
  - `currentSpeed` number
  - `hit` trigger
  - `impact` number
  - `hits` number
- Controls:
  - `direction` (select; default `toward`; one of `toward` (Toward the camera (+Z)), `away` (Away from the camera (−Z)), `down` (Falling (rain, snow)), `up` (Rising (bubbles, embers)))
  - `count` (number; default `40`; 1 to 3000)
  - `speed` (number; default `10`; 0 to 200)
  - `accel` (number; default `0`; 0 to 10): Each point that passes adds this much speed (a game getting harder); Reset goes back to Speed.
  - `maxSpeed` (number; default `60`; 0 to 400)
  - `spreadX` (number; default `6`; 0 to 200)
  - `spreadY` (number; default `0`; 0 to 200)
  - `length` (number; default `60`; 1 to 500)
  - `end` (number; default `6`; -100 to 100)
  - `sizeMin` (number; default `0.6`; 0.01 to 20)
  - `sizeMax` (number; default `1.4`; 0.01 to 20)
  - `seed` (number; default `7`; 0 to 9999)
  - `playerRadius` (number; default `0.45`; 0 to 20): With a Player X / Y / Z wired, points touching the player count as a hit.
  - `pointSize` (number; default `1`; 0 to 20): The Size of the Instances 3D drawing the points, so hits match what you see.
  - `hitCooldown` (number; default `1`; 0 to 10)
- Tips:
  - Spread Y = 0 keeps everything on one lane height, which suits a dodge game on a floor.
  - For warp-speed stars: Count 800, Spread X and Y 40, Speed 60, small sizes, Sphere shape.
  - For rain: Flow = Falling, Spread X and Y 20, Stream Length 20, End 0 (falls to the floor).
  - Collide 3D takes the same Positions to test a player against every point.
  - Speed Up Per Point Passed makes a game harder as you score; wire Current Speed into other streams (floor dashes, stars) so they keep pace.
  - For a dodge game wire the player’s position into Player X / Y / Z: Player Hit fires on contact, the point that hit is sent back, and the speed-up starts over. (A separate Collide 3D cannot reset the stream: that would loop the graph.)

### `points-3d` (Points 3D)

Draws many points at once (one draw call): wire GPU Particles' Positions in for a GPU-moved swarm of up to a million, or a list of points (from Point Stream 3D, a data array) for a smaller cloud. Out comes an object for Scene 3D, so it's lit, moved and filmed like any other. Glow adds overlapping points together, bright where they bunch up.

- Inputs:
  - `positions` buffer: x, y, z, w per point (GPU Particles)
  - `points` data: Or a list: [x, y, z] items, {x, y, z}, or numbers in threes
  - `size` number
- Outputs:
  - `object` object3d
  - `count` number
- Controls:
  - `size` (slider; default `0.03`; 0.001 to 0.5)
  - `color` (color; default `#7dd3fc`)
  - `opacity` (slider; default `0.8`; 0 to 1)
  - `glow` (toggle; default `true`)
  - `scaleWithDistance` (toggle; default `true`)
- Tips:
  - Keep Size small (0.01–0.05) for big counts; turn Glow off for solid dots.
  - Put a Transform 3D after it to spin the whole cloud.

### `render-3d` (Render 3D)

Takes a scene and a camera and produces a rendered texture output. This is the final step in any 3D pipeline. It can also output its depth: a picture of how far away everything is.

- Inputs:
  - `scene` scene3d
  - `camera` camera3d
- Outputs:
  - `texture` texture
  - `depth` texture: With Include Depth on: white at the camera, black at Depth Range and beyond
  - `xr` string
- Controls:
  - `width` (number; default `512`; 64 to 2048)
  - `height` (number; default `512`; 64 to 2048)
  - `includeDepth` (toggle; default `false`): Draws how far away everything is, out of Depth. It costs a second draw of the scene
  - `depthRange` (number; default `10`; 0.01 to 10000; used when includeDepth = true): The distance from the camera at which Depth turns black
  - `toneMapping` (select; default `none`; one of `none` (None), `aces` (ACES Filmic), `agx` (AgX), `neutral` (Neutral))
  - `exposure` (slider; default `1`; 0 to 4; used when toneMapping is not none)
  - `effects` (toggle; default `false`)
  - `bloom` (toggle; default `false`; used when effects = true)
  - `bloomStrength` (slider; default `0.8`; 0 to 3; used when effects = true and bloom = true)
  - `bloomRadius` (slider; default `0.4`; 0 to 1; used when effects = true and bloom = true)
  - `bloomThreshold` (slider; default `0.8`; 0 to 1; used when effects = true and bloom = true)
  - `dof` (toggle; default `false`; used when effects = true)
  - `focus` (number; default `5`; 0.01 to 1000; used when effects = true and dof = true)
  - `aperture` (slider; default `0.5`; 0 to 10; used when effects = true and dof = true)
  - `maxBlur` (slider; default `0.01`; 0 to 0.05; used when effects = true and dof = true)
  - `ao` (toggle; default `false`; used when effects = true)
  - `aoRadius` (slider; default `0.5`; 0.01 to 4; used when effects = true and ao = true)
  - `aoIntensity` (slider; default `1`; 0 to 1; used when effects = true and ao = true)
  - `vignette` (toggle; default `false`; used when effects = true)
  - `vignetteAmount` (slider; default `1`; 0 to 2; used when effects = true and vignette = true)
- Tips:
  - Increase width and height for sharper output, but watch performance on complex scenes.
  - Turn on Include Depth for a second picture out of Depth, where nearer is brighter: mix it in as fog, find edges in it, or drive a Displacement. Set Depth Range to about how far your scene reaches, so its greys are spread over it.
  - Connect the texture output to an image display or further processing nodes.
  - Tone Mapping (ACES, AgX, Neutral) squeezes bright lights into range; Exposure brightens or darkens before it.
  - Turn on Effects for Bloom, Depth of Field, Ambient Occlusion and Vignette. They run on the GPU next to the scene, so they can read its depth; each costs frame time, so turn on only what you use.
  - Enter VR or Enter AR (in a headset’s browser, while playing) puts you in the scene: you stand on the ground below the camera, facing where it looks. In AR the room shows through instead of the background. Press again, or take the headset off, to leave. Effects and tone mapping are left out in the headset.
  - Wire XR Input into the scene for your head, controllers and hands: a hand can be a Physics Body that Follows its position.

### `scene-3d` (Scene 3D)

Acts as the root container that holds all 3D objects, lights, and groups. Every 3D pipeline starts here. Connect objects to the input and pass the scene output to Render 3D along with a camera.

- Inputs:
  - `objects` object3d (takes several wires)
- Outputs:
  - `scene` scene3d
- Controls:
  - `backgroundColor` (color; default `#000000`)
  - `showGrid` (toggle; default `false`)
- Tips:
  - Enable Show Grid during development to help with object placement and scale reference.
  - Set the background color to match your intended environment before adding lights.
  - Connect multiple objects to the objects input; the node accepts several connections.

### `sphere-3d` (Sphere 3D)

Creates a sphere mesh with configurable radius and segment counts. Higher segment values produce smoother surfaces. It is a good primitive for testing materials and lighting setups.

- Inputs:
  - `radius` number
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `radius` (number; default `0.5`)
  - `widthSegments` (number; default `32`; 3 to 64)
  - `heightSegments` (number; default `16`; 2 to 32)
  - `color` (color; default `#808080`)
- Tips:
  - Use 32 width segments and 16 height segments as a balanced default for most use cases.
  - Lower segment counts intentionally for a faceted, low-poly look.
  - Connect a Material 3D with high metalness and low roughness to see clear environment reflections.

### `splat-3d` (Gaussian Splat)

Shows a Gaussian splat in Scene 3D: a scan made of millions of soft, coloured blobs that looks like a photo from every side. Load a .ply, .spz, .splat, .ksplat or .sog from a URL or your library (Polycam, Scaniverse, Luma, KIRI Engine, Postshot and 3DGS training export these), or try the Galaxy sample. Wire Object into Scene 3D, through Transform 3D to move it. Splats mix with meshes, lights don't change them (their light is baked in), and several splats in one scene sort together. Drawn by Spark, which loads with the first Gaussian Splat node.

- Inputs:
  - `url` string: Overrides the URL control
- Outputs:
  - `object` object3d
  - `count` number: How many splats it has
  - `status` string
- Controls:
  - `url` (text; default `""`)
  - `file` (asset-picker; default —): A splat file from your library, or the Galaxy sample; a URL overrides it
  - `format` (select; default `auto`; one of `auto` (Auto), `ply` (PLY), `spz` (SPZ), `splat` (SPLAT), `ksplat` (KSPLAT), `sog` (SOG (PlayCanvas))): Auto reads it from the file (and its name for .splat and .ksplat); choose one when a URL doesn't say
  - `flip` (toggle; default `true`): Most scans come in upside down (their y points down); turn this off if yours stands the right way up
  - `scale` (number; default `1`; 0.001 to 1000)
  - `opacity` (slider; default `1`; 0 to 1)
  - `tint` (color; default `#ffffff`): Multiplies every splat’s colour
- Tips:
  - If it comes in upside down, toggle Flip Upright; scans' sizes vary, so set Scale (or move the camera) to frame it.
  - Big scans are millions of splats: a phone may need a smaller one. Splats shows how many there are.
  - Host files where CORS allows them (or put them in your library): a page on another site can only load what that site allows.
  - Opacity fades it in and out; Tint multiplies its colours (white leaves them as scanned).

### `spot-light-3d` (Spot Light)

Projects a cone of light from a point toward a target, like a stage spotlight or flashlight. The angle and penumbra controls shape the cone edge. Supports shadow casting for dramatic, focused lighting.

- Inputs:
  - `intensity` number
  - `color` data: A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `light` light3d
  - `object` object3d
- Controls:
  - `color` (color; default `#ffffff`)
  - `intensity` (slider; default `1`; 0 to 5)
  - `distance` (number; default `0`; 0 to …)
  - `angle` (slider; default `30`; 1 to 90)
  - `penumbra` (slider; default `0.1`; 0 to 1)
  - `decay` (number; default `2`; 0 to 5)
  - `posX` (number; default `0`)
  - `posY` (number; default `5`)
  - `posZ` (number; default `0`)
  - `targetX` (number; default `0`)
  - `targetY` (number; default `0`)
  - `targetZ` (number; default `0`)
  - `castShadow` (toggle; default `true`)
- Tips:
  - Increase penumbra toward 1 for a soft-edged falloff at the cone boundary.
  - Narrow the angle to create a tight, focused beam for dramatic highlights.
  - Aim the target position at the object you want to emphasize in the scene.

### `text-3d` (Text 3D)

Turns words into solid 3D letters you can light, spin and fly through: titles, logos, lyrics, numbers that change. Size is the height of the letters, Depth how thick they are, and Bevel rounds their edges. The built-in font is JetBrains Mono; put the URL of any TTF, OTF or WOFF file in Font URL to use another. Wire a String into Text to change the words live.

- Inputs:
  - `text` string: Overrides the Text control
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `text` (text; default `LATCH`; multi-line): The words; a new line starts another row
  - `size` (number; default `0.5`; 0.01 to 100)
  - `depth` (number; default `0.12`; 0 to 100): How thick the letters are
  - `align` (select; default `center`; one of `left` (Left), `center` (Center), `right` (Right))
  - `bevel` (toggle; default `false`): Round the edges of the letters
  - `curveSegments` (number; default `6`; 1 to 32): Steps along each curve: more is rounder and heavier
  - `font` (text; default `""`): A TTF, OTF or WOFF file to use instead of the built-in JetBrains Mono
  - `color` (color; default `#e8e8e8`)
- Tips:
  - Wire a counter or a clock through a Format node into Text for a 3D scoreboard or countdown.
  - A new line in the text starts another row; Align lines them up left, centre or right.
  - Changing the words rebuilds the letters: fine a few times a second, heavy every frame for long text.
  - Free fonts to try: Google Fonts lets you download TTF files (check each font's licence).

### `torus-3d` (Torus 3D)

Creates a torus (donut-shaped) mesh defined by an outer radius and a tube radius. Segment controls let you balance visual smoothness against performance.

- Inputs:
  - `radius` number
  - `tube` number
  - `material` material3d
  - `posX` number
  - `posY` number
  - `posZ` number
- Outputs:
  - `object` object3d
- Controls:
  - `radius` (number; default `0.5`)
  - `tube` (number; default `0.2`)
  - `radialSegments` (number; default `16`; 2 to 32)
  - `tubularSegments` (number; default `100`; 3 to 200)
  - `color` (color; default `#808080`)
- Tips:
  - Set tube radius close to the main radius for a thick ring, or very small for a thin hoop.
  - Reduce radial segments to 6 or 8 for a stylized hexagonal or octagonal ring.
  - Apply a Transform 3D to tilt the torus for use as a ring, halo, or orbit path.

### `transform-3d` (Transform 3D)

Applies position, rotation, and scale to any 3D object without modifying the original geometry. Chain multiple transforms or drive inputs with animated values for motion. The transform output can also be reused by other nodes.

- Inputs:
  - `object` object3d
  - `posX` number
  - `posY` number
  - `posZ` number
  - `rotX` number
  - `rotY` number
  - `rotZ` number
  - `scaleX` number
  - `scaleY` number
  - `scaleZ` number
- Outputs:
  - `object` object3d
  - `transform` transform3d
- Controls:
  - `posX` (number; default `0`)
  - `posY` (number; default `0`)
  - `posZ` (number; default `0`)
  - `rotX` (number; default `0`)
  - `rotY` (number; default `0`)
  - `rotZ` (number; default `0`)
  - `scaleX` (number; default `1`)
  - `scaleY` (number; default `1`)
  - `scaleZ` (number; default `1`)
- Tips:
  - Connect an LFO or time node to rotation inputs for continuous spinning animations.
  - Stack transforms by feeding one transform output into the next for complex motion.
  - Use non-uniform scale (different X, Y, Z) to stretch primitives into new shapes.

## Connectivity nodes (`connectivity`)

### `ble` (Bluetooth LE)

A simplified all-in-one Bluetooth LE node that handles scanning, connecting, and reading a single characteristic. Good for quick prototyping when you only need one value from one device. For more complex setups with multiple characteristics, use the dedicated BLE Scanner, Device, and Characteristic nodes instead.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs:
  - `send` data
- Outputs:
  - `value` number
  - `text` string
  - `rawValue` data
  - `deviceName` string
  - `connected` boolean
  - `error` string
- Controls:
  - `serviceUUID` (text; default `""`)
  - `characteristicUUID` (text; default `""`)
  - `connect` (toggle; default `false`)
- Tips:
  - Enter both the service UUID and characteristic UUID before toggling Connect.
  - Use the dedicated BLE Scanner and BLE Characteristic nodes for multi-characteristic workflows.
  - Send takes text (sent as UTF-8), bytes, a number (one byte, 0–255), a list of numbers (one byte each) or true/false (1/0). It sends when the value changes.

### `http-request` (HTTP Request)

Makes HTTP and REST API requests with support for all standard methods and optional request templates. You can use a shared connection for base URL and authentication, or specify a full URL directly. Responses are output as parsed data along with the status code. A request runs in the background, so the flow keeps running while it waits: Loading is on until the response arrives, the last response stays on the outputs meanwhile, and a Fetch while a request is in flight is ignored. Stop cancels a request in flight.

- Inputs:
  - `connectionId` string
  - `templateId` string
  - `params` data
  - `url` string
  - `headers` data
  - `body` data
  - `trigger` trigger
- Outputs:
  - `response` data
  - `status` number
  - `error` string
  - `loading` boolean
- Controls:
  - `connectionId` (connection; default `""`)
  - `templateId` (template-select; default `""`)
  - `url` (text; default `""`; used when templateId = "")
  - `method` (select; default `GET`; one of `GET`, `POST`, `PUT`, `DELETE`, `PATCH`; used when templateId = "")
  - `timeout` (number; default `30000`; 1000 to 120000)
- Tips:
  - Use a connection with templates for APIs you call repeatedly to avoid duplicating URL and header configuration.
  - Put an API key in the connection's Headers: it is hidden once saved, and sent only to that connection's own address.
  - Connect a trigger node to control when the request fires rather than letting it run on every input change.
  - Check the Loading output to show a spinner or disable controls while a request is in flight.

### `midi-file-player` (MIDI File Player)

Plays a Standard MIDI File (.mid): every note and controller in it comes out as the same outputs MIDI In gives (Note, Velocity, Note hit, Held notes, CC), in time, so a song can drive an instrument, a visual or anything else in LATCH. It can also send the file to a MIDI device to play a hardware or software synth. Choose the file's tempo or your own BPM, loop it, and pick one track or channel.

Also listed under `audio`, `timing` in the palette.

- Inputs:
  - `play` trigger: From the top
  - `stop` trigger
  - `bpm` number: Overrides the BPM control (with Tempo set to BPM)
  - `file` string: A MIDI file asset or URL, used instead of the controls (from Audio to MIDI)
- Outputs:
  - `note` number: The last note played (60 = middle C)
  - `velocity` number: 0–1; 0 once the note is released
  - `hit` trigger: Fires for every note played
  - `noteOn` boolean: On while any note is held (into an instrument's Gate)
  - `held` array: Every note sounding now, lowest first
  - `cc` number: The last controller moved
  - `ccValue` number: 0–1
  - `beat` number: Position in quarter notes
  - `progress` number: 0–1 through the file
  - `playing` boolean
  - `ended` trigger: Fires when the file ends (not when looping)
  - `bpm` number: The tempo it plays at
  - `tracks` array: The file's track names
- Controls:
  - `file` (asset-picker; default —): A .mid file from your assets, or a sample
  - `url` (text; default `""`): A .mid file on the web (used instead of the asset)
  - `tempo` (select; default `file`; one of `file` (From the file), `bpm` (BPM)): The file's own tempo, or a BPM (tempo changes in the file keep their proportions)
  - `bpm` (number; default `120`; 20 to 300; used when tempo = bpm): Tempo when Tempo is BPM
  - `loop` (toggle; default `true`): Start again at the end
  - `autoPlay` (toggle; default `true`): Start as soon as the flow plays and the file is loaded
  - `track` (number; default `0`; 0 to 64): 0 = every track; 1, 2… = only that track
  - `channel` (number; default `0`; 0 to 16): 0 = every channel; 1–16 = only that one
  - `output` (select; default `none`; one of `none` (Outputs only), `midi` (Also to a MIDI device)): Also play the file on a MIDI device (a synth, a DAW)
  - `outDevice` (select; default `""`; used when output = midi): Which device plays it
- Tips:
  - Note and Note hit into a Bellows Instrument or SoundFont play the file with LATCH's own sounds; Held notes into Notes plays chords.
  - Track and Channel pick one part: a drum track to drive visuals, the melody to an instrument.
  - MIDI File Recorder makes files this can play (turn on Add to assets there).
  - Progress into a timeline or a colour ramp shows where in the song you are.

### `midi-file-recorder` (MIDI File Recorder)

Records a performance to a Standard MIDI File (.mid): what you play on a MIDI controller (notes, knobs, pitch bend, aftertouch), and notes from the flow through Note and Gate (a generative melody, a sequencer). Record and Stop with the buttons or triggers; the take is written when it ends (also on Stop of the flow, or deleting the node) and downloaded, kept for Save, or added to your assets. Open it in any DAW, or play it back with MIDI File Player.

Also listed under `outputs` in the palette.

- Inputs:
  - `note` number: A note from the flow, recorded while Gate is on (0–127)
  - `velocity` number: 0–1 (or 1–127); 0.8 when not wired
  - `gate` boolean: Holds Note: on starts it, off ends it
  - `record` trigger
  - `stop` trigger
- Outputs:
  - `recording` boolean
  - `seconds` number
  - `events` number: Notes and controller moves recorded so far
  - `file` string: The last file's name
  - `done` trigger: Fires when a take has been written
  - `status` string
- Controls:
  - `source` (select; default `midi`; one of `midi` (MIDI input and wired notes), `wired` (Wired notes only)): A MIDI controller, or only the notes wired in
  - `inDevice` (select; default `""`; used when source = midi): Which MIDI device to record
  - `bpm` (number; default `120`; 20 to 300): The tempo written in the file, so beats line up in a DAW
  - `filename` (text; default `latch-midi-{date}-{time}`): {date} and {time} are filled in; .mid is added
  - `autoDownload` (toggle; default `true`): Save each take when it ends; off keeps it until you press Save
  - `toAssets` (toggle; default `false`): Also keep each take in the asset library (a MIDI File Player can then play it)
- Tips:
  - Wire a Melody Walk or Arpeggiator's Note and Gate in to keep a generative take you liked.
  - Set BPM to the tempo you played at so the notes land on the DAW's grid.
  - Add to assets, then pick the file in a MIDI File Player to loop what you just played.

### `midi-output` (MIDI Output)

Sends MIDI to synths, drum machines, lighting desks and other software. Notes play from Send (for Length) or are held while Gate is on; CC, pitch bend and aftertouch go out whenever their value changes; program changes when the number changes or on Send. Pick a Device, or send to the first one.

Needs a MIDI device and the desktop app or a browser with Web MIDI. Also listed under `outputs` in the palette.

- Inputs:
  - `note` number: MIDI note, 0–127 (60 = middle C)
  - `velocity` number: 0–1 (0.8 when not wired)
  - `trigger` trigger: Plays the note for Length; for Program, sends it now
  - `gate` boolean: Holds the note down while on
  - `value` number: 0–1, sent when it changes
  - `bend` number: −1…1, sent when it changes
  - `program` number: 0–127, sent when it changes
- Outputs:
  - `connected` boolean: A matching device is plugged in
  - `device` string: The device's name
- Controls:
  - `device` (select; default `""`): Which synth or app to send to; First MIDI output takes the first one
  - `channel` (number; default `0`; 0 to 15)
  - `messages` (select; default `note`; one of `note` (Notes), `cc` (CC (knob or fader)), `bend` (Pitch Bend), `program` (Program change), `pressure` (Aftertouch)): What to send
  - `length` (number; default `100`; 1 to 60000; used when messages = note): How long Send holds a note
  - `controller` (number; default `1`; 0 to 127; used when messages = cc): 0–127 (1 = mod wheel, 7 = volume, 74 = brightness)
- Tips:
  - A Step Sequencer or Euclidean into Send and a Scale Quantize into Note plays a hardware synth.
  - An LFO into Value with Send set to CC sweeps a synth's filter (CC 74 on many synths).
  - Channel is zero-based: 0 here is "Channel 1" on most hardware.
  - Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.

### `mqtt` (MQTT)

Publishes and subscribes to MQTT topics using a shared connection. Incoming messages appear on the Message output along with the topic they arrived on. Supports QoS levels 0, 1, and 2 for different delivery guarantees.

- Inputs:
  - `connectionId` string
  - `topic` string
  - `publish` data
  - `trigger` trigger
- Outputs:
  - `message` data
  - `topic` string
  - `received` trigger: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts)
  - `messages` array: Everything that arrived since the last frame, oldest first
  - `dropped` number: Messages lost because the queue was full (Every message)
  - `connected` boolean
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `topic` (text; default `clasp/data`)
  - `qos` (select; default `0`; one of `undefined`, `undefined`, `undefined`)
  - `deliver` (select; default `latest`; one of `latest` (Latest), `every` (Every message)): Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).
- Tips:
  - Use QoS 0 for high-throughput sensor data where occasional lost messages are acceptable.
  - Use QoS 2 when every message must be delivered exactly once.
  - Connect the Topic output to a monitor node to debug which topics are active.

### `osc` (OSC)

Sends and receives Open Sound Control messages over a WebSocket bridge. You specify a host, port, and OSC address pattern. Incoming messages are split into their address and argument components for easy downstream processing.

- Inputs:
  - `host` string
  - `port` number
  - `address` string
  - `send` data
- Outputs:
  - `address` string
  - `args` data
  - `value` number
  - `received` trigger: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts)
  - `messages` array: Everything that arrived since the last frame, oldest first
  - `dropped` number: Messages lost because the queue was full (Every message)
  - `connected` boolean
  - `error` string
- Controls:
  - `host` (text; default `localhost`)
  - `port` (number; default `8080`; 1 to 65535)
  - `address` (text; default `/clasp`)
  - `deliver` (select; default `latest`; one of `latest` (Latest), `every` (Every message)): Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).
  - `connect` (toggle; default `true`)
- Tips:
  - Make sure an OSC-to-WebSocket bridge is running on the target host and port.
  - Use address patterns like /mixer/fader1 to target specific parameters.
  - Connect the Value output to a gain or expression node for real-time parameter control.

### `serial` (Serial Port)

Communicates with hardware over a serial port using the Web Serial API. Received data is available as raw bytes, parsed lines, or a numeric value. Common uses include reading from Arduino boards, microcontrollers, and other serial peripherals.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `send` string
- Outputs:
  - `data` string
  - `line` string: The line delivered this frame (Deliver: the latest, or every line in turn)
  - `value` number
  - `received` trigger: Pulses for each line delivered (in Latest, once a frame when any arrived)
  - `lines` array: Every complete line since the last frame, oldest first
  - `dropped` number: Lines lost because the queue was full (Every message)
  - `connected` boolean
  - `error` string
- Controls:
  - `baudRate` (select; default `9600`; one of `undefined`, `undefined`, `undefined`, `undefined`, `undefined`)
  - `connect` (toggle; default `false`)
  - `deliver` (select; default `latest`; one of `latest` (Latest), `every` (Every message)): Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).
- Tips:
  - Select 115200 baud when working with modern Arduino boards that default to that speed.
  - Use the Line output for line-delimited protocols like those from many sensor boards; Lines has every line that arrived since the last frame.
  - Send text commands through the Send input to control serial devices interactively.

### `websocket` (WebSocket)

Opens a persistent WebSocket connection for real-time bidirectional messaging. Uses a shared connection from the ConnectionManager so multiple nodes can share the same socket. Incoming messages appear on the Message output and you can send data through the Send input.

- Inputs:
  - `connectionId` string
  - `send` data
  - `trigger` trigger
- Outputs:
  - `message` data
  - `received` trigger: Pulses for each message delivered (in Latest, when any arrived; never two frames running, so each pulse counts)
  - `messages` array: Everything that arrived since the last frame, oldest first
  - `dropped` number: Messages lost because the queue was full (Every message)
  - `connected` boolean
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `deliver` (select; default `latest`; one of `latest` (Latest), `every` (Every message)): Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).
- Tips:
  - Use a shared connection ID to let multiple WebSocket nodes share a single socket.
  - Connect a trigger to the Send Trigger input to control when outgoing messages are dispatched.
  - Pair with json-parse to decode structured messages arriving as JSON strings.

## Devices nodes (`devices`)

### `ble-characteristic` (BLE Characteristic)

Reads, writes, and subscribes to individual BLE characteristic values. Pair a device on the node (or wire a BLE Device), and it discovers the device's services and characteristics for you — pick them from the dropdowns by name instead of typing UUIDs. Notifications push updated values as they arrive.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs:
  - `device` data
  - `read` trigger
  - `write` data
  - `writeTrigger` trigger
- Outputs:
  - `value` any
  - `rawValue` data
  - `text` string
  - `formatted` string
  - `notified` trigger
  - `properties` data
  - `error` string
- Controls:
  - `deviceId` (ble-pair; default `""`)
  - `serviceUUID` (text; default `""`)
  - `characteristicUUID` (text; default `""`)
  - `dataFormat` (select; default `auto`; one of `auto` (Auto (Use Profile)), `uint8` (Unsigned 8-bit), `int8` (Signed 8-bit), `uint16` (Unsigned 16-bit), `int16` (Signed 16-bit), `uint32` (Unsigned 32-bit), `int32` (Signed 32-bit), `float32` (Float 32-bit), `float64` (Float 64-bit), `utf8` (UTF-8 String), `raw` (Raw Bytes))
  - `enableNotifications` (toggle; default `true`)
  - `continuous` (toggle; default `false`)
- Tips:
  - Click "Pair device…" on the node to bind a device directly — no separate BLE Scanner/Device node needed.
  - Once connected, choose the Service then the Characteristic from the dropdowns; R/W/N badges show what each supports.
  - Enable notifications to receive continuous updates without polling; use Auto format for standard Bluetooth SIG profiles.

### `ble-device` (BLE Device)

Connects to a specific Bluetooth LE device and enumerates its services and characteristics. Pass in a device reference from a BLE Scanner node, and this node manages the connection lifecycle including optional auto-reconnect.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs:
  - `device` data
  - `connect` trigger
  - `disconnect` trigger
- Outputs:
  - `services` data
  - `characteristics` data
  - `deviceName` string
  - `deviceId` string
  - `connected` boolean
  - `status` string
  - `error` string
- Controls:
  - `autoConnect` (toggle; default `false`)
  - `autoReconnect` (toggle; default `true`)
  - `serviceUUID` (text; default `""`)
- Tips:
  - Enable Auto Reconnect to recover from dropped connections without manual intervention.
  - Use the Service UUID filter to limit enumeration to a single service for faster discovery.
  - Check the Connected output to gate downstream logic on active connection state.

### `ble-scanner` (BLE Scanner)

Scans for nearby Bluetooth LE devices and lets the user select one. You can filter by standard service types, a custom UUID, or a device name prefix. The selected device reference is passed to a BLE Device node for connection.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs:
  - `trigger` trigger
- Outputs:
  - `device` data
  - `deviceName` string
  - `deviceId` string
  - `scanning` boolean
  - `status` string
  - `error` string
- Controls:
  - `serviceFilter` (select; default `any`; one of `any` (Any Device), `---standard` (--- Standard Services ---), `180d` (Heart Rate Monitor), `180f` (Battery Service), `180a` (Device Information), `181a` (Environmental Sensing), `1816` (Cycling Speed & Cadence), `1814` (Running Speed & Cadence), `---custom` (--- Custom ---), `custom` (Custom UUID))
  - `customServiceUUID` (text; default `""`)
  - `nameFilter` (text; default `""`)
  - `deviceId` (text; default `""`)
- Tips:
  - Use a service filter to narrow results to relevant devices and speed up discovery.
  - Set a name prefix filter when multiple devices of the same type are nearby.
  - Trigger a new scan whenever you need to refresh the list of available devices.
  - The Scan trigger must come from a user action (e.g. a Button click) — Web Bluetooth blocks automated scans. For a pre-bound device, use the header's "Add Bluetooth Device" panel instead.

### `muse-eeg` (Muse EEG)

Streams live EEG from a Muse 2 headband: four raw electrode channels (TP9/AF7/AF8/TP10), δ/θ/α/β/γ band powers, blink and jaw-clench triggers, focus (β/α) and calm (α/θ) indices, per-electrode contact quality, and battery. Pair the headband with the "Add Bluetooth Device" panel, then Play.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs: none
- Outputs:
  - `TP9` number
  - `AF7` number
  - `AF8` number
  - `TP10` number
  - `delta` number
  - `theta` number
  - `alpha` number
  - `beta` number
  - `gamma` number
  - `focus` number
  - `calm` number
  - `blink` trigger
  - `clench` trigger
  - `contact` data
  - `battery` number
  - `eeg` data: Every sample since the last frame from all four electrodes, 256 a second: wire it into EEG Classify.
- Controls:
  - `deviceId` (ble-pair; default `""`)
  - `preset` (select; default `p50`; one of `p50` (p50 — EEG + PPG), `p21` (p21 — EEG only), `p20` (p20 — EEG (low power)))
  - `blinkThreshold` (number; default `110`; 20 to 400)
  - `clenchThreshold` (number; default `3`; 1.5 to 8)
  - `bandMode` (select; default `absolute`; one of `absolute` (Absolute (µV²)), `relative` (Relative (0–1)))
- Tips:
  - Click "Pair device…" on this node to bind a Muse, or use the "Add Bluetooth Device" panel (Bluetooth icon in the header) to drop a pre-bound node.
  - Watch the head map: the electrode halos fill in as contact improves. Green ≈ good contact.
  - Blink and Jaw Clench are trigger outputs — wire them to fire events; tune their thresholds if they miss or double-fire.

### `neosensory-buzz` (Neosensory Buzz)

Drives a Neosensory Buzz haptic wristband over Bluetooth. Four motor inputs (0–1) map to the four LRAs and stream live, so vibration can follow audio, an LFO, EEG, or any signal. A Pulse trigger fires a short tap; battery, button presses, and an experimental LED colour are exposed too.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge).

- Inputs:
  - `motor1` number
  - `motor2` number
  - `motor3` number
  - `motor4` number
  - `motors` data
  - `intensity` number
  - `pulse` trigger
  - `led` string
- Outputs:
  - `connected` boolean
  - `battery` number
  - `button` trigger
  - `status` string
  - `error` string
- Controls:
  - `deviceId` (ble-pair; default `""`)
  - `minIntensity` (number; default `0.12`; 0 to 1)
  - `maxIntensity` (number; default `1`; 0 to 1)
  - `closedLoop` (toggle; default `false`)
- Tips:
  - Click "Pair device…" on this node to bind your Buzz, then press Play.
  - Wire an audio level or LFO into the motor inputs for continuous haptics; use Pulse for discrete taps.
  - Min/Max Intensity set the byte range each 0–1 value maps into — raise Min if low values feel like nothing.
  - Closed-loop LRA is louder but can damage the motors at high intensity — leave it off unless you know why.

### `thermal-printer` (Thermal Printer)

Prints an image, a live texture (shader/webcam/render), or text to a Bluetooth thermal printer: cat printers (GB01, GT01, MX, YT), Phomemo M02/T02, YHK / WalkPrint, LuckPrinter rebrands (ORGBRO X3 Pods) and ESC/POS BLE-serial printers. The preview shows the exact 1-bit dithered output; trigger Print to send it.

Needs a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge). Also listed under `outputs` in the palette.

- Inputs:
  - `image` texture
  - `text` string
  - `print` trigger
  - `feed` trigger
- Outputs:
  - `connected` boolean
  - `ready` boolean
  - `printing` boolean
  - `status` string
  - `error` string
- Controls:
  - `deviceId` (ble-pair; default `""`)
  - `protocol` (select; default `auto`; one of `auto` (Auto), `escpos` (ESC/POS), `phomemo` (Phomemo (M02, T02)), `cat` (Cat printer (GB01, GT01, MX, YT)), `mxw` (Cat printer, MXW01), `yhk` (YHK / WalkPrint), `luck` (LuckPrinter (Lujiang rebrands))): The language it speaks. Auto goes by its name and service: YHK… is YHK, GB01 and MX are cat printers, FF00 is Phomemo
  - `transport` (select; default `auto`; one of `auto` (Auto), `cat` (Cat (AE30)), `phomemo` (Phomemo (FF00)), `fff0` (ESC/POS (FFF0)), `x18f0` (ESC/POS (18F0)), `issc` (BLE serial (ISSC)), `nus` (Nordic UART), `hm10` (BLE serial (HM-10))): The Bluetooth service it prints over. Auto takes the first it has
  - `flip` (toggle; default `false`): Turn the print over, if it comes out upside down
  - `darkness` (slider; default `50`; 1 to 100): Print heat or density: darker is slower
  - `pace` (select; default `28`; one of `12` (Fast), `18` (Normal), `28` (Reliable), `44` (Slowest)): Time between chunks sent: if the bottom of a print breaks into noise, go slower
  - `width` (select; default `384`; one of `384` (384 px (58 mm)), `576` (576 px (80 mm)))
  - `dither` (select; default `floyd`; one of `floyd` (Floyd–Steinberg), `atkinson` (Atkinson), `ordered` (Ordered), `threshold` (Threshold))
  - `threshold` (number; default `128`; 1 to 254)
  - `fontSize` (number; default `24`; 10 to 64)
  - `feedLines` (number; default `3`; 0 to 40)
- Tips:
  - Click "Pair device…" on this node to bind a printer, or use the "Add Bluetooth Device" panel to drop a pre-bound node.
  - Wire a shader or webcam texture into Image to print live visuals; try the Atkinson dither for photos.
  - The preview IS the print — what you see dithered is exactly what the printer lays down.
  - The line under the title names the printer and how LATCH talks to it. If nothing prints, try another Printer; if it prints upside down, turn on Flip 180°; if the bottom breaks into noise, set Pace slower.
  - Darkness sets the heat on cat printers, the density on ESC/POS, YHK and LuckPrinter ones; the MXW01 has no setting LATCH knows of.
  - A printer paired before LATCH knew its service may need pairing again, so the browser lets LATCH use it.
  - Print takes the picture there at the press. Pressed while the printer is connecting or busy, it prints next; pressed again before then, the latest press is the one it prints.

## CLASP nodes (`clasp`)

### `clasp-bundle` (CLASP Bundle)

Sends multiple CLASP messages as a single atomic bundle so they are applied together on the server. You can optionally schedule the bundle to execute at a specific timestamp for sample-accurate coordination. This is useful when several parameters must change in lockstep.

- Inputs:
  - `connectionId` string
  - `messages` data
  - `at` number
  - `trigger` trigger
- Outputs:
  - `sent` boolean
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
- Tips:
  - Use the Schedule At input to synchronize bundle execution with other timed events.
  - Build the messages array using upstream nodes before connecting it to the Messages input.
  - Pair with a CLASP Connection node to supply the Connection ID.

### `clasp-connection` (CLASP Connection)

Establishes and manages a named CLASP WebSocket connection that other CLASP nodes can share. Each connection has a unique ID so multiple nodes can reference the same session. Supports token-based authentication and automatic reconnection.

- Inputs:
  - `url` string
  - `connect` trigger
  - `disconnect` trigger
- Outputs:
  - `connected` boolean
  - `status` string
  - `error` string
  - `session` string
  - `connectionId` string
- Controls:
  - `connectionId` (text; default `default`)
  - `url` (text; default `ws://localhost:7330`)
  - `name` (text; default `latch`)
  - `token` (text; default `""`)
  - `autoConnect` (toggle; default `true`)
  - `autoReconnect` (toggle; default `true`)
  - `reconnectDelay` (number; default `5000`; 1000 to 60000)
- Tips:
  - Give each connection a meaningful ID so other CLASP nodes can find it easily.
  - Enable Auto Reconnect for long-running installations that need to survive network interruptions.
  - Use the Token field when connecting to a server that requires authentication.
  - If the relay refuses the token (CLASP error 300, or 302 when it has expired), the connection stops trying and shows the error: change the token, or press Connect to try again.

### `clasp-emit` (CLASP Emit)

Sends a one-shot CLASP event to a specified address. Events are fire-and-forget signals that do not persist state on the server. Use this for cues, triggers, and other momentary actions.

- Inputs:
  - `connectionId` string
  - `address` string
  - `payload` any
  - `trigger` trigger
- Outputs:
  - `sent` boolean
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `address` (text; default `/event`)
- Tips:
  - Connect a trigger input to control exactly when the event fires.
  - Use address patterns like /cue/fire to organize events by category.
  - Attach a payload for events that need to carry data along with the trigger.

### `clasp-gesture` (CLASP Gesture)

Receives gesture input signals such as touch, pen, and motion events from a CLASP server. Outputs include X/Y coordinates, pressure, pointer phase, and pointer type. Use it to build interactive control surfaces or visualizations driven by remote input.

- Inputs:
  - `connectionId` string
- Outputs:
  - `x` number
  - `y` number
  - `pressure` number
  - `phase` string
  - `pointerType` string
  - `updated` boolean
- Controls:
  - `connectionId` (connection; default `""`)
  - `pattern` (text; default `/gesture/**`)
- Tips:
  - Use the pattern field to filter for specific gesture paths like /gesture/pen/**.
  - Check the Phase output to distinguish between start, move, and end events.
  - Combine pressure output with a gain node to create pressure-sensitive controls.

### `clasp-get` (CLASP Get)

Fetches the current value of a single CLASP parameter on demand. Unlike Subscribe, this performs a one-time read each time it is triggered. Use it when you need a snapshot of a parameter rather than continuous updates.

- Inputs:
  - `connectionId` string
  - `address` string
  - `trigger` trigger
- Outputs:
  - `value` any
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `address` (text; default `/param`)
- Tips:
  - Connect a trigger node to poll the value at specific intervals or on user action.
  - Use CLASP Subscribe instead if you need real-time continuous updates.
  - Check the Error output to handle cases where the address does not exist.

### `clasp-set` (CLASP Set)

Writes a value to a CLASP parameter address. The value persists on the server until changed again, making this the right choice for durable state like brightness levels or configuration values. Pair with CLASP Subscribe on other clients to observe the change.

- Inputs:
  - `connectionId` string
  - `address` string
  - `value` any
  - `trigger` trigger
- Outputs:
  - `sent` boolean
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `address` (text; default `/param`)
- Tips:
  - Use the trigger input to control exactly when the value is written.
  - Combine with an expression node to transform values before sending.
  - Use CLASP Emit instead when you need a fire-and-forget event that does not persist.

### `clasp-stream` (CLASP Stream)

Sends high-rate continuous data to a CLASP address. Unlike Set, stream messages are optimized for throughput and do not guarantee persistence. Use this for sensor feeds, animation data, or any value that updates many times per second.

- Inputs:
  - `connectionId` string
  - `address` string
  - `value` any
- Outputs:
  - `sent` boolean
- Controls:
  - `connectionId` (connection; default `""`)
  - `address` (text; default `/stream`)
  - `enabled` (toggle; default `true`)
- Tips:
  - Disable the Enabled toggle to pause streaming without disconnecting.
  - Use CLASP Set instead when the value needs to persist on the server.
  - Keep the address consistent so subscribers can reliably receive the stream.

### `clasp-subscribe` (CLASP Subscribe)

Subscribes to one or more CLASP addresses using glob-style patterns and outputs values as they change. You can filter by signal type and throttle the update rate. The node stays subscribed for as long as the connection is active.

- Inputs:
  - `connectionId` string
  - `pattern` string
- Outputs:
  - `value` any
  - `address` string
  - `type` string
  - `revision` number
  - `subscribed` boolean
  - `updated` boolean: True on a frame a change is delivered (in Every message, once per change)
  - `messages` array: Every change since the last frame, oldest first, as { address, value }
  - `dropped` number: Changes lost because the queue was full (Every message)
- Controls:
  - `connectionId` (connection; default `""`)
  - `pattern` (text; default `/**`)
  - `types` (select; default `all`; one of `all`, `param`, `event`, `stream`, `gesture`)
  - `maxRate` (number; default `0`; 0 to 120)
  - `epsilon` (number; default `0`; 0 to 1)
  - `deliver` (select; default `latest`; one of `latest` (Latest), `every` (Every message)): Latest gives the newest message each frame. Every message queues them and gives one every other frame, in order, so none is lost in a burst (Received needs a low frame between pulses).
- Tips:
  - Use wildcard patterns like /lights/** to subscribe to everything under /lights (but not /lights itself). * stands for one segment: /param/* matches /param/a but not /param/a/b.
  - Set a Max Rate to throttle high-frequency updates and reduce CPU load.
  - Use the Change Threshold (epsilon) to ignore updates smaller than a given delta.
  - With a wildcard pattern, several addresses can change in one frame: Changes lists them all, and Deliver: Every message gives them one at a time on Value and Address.

### `clasp-video-receive` (CLASP Video Receive)

Receives a video stream from a CLASP relay room or direct address and outputs it as a texture. In Room mode, the node discovers peers and connects to the first broadcaster unless a specific Peer ID is set. In Direct Address mode, it subscribes directly to any CLASP stream address.

- Inputs:
  - `connectionId` string
  - `room` string
  - `peerId` string
  - `address` string
- Outputs:
  - `texture` texture
  - `video` video
  - `width` number
  - `height` number
  - `fps` number
  - `receiving` boolean
  - `peers` array
- Controls:
  - `connectionId` (connection; default `""`)
  - `videoMode` (select; default `room`; one of `room` (Room), `direct` (Direct Address))
  - `room` (text; default `default`; used when videoMode = room)
  - `peerId` (text; default `""`; used when videoMode = room)
  - `address` (text; default `""`; used when videoMode = direct)
  - `enabled` (toggle; default `true`)
- Tips:
  - Leave Peer ID blank to auto-select the first available broadcaster.
  - Use Direct Address mode to subscribe to any CLASP stream address without room discovery.
  - Use the Peers output to list all participants in the room.
  - Disable the Enabled toggle to stop receiving without leaving the room.

### `clasp-video-send` (CLASP Video Send)

Broadcasts a video or texture source to a CLASP relay room so other clients can receive it. Supports configurable quality presets from 480p to 1080p. You can feed in a texture or a video element as the source.

- Inputs:
  - `connectionId` string
  - `texture` texture
  - `video` video
  - `room` string
  - `start` trigger
  - `stop` trigger
- Outputs:
  - `broadcasting` boolean
  - `fps` number
  - `bitrate` number
  - `address` string
  - `error` string
- Controls:
  - `connectionId` (connection; default `""`)
  - `room` (text; default `default`)
  - `streamAddress` (text; default `""`)
  - `quality` (select; default `medium`; one of `low` (Low (480p)), `medium` (Medium (720p)), `high` (High (1080p)))
  - `enabled` (toggle; default `true`)
  - `autoStart` (toggle; default `false`)
- Tips:
  - Choose a lower quality preset on constrained networks to maintain a stable frame rate.
  - Enable Auto Start to begin broadcasting as soon as the connection is established.
  - Use the FPS and Bitrate outputs to monitor stream health in real time.
  - Leave Stream Address empty for a new one each time it starts, given at Address. Type one for a receiver in Direct Address mode to keep, such as /video/relay/my-room/stream/stage.

## Subflows nodes (`subflows`)

### `copy-index` (Copy Index)

Put it inside a subflow that a Replicator runs: it tells each copy which one it is. Index counts from 0, Count is how many copies there are, and Fraction goes from 0 for the first to 1 for the last, handy for spreading copies out or shading them from one colour to another. Outside a Replicator it is copy 0 of 1.

- Inputs: none
- Outputs:
  - `index` number: 0 for the first copy, 1 for the next …
  - `count` number: How many copies there are
  - `fraction` number: 0 for the first copy to 1 for the last
- Tips:
  - Index × spacing → Pos X lines the copies up in a row.
  - Fraction into a Color Ramp shades the copies across a gradient.
  - Fraction × 360 → an angle arranges them in a circle.

### `replicator` (Replicator)

Runs one of your subflows many times at once, each copy separately, with its own state: eight LFOs at different speeds, a row of lights, a field of shapes, a choir of voices. Inside the subflow, a Copy Index node says which copy it is (0, 1, 2 …) and Fraction (0 to 1 across the copies), so each one can be a little different. Wire a value into a port and every copy gets it; wire a list in and each copy takes its own item. Each output is a list of what every copy gave, ready for a Scene 3D, a Pack or anything that takes lists.

- Inputs: none
- Outputs: none
- Controls:
  - `subflowId` (select; default `""`; one of the id of a subflow in the same file (a flow with `"kind": "subflow"`)): The subflow every copy runs
  - `count` (number; default `4`; 1 to 64): How many copies run (up to 64)
  - `spread` (toggle; default `true`): A list wired into a port gives each copy one item (round again if there are more copies); off, every copy gets the whole list
- Tips:
  - Make the subflow first (select nodes, Ctrl+G), add a Copy Index inside, then pick it here.
  - Copy Index → Math → a position or a colour: the copies spread out on their own.
  - Wire Objects outputs straight into Scene 3D: it takes the whole list.
  - Double-click the node to edit the subflow; every copy follows.

### `subflow` (Subflow)

A subflow is part of a flow packed into one reusable node. Select some nodes and press Ctrl+G (Cmd+G on a Mac) to make one: the wires that crossed the selection become its ports. Open it with Ctrl+E to change what is inside; every Subflow node using it follows. Drop more Subflow nodes and pick the same subflow to reuse it: each runs separately, with its own state (two LFOs inside run independently).

- Inputs: none
- Outputs: none
- Controls:
  - `subflowId` (select; default `""`; one of the id of a subflow in the same file (a flow with `"kind": "subflow"`)): Which subflow this node runs. Each node runs its own copy, with its own state.
- Tips:
  - Add ports inside the subflow with Subflow Input and Subflow Output nodes; give them names and types.
  - A Subflow Input left unwired gives its Default, or nothing, so the node it feeds keeps its own setting.
  - Ctrl+Shift+G unpacks a Subflow node back into its nodes.
  - Errors inside a subflow show on the Subflow node, with the name of the node that failed.

### `subflow-input` (Subflow Input)

Defines an input port on a subflow. When a subflow is used as a node inside another flow, each Subflow Input becomes a visible input on that node. Set the port name and type so the parent flow knows what to connect.

- Inputs: none
- Outputs:
  - `value` any
- Controls:
  - `portName` (text; default `input`)
  - `portType` (select; default `any`; one of `any`, `number`, `string`, `boolean`, `trigger`, `audio`, `texture`, `data`)
  - `defaultValue` (text; default `""`)
- Tips:
  - The port name must be unique within the subflow or the inputs will collide.
  - Setting a default value lets the subflow work even when the parent leaves the input disconnected.
  - Change the port type from "any" to a specific type to enforce connection compatibility.

### `subflow-output` (Subflow Output)

Defines an output port on a subflow. When a subflow is used as a node inside another flow, each Subflow Output becomes a visible output on that node. Pair it with one or more Subflow Inputs to build reusable processing blocks.

- Inputs:
  - `value` any
- Outputs: none
- Controls:
  - `portName` (text; default `output`)
  - `portType` (select; default `any`; one of `any`, `number`, `string`, `boolean`, `trigger`, `audio`, `texture`, `data`)
- Tips:
  - Give each output a descriptive port name so the parent flow is easy to read.
  - You can have multiple outputs to return different signals from the same subflow.

## String nodes (`string`)

### `string-case` (String Case)

Converts a string between different casing conventions. Supports uppercase, lowercase, title case, camelCase, snake_case, and kebab-case. Useful for formatting identifiers, labels, or display text.

- Inputs:
  - `input` string
- Outputs:
  - `result` string
- Controls:
  - `mode` (select; default `UPPER`; one of `UPPER`, `lower`, `Title`, `camelCase`, `snake_case`, `kebab-case`)
- Tips:
  - Use snake_case or kebab-case modes to normalize user input into valid identifiers.
  - Chain with String Template to format case-converted values into larger strings.

### `string-concat` (String Concat)

Joins up to four strings together with an optional separator between them. Empty inputs are skipped. This is the simplest way to combine multiple text values into one output string.

- Inputs:
  - `a` string
  - `b` string
  - `c` string
  - `d` string
- Outputs:
  - `result` string
- Controls:
  - `separator` (text; default `""`)
- Tips:
  - Set the separator to a newline character to join lines of text.
  - Leave unused inputs disconnected and they will be ignored.

### `string-contains` (String Contains)

Checks whether a string contains a given substring and outputs a boolean result along with the index of the first match. Supports both case-sensitive and case-insensitive searching.

- Inputs:
  - `input` string
  - `search` string
- Outputs:
  - `result` boolean
  - `index` number
- Controls:
  - `search` (text; default `""`)
  - `caseSensitive` (toggle; default `true`)
- Tips:
  - Use the index output to find where the match starts, then feed it into String Slice to extract surrounding context.
  - Turn off case sensitivity when searching user-provided text.

### `string-length` (String Length)

Returns the character count of a string and a boolean indicating whether the string is empty. Useful for validation, truncation decisions, or conditional branching based on input size.

- Inputs:
  - `input` string
- Outputs:
  - `length` number
  - `isEmpty` boolean
- Tips:
  - Connect the isEmpty output to a Gate node to skip processing when there is no input.
  - Pair with String Slice to truncate strings that exceed a maximum length.

### `string-match` (Regex Match)

Tests a string against a regular expression pattern and outputs whether it matched, the full match text, and any captured groups. Supports standard JavaScript regex flags like g, i, and m.

- Inputs:
  - `input` string
- Outputs:
  - `match` boolean
  - `groups` array
  - `fullMatch` string
- Controls:
  - `pattern` (text; default `.*`)
  - `flags` (text; default `""`)
- Tips:
  - Use capture groups in your pattern to extract specific parts of the input via the groups output.
  - Add the "i" flag for case-insensitive matching.

### `string-pad` (String Pad)

Pads a string to a target length by adding characters to the start or end. Commonly used to zero-pad numbers, align columns, or produce fixed-width output strings.

- Inputs:
  - `input` string
- Outputs:
  - `result` string
- Controls:
  - `length` (number; default `10`)
  - `char` (text; default ` `)
  - `mode` (select; default `start`; one of `start`, `end`)
- Tips:
  - Set the char to "0" and mode to "start" to zero-pad numeric strings.
  - Use this after converting a number to a string to ensure consistent formatting.

### `string-replace` (String Replace)

Replaces occurrences of a search string or regex pattern within the input. Can replace the first match or all matches. The search and replace values can come from either the controls or the connected inputs.

- Inputs:
  - `input` string
  - `search` string
  - `replace` string
- Outputs:
  - `result` string
  - `_error` string
- Controls:
  - `search` (text; default `""`)
  - `replace` (text; default `""`)
  - `useRegex` (toggle; default `false`)
  - `replaceAll` (toggle; default `true`)
- Tips:
  - Enable the Use Regex toggle to use patterns like \d+ for matching numbers.
  - Connect dynamic search and replace values from other nodes to do data-driven substitution.

### `string-slice` (String Slice)

Extracts a substring from the input using start and end indices. Negative indices count from the end of the string. Also outputs the length of the extracted portion.

- Inputs:
  - `input` string
  - `start` number
  - `end` number
- Outputs:
  - `result` string
  - `length` number
- Controls:
  - `start` (number; default `0`)
  - `end` (number; default `-1`)
- Tips:
  - Set end to -1 to slice from the start index through the rest of the string.
  - Combine with String Length to dynamically calculate slice boundaries.

### `string-split` (String Split)

Splits a string into an array of parts using a separator. Outputs the array, the first element, and the total count of parts. An optional limit controls the maximum number of splits.

- Inputs:
  - `input` string
- Outputs:
  - `parts` array
  - `first` string
  - `count` number
- Controls:
  - `separator` (text; default `,`)
  - `trim` (toggle; default `false`)
  - `limit` (number; default `0`; 0 to …)
- Tips:
  - Split by newline to break multi-line text into individual lines.
  - Use the count output to determine how many tokens were found before processing the array.

### `string-starts-ends` (Starts/Ends With)

Tests whether a string starts or ends with a given substring. Outputs separate booleans for each check. Supports case-sensitive and case-insensitive comparison.

- Inputs:
  - `input` string
  - `search` string
- Outputs:
  - `startsWith` boolean
  - `endsWith` boolean
- Controls:
  - `search` (text; default `""`)
  - `caseSensitive` (toggle; default `true`)
- Tips:
  - Use this to detect file extensions by checking if a path ends with ".png" or ".jpg".
  - Connect the boolean outputs to a Gate node to route data based on prefix or suffix matches.

### `string-template` (String Template)

Builds a string by inserting input values into a template with {a}, {b}, {c}, and {d} placeholders. Accepts any input type and converts values to strings automatically. Good for composing messages, prompts, or formatted output.

- Inputs:
  - `a` any
  - `b` any
  - `c` any
  - `d` any
- Outputs:
  - `result` string
- Controls:
  - `template` (text; default `Hello {a}!`)
- Tips:
  - Use this to build prompts for the Text Generate node by inserting dynamic values into a base template.
  - Placeholders that have no connected input are replaced with an empty string.

### `string-trim` (String Trim)

Removes leading and trailing whitespace from a string. Can trim from both ends, only the start, or only the end. Helpful for cleaning up user input or text extracted from other sources.

- Inputs:
  - `input` string
- Outputs:
  - `result` string
- Controls:
  - `mode` (select; default `both`; one of `both`, `start`, `end`)
- Tips:
  - Place this after Speech to Text or any text input to strip unwanted whitespace before further processing.
  - Use the "start" or "end" mode when you only need to clean one side of the string.

## Messaging nodes (`messaging`)

### `receive` (Receive)

Listens on a named channel and outputs whatever value a Send node publishes to that channel. This lets you pass data between distant parts of a flow without drawing long connections. The "Changed" trigger fires each time a new value arrives.

- Inputs: none
- Outputs:
  - `value` any
  - `changed` trigger
- Controls:
  - `channel` (text; default `default`)
- Tips:
  - The channel name is case-sensitive, so "Volume" and "volume" are different channels.
  - Use descriptive channel names to keep large flows readable.
  - Multiple Receive nodes can listen on the same channel to fan out a value.

### `send` (Send)

Publishes a value to a named channel that any Receive node can pick up. Use it to avoid tangled connections across a large flow. With "Send on Change" enabled, it fires automatically whenever the input value updates.

- Inputs:
  - `value` any
  - `trigger` trigger
- Outputs: none
- Controls:
  - `channel` (text; default `default`)
  - `sendOnChange` (toggle; default `true`)
- Tips:
  - Disable "Send on Change" and use the trigger input when you need precise control over timing.
  - Pair with multiple Receive nodes to broadcast one value to many places at once.

## Characters nodes (`characters`)

### `avatar` (Avatar)

Loads a character from a file in your library or a URL: VRM (VRoid and most VTuber avatars), GLB or glTF (Blender and most 3D tools) or FBX (Mixamo). Every character is brought to the same standing pose and size, facing the camera with its feet on the floor, so the other Characters nodes work on any of them. Wire Object into Scene 3D. Expression sets a face (happy, sad, surprised, a mouth shape…) with Amount; Hide parts takes off glasses, a hat or anything the Parts output lists. A VRM file says who made it and whether it may be shared: the node shows it.

- Inputs:
  - `url` string: Overrides the file and the URL control
  - `expression` string: An expression name (happy, sad, aa, blink…); overrides the control
  - `amount` number: How strong the expression is, 0–1
- Outputs:
  - `object` object3d: The character: on to Scene 3D, a Clip Player or a Transform 3D
  - `ready` boolean
  - `status` string: The format and rig, Loading…, or what went wrong
  - `licence` string: What a VRM file says about using and sharing it
  - `warnings` string
  - `clips` array: The animations in the file (a Motion node plays them)
  - `parts` array: Its wardrobe parts (hair, top, shoes…), by name
  - `expressions` array: The expressions it can show (happy, aa, blink…), by name: for Speech Actions
- Controls:
  - `file` (asset-picker; default —): A .vrm, .glb or .fbx from your library, or a sample
  - `url` (text; default `""`): A model on the web (used instead of the file)
  - `expression` (select; default `neutral`; one of `neutral` (Neutral), `happy` (Happy), `angry` (Angry), `sad` (Sad), `relaxed` (Relaxed), `surprised` (Surprised), `blink` (Blink), `aa` (Mouth aa), `ih` (Mouth ih), `ou` (Mouth ou), `ee` (Mouth ee), `oh` (Mouth oh))
  - `amount` (slider; default `1`; 0 to 1)
  - `hide` (text; default `""`): Part names to hide, separated by commas (the Parts output lists them)
- Tips:
  - To try it, pick a sample in Model file: the pink and black robot (with 21 moves for Motion), Moheeb (LATCH's maker) or Boxy, a small VRM with a Hat part and happy, aa and blink expressions.
  - VRoid Hub and VRoid Studio give free VRM characters; check each one's licence before using it in public.
  - A camera at height 1.4 looking at 1.3 frames a face; at 1 looking at 0.9, the whole body.
  - A Motion node after it plays the clips in its file, or any BVH, VMD, VRMA, FBX or GLB motion: try /samples/wave.bvh.
  - For blinking, breathing and looking around without wiring anything, put an Alive after it; Lip Sync moves the mouth with a voice.

### `avatar-face` (Face → Avatar)

Puppets an avatar with your face, VTuber style. Wire a Webcam into Face Mesh, its Blendshapes and Head Rotation into this, and an Avatar into Avatar. Your smile, frown, raised brows, blinks, winks and mouth shapes become the avatar's expressions, and your head turns its head. Mirror makes it move like your reflection. Perfect Sync drives avatars that carry all 52 ARKit face shapes one by one, for the finest detail. Smoothing steadies the tracking; when your face leaves the camera, it eases back to rest.

- Inputs:
  - `object` object3d: From an Avatar (or Alive)
  - `blendshapes` data: From Face Mesh
  - `headRotation` data: From Face Mesh
- Outputs:
  - `object` object3d: The same avatar: on to Scene 3D
  - `detected` boolean: A face is being followed
- Controls:
  - `face` (toggle; default `true`): Smiles, brows, blinks, mouth and eyes
  - `perfectSync` (toggle; default `false`): For avatars with all 52 ARKit shapes: drive them one by one instead of the VRM expressions
  - `head` (toggle; default `true`)
  - `turn` (slider; default `1`; 0 to 1.5): How far the head follows yours
  - `mirror` (toggle; default `true`): Move like your reflection: turn off if it turns and winks the other way
  - `flipPitch` (toggle; default `false`): If it looks up when you look down
  - `smoothing` (slider; default `0.5`; 0 to 0.95): Steadier but slower: 0 follows every jitter
- Tips:
  - While it follows your face it owns the avatar's face: Alive's mood and blink and the Avatar's Expression come back when you leave the camera.
  - Lip Sync after it moves the mouth with your voice instead, which reads better than a camera at a distance.
  - If the avatar turns or winks the opposite way, toggle Mirror; if it nods the wrong way, Flip up/down.

### `avatar-motion` (Motion)

Makes an avatar move: plays a motion file on it, whatever skeleton the motion was made for. BVH (motion capture), VMD (MikuMikuDance dances), VRMA (VRM animation), and FBX or GLB animations (Mixamo and the like) all work; with no file it plays the clips that came in the avatar's own file. Clip picks one by name or number, Speed and Loop as on Clip Player, and changing clip crossfades. A gesture plays once over the clip and blends back to it, so an idle keeps going under a wave. Travel lets a walk walk away; off, it stays on its spot.

- Inputs:
  - `object` object3d: From an Avatar
  - `play` trigger: From the start
  - `stop` trigger
  - `clip` any: A clip's name or number; overrides the Clip control
  - `speed` number: Overrides the Speed control
  - `url` string: Overrides the file and the URL control
  - `gesture` any: A clip to play once over Clip, then back to it: a name or number (Speech Actions' Gesture)
  - `playGesture` trigger: Plays Gesture (Speech Actions' Play Gesture)
- Outputs:
  - `object` object3d: The same avatar, moving: on to Alive, Look At or Scene 3D
  - `time` number: Seconds into the clip
  - `duration` number
  - `done` trigger: Fires when a clip that doesn't loop reaches its end
  - `playing` boolean
  - `gesturing` boolean: A gesture is playing over the clip
  - `clipName` string
  - `clips` array: Every clip in the file
  - `status` string
- Controls:
  - `file` (asset-picker; default —): A .bvh, .vmd, .vrma, .fbx or .glb from your library; empty plays the avatar's own clips
  - `url` (text; default `""`)
  - `clip` (text; default `""`): A clip's name or number (0 is the first); empty plays the first
  - `speed` (number; default `1`; -4 to 4): 1 is as made; negative plays backwards
  - `loop` (toggle; default `true`)
  - `autoPlay` (toggle; default `true`): Play as soon as the file has loaded or the clip changes; off waits for Play
  - `fade` (number; default `0.3`; 0 to 5): Blend time when the clip changes
  - `travel` (toggle; default `false`): Let the hips move across the floor as in the file; off keeps it on its spot
  - `gesture` (text; default `""`): A clip to play once over Clip, blending in and back out over Crossfade (Play Gesture plays it)
- Tips:
  - To try it, pick the Wave sample in File, or put the Robot sample in Avatar and leave File empty: it has 21 moves of its own (Clip: Dance, Walk, Idle…).
  - Put Alive after it with Arms down off: the motion keeps the arms, Alive adds breathing, blinking and looking around.
  - A Switch or a Cue List into Clip changes dances on cue, blended by Crossfade.
  - For a character that gestures as it talks: an idle clip in Clip, and Speech Actions' Gesture and Play Gesture into Gesture and Play Gesture.
  - Mixamo: download the animation as FBX ("without skin" is enough) and drop it in your library.

### `avatar-pose` (Body → Avatar)

Moves an avatar with your body from a webcam: wire a Webcam into Pose, its World Landmarks in here, and an Avatar into Avatar. Your torso, head, arms and legs drive its skeleton; Mirror makes it move like your reflection. What the camera can't see (your legs at a desk) stays as it is, and when you step away it eases back to rest.

- Inputs:
  - `object` object3d: From an Avatar
  - `worldLandmarks` data: From Pose
- Outputs:
  - `object` object3d: The same avatar, posed: on to Alive, Face → Avatar or Scene 3D
  - `detected` boolean: A body is being followed
- Controls:
  - `mirror` (toggle; default `true`): Move like your reflection: turn off if it lifts the wrong arm
  - `torso` (toggle; default `true`)
  - `head` (toggle; default `true`): Turn off when a Face → Avatar after it turns the head
  - `arms` (toggle; default `true`)
  - `legs` (toggle; default `true`): Legs out of view (sitting at a desk) stay as they are either way
  - `lean` (toggle; default `false`): Lean toward and away from the camera as tracked. Off keeps the body upright: depth from a webcam reads an upright person as leaning far forward. With your hips out of view, Off also straightens a neck bent toward the desk
  - `minVisibility` (slider; default `0.5`; 0 to 1): How sure Pose must be of a point before it moves a bone
  - `smoothing` (slider; default `0.5`; 0 to 0.95): Steadier but slower: 0 follows every jitter
- Tips:
  - Put it right after the Avatar. Alive after it (Arms down off) adds breathing and blinking; Face → Avatar adds your expressions.
  - With Face → Avatar too, turn Head off here and let the face turn the head: it reads the head more finely.
  - Raise Min visibility if limbs flicker when you're half out of frame; raise Smoothing for steadier movement.

### `avatar-presence` (Alive)

Brings an avatar to life without any animation files: its arms come down from the T pose, its chest breathes, it blinks, and its eyes and head turn toward the Look point with the small glances away people make (more often in Talk and Think mode). Its face rests at a slight smile, or eases into the Mood you choose. Wire an Avatar into it and its output on to Scene 3D.

- Inputs:
  - `object` object3d: From an Avatar node
  - `lookX` number
  - `lookY` number
  - `lookZ` number
  - `mood` string: happy, sad, angry, relaxed, surprised or neutral; overrides the control
  - `amount` number: How strong the mood is, 0–1
  - `mode` string: listen, talk or think; overrides the control
- Outputs:
  - `object` object3d: The same avatar: on to Scene 3D
  - `blink` number: How closed the eyes are, 0–1
  - `breath` number: How full the lungs are, 0–1
  - `averted` boolean
- Controls:
  - `armsDown` (toggle; default `true`): Out of the T pose; turn off when a Clip Player moves the arms
  - `breathe` (toggle; default `true`)
  - `blink` (toggle; default `true`)
  - `look` (toggle; default `true`): Eyes and head toward the Look point, with small glances away
  - `lookX` (number; default `0`): Where it looks, in metres from its feet: sideways (its left is +X)
  - `lookY` (number; default `1.4`): Height
  - `lookZ` (number; default `2`): In front of it
  - `mode` (select; default `listen`; one of `listen` (Listen), `talk` (Talk), `think` (Think)): How often it looks away: least when listening, most when thinking
  - `mood` (select; default `neutral`; one of `neutral` (Neutral), `happy` (Happy), `sad` (Sad), `angry` (Angry), `relaxed` (Relaxed), `surprised` (Surprised)): Neutral rests at a slight smile
  - `amount` (slider; default `0.7`; 0 to 1)
- Tips:
  - Wire a webcam face position or a moving object into Look X/Y/Z so it follows someone.
  - Alive owns the face's moods and blink: set the mood here. The Avatar's Expression still works for mouth shapes (aa, oh…).
  - With a Clip Player before Alive, turn Arms down off; breathing and looking still play on top of the clip.
  - Blink and Breath are outputs too: drive a light or a sound from them.

### `character-chat` (Character Chat)

A conversation with a character from a Character Card: the JSON or PNG files character apps share (V1, V2 and V3). The card's description, personality, scenario and example lines make the system prompt; its greeting is the first line; {{char}} and {{user}} are filled in; lorebook entries come in when the chat mentions their keys. Replies run on the same engines as the LLM node, and the whole conversation is kept, so the character remembers what was said until Reset or Stop. With Remember on it also keeps each exchange on this computer and, when you say something, brings back up to three that fit into the conversation, after Reset, Stop or a reload. Wire Speech Actions' Prompt into Actions, and Text and Done into Speech Actions, for a character that acts as it speaks.

- Inputs:
  - `message` string: What you say (Speech to Text's Text, or a text field); sent on Send
  - `send` trigger: Sends the message. A reply still being written ends where it is
  - `stop` trigger: Stops the reply; what it had written stays in the conversation
  - `reset` trigger: Starts the conversation over from the greeting (what it remembers stays)
  - `forget` trigger: Deletes what this character remembers from earlier conversations
  - `actions` string: Speech Actions' Prompt: the tags the character may use, added to its system prompt
- Outputs:
  - `reply` string: The last whole reply, with its tags
  - `text` string: The reply as it's written (the last whole one between replies): to Speech Actions' Reply
  - `name` string: The character's name
  - `generating` boolean
  - `done` trigger: Fires when a reply is whole, and when the greeting arrives: to Speech Actions' Done
  - `history` array: The conversation, from the greeting: role and content per line
  - `recalled` array: With Remember on: what the character remembered for the last message
- Controls:
  - `engine` (select; default `gpu`; one of `gpu` (This GPU), `chrome` (Chrome's built-in), `endpoint` (Your endpoint)): This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab
  - `endpoint` (connection; default `""`; used when engine = endpoint)
  - `model` (select; default `Llama-3.2-1B-Instruct-q4f16_1-MLC`; one of `Llama-3.2-1B-Instruct-q4f16_1-MLC` (Llama 3.2 1B (~0.9 GB)), `Qwen2.5-0.5B-Instruct-q4f16_1-MLC` (Qwen2.5 0.5B (~0.9 GB)), `Qwen3-0.6B-q4f16_1-MLC` (Qwen3 0.6B (~0.9 GB)), `Qwen3.5-0.8B-q4f32_1-MLC` (Qwen 3.5 0.8B (~1.9 GB)), `SmolLM2-360M-Instruct-q4f16_1-MLC` (SmolLM2 360M (~0.4 GB)), `TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC` (TinyLlama 1.1B (~0.7 GB)), `OLMo-2-0425-1B-Instruct-q4f16_1-MLC` (OLMo 2 1B (~1.0 GB)), `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (Qwen2.5 1.5B (~1.6 GB)), `Qwen3-1.7B-q4f16_1-MLC` (Qwen3 1.7B (~1.8 GB)), `Qwen3.5-2B-q4f16_1-MLC` (Qwen 3.5 2B (~2.2 GB)), `SmolLM2-1.7B-Instruct-q4f16_1-MLC` (SmolLM2 1.7B (~1.8 GB)), `gemma-2-2b-it-q4f16_1-MLC` (Gemma 2 2B (~1.9 GB)), `gemma-4-E2B-it-q4f16_1-MLC` (Gemma 4 E2B (~3.4 GB)), `Llama-3.2-3B-Instruct-q4f16_1-MLC` (Llama 3.2 3B (~2.3 GB)), `Qwen2.5-3B-Instruct-q4f16_1-MLC` (Qwen2.5 3B (~2.5 GB)), `Hermes-3-Llama-3.2-3B-q4f16_1-MLC` (Hermes 3 (Llama 3.2 3B) (~2.3 GB)), and 13 more (see the control in the app); used when engine = gpu)
  - `file` (asset-picker; default —): A Character Card (.json or .png) from your library, or a sample
  - `url` (text; default `""`): A card on the web (used instead of the file)
  - `user` (text; default `User`): Who the character talks to: {{user}} in the card
  - `remember` (toggle; default `false`): Keeps what was said, on this computer, and brings it back in later conversations: after Reset, Stop or a reload
  - `message` (text; default `""`)
  - `maxTokens` (number; default `256`; 16 to 4096)
  - `temperature` (slider; default `0.8`; 0 to 2)
- Tips:
  - To try it, pick the Boxy sample card and press Send with a message.
  - For a spoken conversation: Speech to Text's Transcribed Text into Message, and through a Changed node into Send.
  - Reply and History keep the tags; Speech Actions takes them out before the voice.
  - Cards from the web are read, never run: their regex lorebook keys run on a matcher that cannot hang the page.
  - Long conversations send the newest turns that fit; the greeting and the card are always sent. On this GPU a model holds 4,096 tokens (TinyLlama 2,048) for the card, the conversation and the reply together, so a long card or a high Max Tokens leaves less of the conversation.
  - Remember recalls by words, and by meaning too while all-MiniLM-L6-v2 (Text Embed's model) is loaded in the AI Model Manager. Messages under three words aren't kept.
  - What it remembers is kept per node and per card, only on this computer (a flow played from a link keeps its own, and so does one played natively or exported), and goes with the flow when you delete it; Forget deletes it now. It never leaves the computer except as part of a message sent to your endpoint. One tab or window at a time has it: in a second one on the same flow, Remember pauses until the first lets go.

### `lip-sync` (Lip Sync)

Makes an avatar talk or sing. Wire the avatar into Avatar and a sound into Voice. A bellows voice (Speak, Singer, Vocal Keys, Beatbox) gives the exact mouth it is sounding, jaw, lips and tongue; any other sound (a microphone, a music file, text to speech) moves the mouth by its loudness and vowel colour, with Sensitivity for quiet sources. The mouth shapes are the five every VRM has (aa, ih, ou, ee, oh); other avatars map them.

- Inputs:
  - `object` object3d: From an Avatar (or Alive)
  - `audio` audio: Speak, Singer, Vocal Keys or Beatbox for an exact mouth; any audio by its level
  - `strength` number: Overrides the control, 0–1
  - `text` string: What a voice Lip Sync can't hear is saying (the system voice): Speech Actions' Say, or Text to Speech's text. With Spoken and Speaking
  - `spoken` number: Text to Speech's Spoken: each word's mouth as the voice reaches it. Needs Speaking
  - `speaking` boolean: Text to Speech's Speaking: when the voice starts and stops. Needs Spoken
- Outputs:
  - `object` object3d: The same avatar: on to Scene 3D
  - `open` number: How open the mouth is, 0–1
  - `vowel` string: The strongest mouth shape now: aa, ih, ou, ee, oh, or empty when closed
  - `source` string: voice (a bellows voice's own mouth), level (read from the sound), words (from Text and Spoken) or silent
- Controls:
  - `strength` (slider; default `1`; 0 to 1): How far the mouth moves
  - `mode` (select; default `auto`; one of `auto` (Auto), `level` (Level only)): Auto follows a bellows voice's mouth when the audio is one, and the level otherwise
  - `sensitivity` (slider; default `4`; 0.5 to 20): Level mode: how much a quiet sound opens the mouth
- Tips:
  - Speak → Lip Sync for a talking head: the mouth matches every word, because it reads the voice itself.
  - The Voice wire only listens: send the voice to an Audio Output too to hear it.
  - Open and Vowel are outputs: light a mouth LED or drive a shader with them.
  - Works with Alive: its face keeps the mood while Lip Sync moves the mouth. Between words Lip Sync lets go of the mouth, so a Face → Avatar or the Avatar's Expression shows.
  - Text to Speech's system voice can't be heard by the page: wire the text it says into Text, and its Spoken and Speaking, and the mouth shapes each word as the voice reaches it.

### `live2d` (Live2D)

Draws a Live2D Cubism character, the 2D models most VTubers use, as a texture with a transparent background: wire Texture into Main Output, or a Blend over a background. It breathes, blinks and plays its Idle motions by itself. Wire Face Mesh's Head Rotation and Blendshapes and it turns, blinks, raises its brows and talks with your face, and Pose's World Landmarks into Pose to move its arms (on models whose arms LATCH knows, such as Live2D's Natori); Lip Sync's Open moves its mouth with a voice; Speech Actions picks its expressions and motions from what a character says. Load a model as a .zip of the folder Cubism exports for the web, or by the URL of its .model3.json.

- Inputs:
  - `url` string: A .model3.json (its files beside it) or a .zip; overrides the file and the URL control
  - `expression` string: One of its expressions, by name (the Expressions output lists them); empty or neutral clears it
  - `amount` number: Below 0.1 the expression is cleared (Speech Actions sends one with each mood)
  - `motion` string: A motion, or a group to play any of (the Motions output lists them)
  - `play` trigger: Plays Motion once
  - `mouth` number: How open, 0–1: Lip Sync's Open
  - `lookX` number: Where it looks, −1 (left) to 1 (right)
  - `lookY` number: −1 (down) to 1 (up)
  - `headRotation` data: From Face Mesh
  - `blendshapes` data: From Face Mesh: eyes, brows and mouth
  - `pose` data: From Pose's World Landmarks: moves the arms of models whose arms LATCH knows (Live2D's Natori); for others, set their own arm parameters with Params
  - `params` data: Any of its parameters by id, e.g. { "ParamCheek": 1 } (the Parameters output lists them)
- Outputs:
  - `texture` texture: The character on a transparent background
  - `ready` boolean
  - `status` string: Its name and what it has, Loading…, or what went wrong
  - `expressions` array: Its expressions, by name: for Speech Actions
  - `motions` array: Its motions, by name: for Speech Actions
  - `parameters` array: Its parameter ids, for Params
- Controls:
  - `file` (asset-picker; default —): A .zip of the model folder Cubism exports (with its .model3.json)
  - `url` (text; default `""`): A model on the web: its .model3.json, or a .zip
  - `expression` (text; default `""`)
  - `amount` (slider; default `1`; 0 to 1)
  - `motion` (text; default `""`)
  - `idle` (toggle; default `true`): Plays its Idle motions when nothing else is playing
  - `blink` (toggle; default `true`): Blinks by itself (off while Blendshapes move the eyes)
  - `breath` (toggle; default `true`)
  - `mirror` (toggle; default `true`): Move like your reflection: turn off if it turns and winks the other way
  - `smoothing` (slider; default `0.5`; 0 to 0.95)
  - `zoom` (slider; default `1`; 0.25 to 4)
  - `x` (slider; default `0`; -1 to 1): Moves it sideways (1 is half the frame at Zoom 1); Zoom keeps the same part in the middle
  - `y` (slider; default `0`; -1 to 1): Moves it up and down: about −0.7 frames the face of a full-length model
  - `width` (number; default `1280`; 128 to 4096): Match the background it goes over
  - `height` (number; default `720`; 128 to 4096)
- Tips:
  - Live2D's free sample models (Hiyori, Mao, Natori and others) come with the Cubism SDK for Web; their licence is Live2D's Free Material License, so check it before using one in public. The Live2D examples load Natori from Live2D's GitHub.
  - Wire Expressions and Motions into Speech Actions, so a language model uses only what this character can do.
  - Params moves anything the model has, by the ids the Parameters output lists: { "ParamCheek": 1 } blushes on most models.
  - Models made from Live2D's template share parameter ids (ParamAngleX, ParamEyeLOpen, ParamMouthOpenY…), which is how tracking finds them; a model with its own ids moves only through Params.
  - It draws at Width × Height (1280 × 720, as the generators) into its own WebGL canvas: give it the size of the background it goes over, or it is stretched to fit, and lower both on a slow machine.
  - A 2D character's arms move only across the picture, and only as far as they're drawn: Natori's swing about 45° out and fold in to his chest. Arms reaching toward the camera draw swung in front of him, and a hand raised above your shoulder shows a raised hand he's drawn with.

### `look-at` (Look At)

Turns something toward a point or another object, every frame. A 3D model, a light or a camera turns its front toward it; an avatar turns its head, shared between chest, neck and head and never further than a person can turn, and Behind says when the point has gone behind it. Give the point with X/Y/Z in scene metres, or wire an object into Target to follow it.

- Inputs:
  - `object` object3d: What turns: any 3D object, or an avatar (its head turns)
  - `target` object3d: Look at this object (instead of X/Y/Z)
  - `x` number
  - `y` number
  - `z` number
  - `amount` number: Overrides the control, 0–1
- Outputs:
  - `object` object3d: The same object, turned: on to Scene 3D
  - `yaw` number: Radians to the left (+) or right (−)
  - `pitch` number: Radians up (+) or down (−)
  - `behind` boolean: The point is behind the avatar: past where a head can turn
- Controls:
  - `x` (number; default `0`): The point to look at, in the scene (metres)
  - `y` (number; default `1.5`)
  - `z` (number; default `3`)
  - `amount` (slider; default `1`; 0 to 1): How far it turns: 0 not at all, 1 all the way
- Tips:
  - Wire a moving object (a Particles emitter, a ball from Physics) into Target to follow it.
  - Use Alive's own Look for an avatar that looks around by itself; Look At is for one that tracks something exactly.
  - Amount from an Envelope eases a turn in and out.

### `reach` (Reach)

Makes an avatar reach out with one arm: for a point given in metres from its feet (X sideways, its left being +X; Y up; Z in front), or for an object wired into Target, which it follows. The elbow bends down and back as a person's does. Weight blends from the arm's pose to the reach, so an Envelope into Weight makes a reach ease in and out. Reached is false when the point is too far for the arm.

- Inputs:
  - `object` object3d: From an Avatar (or Alive)
  - `target` object3d: Reach for this object (instead of X/Y/Z)
  - `x` number
  - `y` number
  - `z` number
  - `weight` number: Overrides the control, 0–1
- Outputs:
  - `object` object3d: The same avatar: on to Scene 3D
  - `reached` boolean: The hand gets there (false when it is out of reach)
- Controls:
  - `arm` (select; default `right`; one of `right` (Right), `left` (Left))
  - `x` (number; default `-0.25`): Where to reach, in metres from its feet: sideways (its left is +X)
  - `y` (number; default `1.3`): Height
  - `z` (number; default `0.4`): In front of it
  - `weight` (slider; default `1`; 0 to 1): How far it goes from its pose to the reach
- Tips:
  - A Mouse 3D or hand-tracking point into X/Y/Z makes the avatar reach where you point.
  - Two Reach nodes, one per arm, for both hands.
  - Put Reach last in the chain, after Alive and Look At: anything that turns the chest after it moves the hand off the point.

### `speech-actions` (Speech Actions)

Lets a character act while it speaks. A language model writes tags in its reply, like [happy] Hello! *waves*; Speech Actions takes them out, so Say holds only what to say, and fires each one as the voice reaches it: a mood for the face, a gesture to play once, or a posture to hold. The tags are limited to what this avatar can do: wire the Avatar's Expressions and Clips, and Prompt lists them for the LLM's system prompt, so it uses only those. Tags it can't match are dropped, as stage directions.

- Inputs:
  - `text` string: The reply with its tags, whole or still streaming (an LLM's Text)
  - `done` trigger: The reply is complete: wire the LLM's Done. Without it, each new text is a whole reply
  - `spoken` number: From Text to Speech's Spoken: each cue fires as the voice reaches it. Without it, cues fire as the text arrives
  - `expressions` array: The Avatar's Expressions: the moods it can show. Without them: happy, sad, angry, relaxed and surprised
  - `clips` array: The Avatar's or Motion's Clips: its gestures and postures
- Outputs:
  - `say` string: The reply without its tags: to Text to Speech's Text
  - `ready` trigger: Fires when the whole reply is in Say: to Text to Speech's Speak
  - `mood` string: The mood now (neutral when none): to Alive's Mood or the Avatar's Expression
  - `amount` number: How strong the mood is, 0–1; it fades after a while
  - `gesture` string: The clip to play (its name without Clips): to Motion's Gesture
  - `gestureFired` trigger: Fires as the voice reaches a gesture: to Motion's Play Gesture
  - `posture` string: The posture held now (its clip with Clips wired), empty when none
  - `cues` array: This reply's cues: kind, name and where in Say
  - `prompt` string: Lines for the LLM's system prompt: the tags it may use
- Controls:
  - `mode` (select; default `tags`; one of `tags` (Tags only), `hybrid` (Tags, and from the words)): Tags only, or also moods and gestures found in what is said (no model: by its words)
- Tips:
  - Chain: LLM Text → Reply, LLM Done → Done; Say → Text to Speech's Text, Ready → its Speak; its Spoken → Spoken.
  - Mood and Amount → Alive's Mood and Amount; Gesture and Play Gesture → Motion's Gesture and Play Gesture, which play it over the idle clip and blend back.
  - Add Prompt to the LLM's system prompt (a Template node), so it knows which tags it may use.
  - Keep the reply with its tags in the chat history, so the model keeps tagging.
  - Without Spoken wired, cues fire as the text arrives, not as it is said.

## CONDUYT nodes (`conduyt`)

### `conduyt-analog-in` (Analog In)

Reads an analog pin of a CONDUYT board about 40 times a second and gives it as 0–1, smoothed. Potentiometers, light sensors (LDR), flex and force sensors, joysticks: anything that turns into a voltage.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
- Outputs:
  - `value` number: 0–1
  - `raw` number: As the board reads it (0–1023 or 0–4095)
  - `error` string
- Controls:
  - `pin` (text; default `A0`): The pin's number (an Uno's A0 is 14), or A0–A15 on boards that number analog pins from 0
  - `resolution` (select; default `1023`; one of `1023` (10-bit (Arduino, 0–1023)), `4095` (12-bit (ESP32, Pico, 0–4095)))
  - `smoothing` (slider; default `0.5`; 0 to 0.98): Steadies a jittery sensor; higher is smoother but slower
- Tips:
  - Type the pin's number: on an Uno, Nano or Uno R4, A0 is 14 (on a Mega, 54). If the pin can't read analog, the node lists the board's pins that can.
  - Value into a Map Range drives any control in the flow.
  - Set Board ADC to 12-bit on an ESP32 or Pico, or the value only reaches a quarter.
  - Turn Smoothing down for fast gestures, up for slow sensors.

### `conduyt-board` (CONDUYT Board)

Connects to a microcontroller (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB. Press Choose board… once; after that Play connects by itself. Wire its Board output into the CONDUYT nodes, one per thing you want the board to do: Digital Out / In, PWM Out, Analog In, Servo, NeoPixel, OLED Text, DHT, Encoder, Stepper and Datastream. They share this one connection. Firmware and Modules say what the board supports. Needs Chrome, Edge or the desktop app.

Needs a serial device (USB) and the desktop app or a browser with Web Serial. Also listed under `connectivity` in the palette. Data version 2: write `"version": 2` on this node (a lower one would have its controls converted as old data).

- Inputs:
  - `out` number: Value for the output pin: on/off (digital) or 0–255 (PWM)
  - `angle` number: 0–180 degrees
  - `colors` any: One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values
- Outputs:
  - `device` device: Wire into the CONDUYT pin and module nodes (Digital Out, Analog In, Servo, NeoPixel …)
  - `connected` boolean
  - `board` string: Firmware name and version
  - `modules` array: What the firmware can drive (servo, neopixel …)
  - `datastreams` array: Named values the firmware declares (for the Datastream node)
  - `error` string
  - `in` number: Built-in pins (older flows): the input pin, 0/1 digital, 0–1023 analog
  - `inNorm` number: Built-in pins (older flows): analog input scaled to 0–1
- Controls:
  - `baudRate` (select; default `115200`; one of `undefined`, `undefined`, `undefined`, `undefined`, `undefined`)
  - `legacyPins` (toggle; default `false`): The pins this node drove itself before the CONDUYT category (1.6 flows). New flows: use the pin and module nodes.
  - `outPin` (number; default `13`; -1 to …; used when legacyPins = true): -1: none
  - `outMode` (select; default `digital`; one of `digital` (On / off), `pwm` (PWM 0–255); used when legacyPins = true)
  - `inPin` (text; default `A0`; used when legacyPins = true): A number, or A0–A15 (empty: none)
  - `inMode` (select; default `analog`; one of `analog` (Analog), `digital` (Digital), `pullup` (Digital, pull-up); used when legacyPins = true)
  - `servoPin` (number; default `-1`; -1 to …; used when legacyPins = true): -1: none
  - `pixelPin` (number; default `-1`; -1 to …; used when legacyPins = true): -1: none
  - `pixelCount` (number; default `8`; 1 to 512; used when legacyPins = true)
- Tips:
  - One Board node per physical board; wire its Board output into as many pin and module nodes as you like.
  - Modules (servo, NeoPixel, OLED…) come from the firmware: Modules lists the ones yours has.
  - Flash the firmware first: see the CONDUYT project for one-click flashing.
  - Flows from 1.6 keep this node's built-in pins (the Built-in pins toggle).

### `conduyt-datastream` (Datastream)

CONDUYT firmware can declare named values (datastreams) with a type and unit: a sensor reading, a setpoint, a mode. This node reads one (Value, 10 times a second) and, if the firmware made it writable, sends Write to it whenever Write changes.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `value` any: Sent to the board when it changes (writable datastreams only)
- Outputs:
  - `value` any
  - `unit` string
  - `writable` boolean
  - `error` string
- Controls:
  - `name` (text; default `""`): As the firmware names it: the Board node's Datastreams output lists them
  - `read` (toggle; default `true`): Also ask the board for the value 10 times a second. Values the firmware sends by itself arrive either way.
- Tips:
  - Check the Board node's Datastreams output for the names your firmware has.
  - A writable setpoint plus a read-back makes a thermostat or motor speed loop.

### `conduyt-dht` (DHT Sensor)

Reads a DHT temperature and humidity sensor on a CONDUYT board every 2 seconds (as often as these sensors allow). Outputs hold the last reading in between.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
- Outputs:
  - `temperature` number
  - `fahrenheit` number
  - `humidity` number
  - `ready` boolean: A reading has arrived
  - `error` string
- Controls:
  - `pin` (number; default `2`; 0 to 99)
  - `type` (select; default `22`; one of `22` (DHT22 / AM2302), `11` (DHT11))
- Tips:
  - Into OLED Text through a Format node for a little weather station.
  - Humidity into Map Range drives visuals that react to breath (breathe on the sensor).

### `conduyt-digital-in` (Digital In)

Reads one pin of a CONDUYT board about 40 times a second. With Pull-up on (the default), a button wired from the pin to GND just works: Pressed is on while it is held, and Down / Up fire on each press and release.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
- Outputs:
  - `pressed` boolean: On while pressed (Pressed Reads Low taken into account)
  - `down` trigger: Fires when pressed
  - `up` trigger: Fires when released
  - `raw` number: The pin as read: 0 or 1
  - `error` string
- Controls:
  - `pin` (text; default `2`): A number, or A0–A15
  - `pullup` (toggle; default `true`): Uses the board's pull-up resistor: wire the button between the pin and GND, no resistor needed
  - `activeLow` (toggle; default `true`): With a pull-up, a pressed button reads 0
- Tips:
  - Down into a Counter, Toggle or Sampler trigger makes a physical controller.
  - PIR motion sensors and reed switches work too (turn Pressed Reads Low off for sensors that go high).

### `conduyt-digital-out` (Digital Out)

Sets one pin of a CONDUYT board high (on) or low (off). Wire a Board into Board, then anything true/false or a number into On. The value is only sent when it changes.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `value` boolean: On / off (numbers above 0 are on)
- Outputs:
  - `error` string
- Controls:
  - `pin` (number; default `13`; 0 to 99)
  - `value` (toggle; default `false`)
  - `invert` (toggle; default `false`): For things that switch on when the pin is low (many relay boards)
- Tips:
  - Pin 13 is the built-in LED on most Arduinos.
  - A Gate, Compare or a Button node makes a good On.
  - For brightness or speed use PWM Out instead.

### `conduyt-encoder` (Encoder)

Reads a rotary encoder on a CONDUYT board: Count goes up turning one way and down the other, without end, unlike a potentiometer. Change gives the clicks since the last frame, which suits scrolling, nudging a value or stepping through presets.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `reset` trigger: Back to 0
- Outputs:
  - `count` number
  - `delta` number: Clicks since the last frame (+ one way, − the other)
  - `turned` trigger
  - `error` string
- Controls:
  - `pinA` (number; default `2`; 0 to 99)
  - `pinB` (number; default `3`; 0 to 99)
- Tips:
  - Use interrupt-capable pins for A and B (2 and 3 on an Uno).
  - Change into an Accumulator or Counter steps a value; Count into Map Range turns it into a dial.

### `conduyt-neopixel` (NeoPixel)

Sets the colours of a NeoPixel strip on a CONDUYT board. Give one colour for all of it or a list with one per pixel. A strip update is many commands, so while one is being sent only the newest waits: the strip follows fast changes without lagging behind. The firmware's module drives one strip per board.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `colors` any: One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values
  - `brightness` number: 0–1
- Outputs:
  - `error` string
- Controls:
  - `pin` (number; default `6`; 0 to 99)
  - `count` (number; default `8`; 1 to 512)
  - `colors` (color; default `#ff3df0`)
  - `brightness` (slider; default `0.3`; 0 to 1)
- Tips:
  - Keep Brightness low on USB power: a full white strip draws more than a USB port gives.
  - A gradient or the audio spectrum as a list makes a VU meter.
  - Turned black on Stop and delete.

### `conduyt-oled` (OLED Text)

Writes text to a 128×64 (or 128×32) SSD1306 OLED on the board's I2C pins. Each new line in Text is a row; what doesn't fit is cut off. The screen is redrawn only when the text changes, and while one redraw is going out only the newest text waits.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `text` string: New lines start new rows; numbers work too
- Outputs:
  - `error` string
- Controls:
  - `text` (text; default `Hello from LATCH`)
  - `size` (select; default `1`; one of `undefined`, `undefined`, `undefined`, `undefined`)
  - `width` (number; default `128`; 32 to 256)
  - `height` (select; default `64`; one of `undefined`, `undefined`)
  - `address` (select; default `60`; one of `60` (0x3C), `61` (0x3D))
- Tips:
  - A Format node turns sensor values into a readout ("Temp: 21.5°").
  - Size 2 fits 10 characters by 4 rows on 128×64.
  - Cleared on Stop and delete.

### `conduyt-pwm-out` (PWM Out)

Sets the duty cycle of a PWM pin on a CONDUYT board, which reads as brightness for an LED or speed for a motor (through a driver). Level is 0–1 by default; the board gets 0–255. Sent only when the level changes, newest value first on a slow link.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `value` number: 0–1 (or 0–255 with Range set so)
- Outputs:
  - `error` string
- Controls:
  - `pin` (number; default `9`; 0 to 99)
  - `value` (slider; default `0`; 0 to 1)
  - `range` (select; default `unit`; one of `unit` (0–1), `byte` (0–255))
- Tips:
  - Only some pins do PWM (marked ~ on Arduino boards).
  - An LFO into Level breathes an LED.
  - Audio Analyzer level into Level makes a light that follows the music.

### `conduyt-servo` (Servo)

Moves a hobby servo on a CONDUYT board to Angle (0–180°). Uses the firmware's servo module, which drives one servo per board. Angles are sent only when they change, newest first, so a fast LFO doesn't queue up moves.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `angle` number: 0–180 degrees
- Outputs:
  - `error` string
- Controls:
  - `pin` (number; default `9`; 0 to 99)
  - `angle` (slider; default `90`; 0 to 180)
  - `minUs` (number; default `544`; 300 to 1500)
  - `maxUs` (number; default `2400`; 1500 to 3000)
- Tips:
  - Power bigger servos from their own supply (common ground with the board).
  - If the servo buzzes at the ends, narrow Min / Max pulse.
  - Face Tracking or a mouse X into Map Range into Angle makes a head that follows.

### `conduyt-stepper` (Stepper)

Drives a stepper motor through a STEP/DIR driver (A4988, DRV8825, TMC…) on a CONDUYT board. Set Position and it moves there at Speed; changing Position on the way sends the new target. Arrived fires when it gets there. The firmware's module drives one stepper per board.

Needs a serial device (USB) and the desktop app or a browser with Web Serial.

- Inputs:
  - `board` device: A CONDUYT Board node's Board output
  - `position` number: Where to go, in steps (or turns, with Units set so)
  - `speed` number: Steps per second
  - `stop` trigger: Stop now
- Outputs:
  - `position` number: Where it last arrived
  - `moving` boolean
  - `done` trigger
  - `error` string
- Controls:
  - `position` (number; default `0`)
  - `units` (select; default `steps`; one of `steps` (Steps), `turns` (Turns))
  - `speed` (number; default `400`; 1 to 20000)
  - `stepsPerRev` (number; default `200`; 1 to 100000)
  - `stepPin` (number; default `2`; 0 to 99)
  - `dirPin` (number; default `5`; 0 to 99)
  - `enablePin` (number; default `8`; 0 to 255)
- Tips:
  - Units: Turns with Steps per turn set (200 for most motors, times your microstepping) makes 1 = one full turn.
  - A Sequencer or Counter into Position steps a turntable through stops for a kinetic piece.
  - Stopped on Stop and delete.

## FFmpeg nodes (`ffmpeg`)

### `ffmpeg-convert` (FFmpeg Convert)

Converts a video or sound file with FFmpeg, right in the browser or desktop app: Record Video's WebM into an MP4 that plays everywhere, any clip into an animated GIF (with a proper palette), or just the sound as MP3 or WAV. The first FFmpeg node to run downloads FFmpeg (about 31 MB, once; it is kept for next time). Long or large videos take a while: Progress shows how far it is.

- Inputs:
  - `source` any: A file (Open File, Record Video's Last take) or a URL
  - `run` trigger: Run now (with Auto on it also runs when Source changes)
- Outputs:
  - `file` data: The result (a Blob): into Save File, or another FFmpeg node
  - `url` string: The result for Video Player, Audio Player or image nodes
  - `progress` number: 0–1
  - `busy` boolean
  - `done` trigger
  - `status` string
  - `error` string
- Controls:
  - `preset` (select; default `mp4`; one of `mp4` (MP4 video (H.264)), `webm` (WebM video (VP8)), `gif` (Animated GIF), `mp3` (MP3 audio), `wav` (WAV audio))
  - `width` (number; default `0`; 0 to 3840): 0 keeps the size (GIF: 480)
  - `fps` (number; default `0`; 0 to 60): 0 keeps it (GIF: 12)
  - `auto` (toggle; default `true`)
- Tips:
  - Record Video's Last take into Source and File into Save File gives you an MP4 of your piece.
  - Width 480 and Frame rate 12 make a GIF small enough to share.
  - MP3 pulls the soundtrack out of a video.

### `ffmpeg-extract-frames` (FFmpeg Extract Frames)

Takes still images out of a video with FFmpeg: Frames per Second of them, from Start, up to Most Frames. Frames is a list of image URLs in order (Array Get picks one for Image Loader); File is a zip of them all, for Save File. One frame per second of a minute-long clip is 60 images; a thumbnail is Most Frames 1.

- Inputs:
  - `source` any: A file (Open File, Record Video's Last take) or a URL
  - `run` trigger: Run now (with Auto on it also runs when Source changes)
- Outputs:
  - `frames` array: One image URL per frame, in order: Array Get → Image Loader shows one
  - `count` number
  - `file` data: A zip of the frames, for Save File
  - `url` string: The zip of the frames
  - `progress` number: 0–1
  - `busy` boolean
  - `done` trigger
  - `status` string
  - `error` string
- Controls:
  - `fps` (number; default `1`; 0.01 to 60): How many frames to take for each second of video
  - `start` (number; default `0`; 0 to …)
  - `max` (number; default `100`; 1 to 1000): Stops after this many (up to 1000)
  - `width` (number; default `0`; 0 to 3840): 0 keeps the size
  - `format` (select; default `png`; one of `png` (PNG), `jpg` (JPEG)): PNG is lossless; JPEG is far smaller
  - `auto` (toggle; default `true`)
- Tips:
  - Most Frames 1 and Start where you like makes a thumbnail.
  - An LFO or Counter into Array Get's index flips through the frames: a stop-motion loop.
  - Frames to Video puts a list of frames back together.

### `ffmpeg-frames-to-video` (FFmpeg Frames to Video)

Puts a sequence of still images together into an MP4 (H.264) with FFmpeg. Frames takes a zip of PNG or JPEG images, such as the one Record Video makes in PNG sequence mode, in file-name order; or a list of images (URLs or files) in list order. Frame Rate sets how fast they play: 30 for smooth motion, 12 or less for stop motion. All frames should be the same size and format.

- Inputs:
  - `source` any: A zip of PNG or JPEG images (Record Video's PNG sequence, Extract Frames' File), or a list of images
  - `run` trigger: Run now (with Auto on it also runs when Frames changes)
- Outputs:
  - `file` data: The result (a Blob): into Save File, or another FFmpeg node
  - `url` string: The result for Video Player, Audio Player or image nodes
  - `progress` number: 0–1
  - `busy` boolean
  - `done` trigger
  - `status` string
  - `error` string
- Controls:
  - `fps` (number; default `30`; 1 to 120): Frames shown per second
  - `auto` (toggle; default `true`)
- Tips:
  - Record Video set to PNG sequence records every frame losslessly, even when the computer can't keep up in real time; this makes it a video afterwards.
  - Extract Frames, then Frames to Video at a lower Frame Rate, makes a slowed-down, choppy version of a clip.
  - Convert turns the MP4 into a GIF.

### `ffmpeg-probe` (FFmpeg Probe)

Reads a video or sound file's description with FFmpeg: how long it is, its size and frame rate, and which codecs it uses. Handy before trimming (Duration sets the end) or to check what a recording produced.

- Inputs:
  - `source` any: A file (Open File, Record Video's Last take) or a URL
  - `run` trigger: Run now (with Auto on it also runs when Source changes)
- Outputs:
  - `duration` number
  - `width` number
  - `height` number
  - `fps` number
  - `video` string
  - `audio` string
  - `done` trigger
  - `status` string
  - `error` string
- Controls:
  - `auto` (toggle; default `true`)
- Tips:
  - Duration into FFmpeg Trim's End (minus a few seconds) cuts the tail off.
  - Check Video codec before converting: an MP4 that is already H.264 may not need it.

### `ffmpeg-trim` (FFmpeg Trim)

Cuts a clip down to the part between Start and End. By default it copies the video and sound without re-encoding, which is instant but starts at the nearest keyframe; turn on Exact cut for a frame-exact start (re-encoded, slower). The result keeps the source's format.

- Inputs:
  - `source` any: A file (Open File, Record Video's Last take) or a URL
  - `run` trigger: Run now (with Auto on it also runs when Source changes)
- Outputs:
  - `file` data: The result (a Blob): into Save File, or another FFmpeg node
  - `url` string: The result for Video Player, Audio Player or image nodes
  - `progress` number: 0–1
  - `busy` boolean
  - `done` trigger
  - `status` string
  - `error` string
- Controls:
  - `start` (number; default `0`; 0 to …)
  - `end` (number; default `0`; 0 to …): 0 = to the end
  - `exact` (toggle; default `false`): Re-encode for a frame-exact start (slower); off cuts instantly at the nearest keyframe
  - `auto` (toggle; default `true`)
- Tips:
  - Trim a long recording, then Convert it to a GIF.
  - Exact cut matters for short clips: keyframes can be a few seconds apart.

## Projection Mapping nodes (`projection`)

### `corner-pin` (Corner Pin)

Moves the four corners of an image so it lands square on a surface the projector hits at an angle: a wall, a box face, a screen hung crooked. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output's preview) until the edges meet the surface. The corners are saved with the flow; Reset corners puts them back. Outside the four corners the output is black.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
- Controls:
  - `edit` (toggle; default `false`): Show handles on the output and drag them there to move the corners
  - `blX` (number; default `0`; -1 to 2): 0 is the left edge of the output, 1 the right
  - `blY` (number; default `0`; -1 to 2): 0 is the bottom of the output, 1 the top
  - `brX` (number; default `1`; -1 to 2): 0 is the left edge of the output, 1 the right
  - `brY` (number; default `0`; -1 to 2): 0 is the bottom of the output, 1 the top
  - `trX` (number; default `1`; -1 to 2): 0 is the left edge of the output, 1 the right
  - `trY` (number; default `1`; -1 to 2): 0 is the bottom of the output, 1 the top
  - `tlX` (number; default `0`; -1 to 2): 0 is the left edge of the output, 1 the right
  - `tlY` (number; default `1`; -1 to 2): 0 is the bottom of the output, 1 the top
- Tips:
  - Keep Corner Pin as the last node before the output: the handles land where you drag only when its image fills the window.
  - Turn Edit off before the show; the grid and handles are drawn into the image itself.
  - One Corner Pin per surface: feed several from the same source, Blend them together, and send that to the projector.
  - The corners can be typed in too, from 0 to 1 across and up the output.

### `edge-blend` (Edge Blend)

Two projectors side by side are overlapped a little so there is no seam, but where they overlap the light adds up into a bright band. Edge Blend fades each projector's image across the overlap so the two add up to even brightness. Set the width of the overlap on the edges that overlap (Right on the left projector, Left on the right one), as a share of the image. Curve sets how soft the fade is, and Gamma matches the projectors.

- Inputs:
  - `source` texture
  - `u_left` number
  - `u_right` number
  - `u_top` number
  - `u_bottom` number
  - `u_curve` number
  - `u_gamma` number
- Outputs:
  - `texture` texture
- Controls:
  - `u_left` (slider; default `0`; 0 to 0.5)
  - `u_right` (slider; default `0.15`; 0 to 0.5)
  - `u_top` (slider; default `0`; 0 to 0.5)
  - `u_bottom` (slider; default `0`; 0 to 0.5)
  - `u_curve` (slider; default `2`; 1 to 6)
  - `u_gamma` (slider; default `2.2`; 1 to 3)
- Tips:
  - Send the left half of the picture (Crop FX) through an Edge Blend with Right set, the right half through one with Left set, each to its own Output Window.
  - The overlap on both projectors must be the same width for the light to add up evenly.
  - If the overlap still looks bright, raise Gamma a little; if it looks dark, lower it.
  - Put Corner Pin after it to line the overlaps up on the wall.

### `mesh-warp` (Mesh Warp)

Lays a grid over the image and lets you drag its points, so the picture bends to fit a curved or uneven surface: a column, a corner, a dome, a sculpture. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output's preview). Grid sets how many points there are along each side; changing it keeps the shape you have made. The points are saved with the flow; Reset grid flattens it again.

- Inputs:
  - `source` texture
- Outputs:
  - `texture` texture
- Controls:
  - `edit` (toggle; default `false`): Show the grid on the output and drag its points there
  - `grid` (select; default `3`; one of `2` (2 × 2), `3` (3 × 3), `4` (4 × 4), `5` (5 × 5)): Points along each side; changing it keeps the shape
- Tips:
  - Start with Corner Pin to square the image up, then a Mesh Warp after it for the curves.
  - Fewer points bend more smoothly; add more only where the surface needs them.
  - Turn Edit off before the show; the grid and handles are drawn into the image itself.

