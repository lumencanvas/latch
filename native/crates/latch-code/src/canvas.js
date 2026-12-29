/* eslint-disable @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
// A 2D canvas for the code nodes: `OffscreenCanvas`, its 2D context and a three.js texture made
// from one, over the host's canvases (canvas.rs). Mirrors tests/helpers/fakeCanvas.ts, which the
// recorders give the browser's code: what's done to a canvas is kept as calls, arguments as
// given (`['fillRect', 0, 0, 640, 480]`, `['set', 'lineCap', 'round']`), and handed to the host
// in order. The host draws them, or in a replay checks them against what the recorder logged.
//
// - A canvas is `offscreen#<k>`, k counting the run's canvases (the host's count, across nodes).
// - Its calls go to the host when they're needed: when a texture of it is flagged for upload
//   (`needsUpdate = true`: its texture is `texture#offscreen<k>/canvas1`), when it's drawn into
//   another canvas, when text is measured on it, and at the end of each run.
// - A texture is made the way the scripts make one, from a wired texture's class
//   (`new seed.constructor(canvas)`). Until it's first uploaded it's a `Texture`, as the
//   recorder sees three's; after, the canvas's texture.
// - A gradient is `gradient#<n>`, made and given its stops in the log of the canvas that made it.
//
// Reading a context property back answers what was set (a browser answers what it understood, a
// colour normalized: the raster's business). Calls the recorder's context doesn't have aren't
// here either, so a script that needs one fails the same way on both.
(function (host, bridge) {
  'use strict'

  const kind = bridge.kind
  const MAX = 2 ** 53 - 1
  // WebIDL's `[EnforceRange] unsigned long long`, with Chrome's messages.
  const enforceSize = (v, where) => {
    const n = Number(v)
    const fail = (why) => new TypeError(`${where}: ${why}`)
    if (Number.isNaN(n)) throw fail("Value is not of type 'unsigned long long'.")
    if (!Number.isFinite(n)) throw fail("Value is infinite and not of type 'unsigned long long'.")
    const t = Math.trunc(n)
    if (t < 0 || t > MAX) throw fail("Value is outside the 'unsigned long long' value range.")
    return t === 0 ? 0 : t
  }

  // Each canvas: its number, its calls not yet handed over, its context.
  const canvases = new WeakMap()
  // Each handle-named object (a canvas, a gradient, an uploaded texture): its handle.
  const handles = new WeakMap()
  // Canvases with calls waiting, handed over at the end of a run.
  const waiting = new Set()

  const recordOf = (canvas) => {
    const r = canvases.get(canvas)
    if (!r) throw new TypeError('Illegal invocation')
    return r
  }
  const push = (r, op) => {
    r.ops.push(op)
    waiting.add(r)
  }
  // What was done to a canvas so far, to the host.
  const hand = (r) => {
    if (r.ops.length) host.canvasDraw(r.k, r.ops)
    r.ops = []
    waiting.delete(r)
  }

  class CanvasGradient {
    #r
    constructor(r, n) {
      this.#r = r
      handles.set(this, `handle:gradient#${n}`)
    }

    addColorStop(...a) {
      push(this.#r, ['addColorStop', this, ...a])
    }
  }

  class CanvasRenderingContext2D {
    #canvas
    #r
    constructor(canvas, r) {
      this.#canvas = canvas
      this.#r = r
      contexts.set(this, r)
      Object.preventExtensions(this)
    }

    get canvas() {
      return this.#canvas
    }

    #op(...op) {
      push(this.#r, op)
    }

    save(...a) { this.#op('save', ...a) }
    restore(...a) { this.#op('restore', ...a) }
    scale(...a) { this.#op('scale', ...a) }
    translate(...a) { this.#op('translate', ...a) }
    rotate(...a) { this.#op('rotate', ...a) }
    fillRect(...a) { this.#op('fillRect', ...a) }
    strokeRect(...a) { this.#op('strokeRect', ...a) }
    clearRect(...a) { this.#op('clearRect', ...a) }
    beginPath(...a) { this.#op('beginPath', ...a) }
    closePath(...a) { this.#op('closePath', ...a) }
    moveTo(...a) { this.#op('moveTo', ...a) }
    lineTo(...a) { this.#op('lineTo', ...a) }
    quadraticCurveTo(...a) { this.#op('quadraticCurveTo', ...a) }
    bezierCurveTo(...a) { this.#op('bezierCurveTo', ...a) }
    arc(...a) { this.#op('arc', ...a) }
    ellipse(...a) { this.#op('ellipse', ...a) }
    rect(...a) { this.#op('rect', ...a) }
    roundRect(...a) { this.#op('roundRect', ...a) }
    fill(...a) { this.#op('fill', ...a) }
    stroke(...a) { this.#op('stroke', ...a) }
    fillText(...a) { this.#op('fillText', ...a) }
    strokeText(...a) { this.#op('strokeText', ...a) }

    measureText(text, ...a) {
      this.#op('measureText', text, ...a)
      hand(this.#r)
      return { width: host.canvasMeasure(this.#r.k, String(text)) }
    }

    createLinearGradient(...a) {
      const g = new CanvasGradient(this.#r, host.gradientNew())
      this.#op('createLinearGradient', g, ...a)
      return g
    }

    createRadialGradient(...a) {
      const g = new CanvasGradient(this.#r, host.gradientNew())
      this.#op('createRadialGradient', g, ...a)
      return g
    }

    // A camera's video or a loaded picture, as itself; another canvas as it is now: what was done
    // to it goes to the host first, and this canvas's calls with the draw, so it's drawn from the
    // source as it stands. Anything else isn't a picture the recorder's context knows.
    drawImage(src, ...a) {
      const from = canvases.get(src)
      if (from) {
        hand(from)
        host.canvasDrawn(from.k)
      } else if (!(typeof src === 'object' && src !== null && /^handle:(video|image)#/.test(kind(src)))) {
        throw new Error("fakeCanvas: drawImage of anything but a texture read back into a canvas isn't recorded")
      }
      this.#op('drawImage', src, ...a)
      hand(this.#r)
    }
  }

  // Properties as set: logged, and read back as given until a size set resets the context.
  const PROPS = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'font']
  const contexts = new WeakMap()
  const contextRecord = (ctx) => {
    const r = contexts.get(ctx)
    if (!r) throw new TypeError('Illegal invocation')
    return r
  }
  for (const p of PROPS) {
    Object.defineProperty(CanvasRenderingContext2D.prototype, p, {
      configurable: true,
      enumerable: true,
      get() {
        return contextRecord(this).props[p]
      },
      set(v) {
        const r = contextRecord(this)
        r.props[p] = v
        push(r, ['set', p, v])
      },
    })
  }

  class OffscreenCanvas {
    #w
    #h
    constructor(width, height) {
      const where = "Failed to construct 'OffscreenCanvas'"
      if (arguments.length < 2) throw new TypeError(`${where}: 2 arguments required, but only ${arguments.length} present.`)
      this.#w = enforceSize(width, where)
      this.#h = enforceSize(height, where)
      const k = host.canvasNew(this.#w, this.#h)
      canvases.set(this, { k, ops: [], ctx: null, props: {} })
      handles.set(this, `handle:offscreen#${k}`)
    }

    get width() {
      return this.#w
    }
    set width(v) {
      this.#w = enforceSize(v, "Failed to set the 'width' property on 'OffscreenCanvas'")
      const r = recordOf(this)
      r.props = {}
      push(r, ['width', Number(v)])
    }
    get height() {
      return this.#h
    }
    set height(v) {
      this.#h = enforceSize(v, "Failed to set the 'height' property on 'OffscreenCanvas'")
      const r = recordOf(this)
      r.props = {}
      push(r, ['height', Number(v)])
    }

    getContext(type) {
      if (type !== '2d') return null
      const r = recordOf(this)
      r.ctx ??= new CanvasRenderingContext2D(this, r)
      return r.ctx
    }
  }

  // three's `Texture`, as far as the scripts use one: its picture, a version three bumps at each
  // upload, and whatever else is set on it.
  class Texture {
    constructor(image) {
      this.image = image
      this.version = 0
    }

    set needsUpdate(v) {
      if (v !== true) return
      this.version++
      const r = canvases.get(this.image)
      if (!r) return
      hand(r)
      const name = host.canvasPublish(r.k)
      handles.set(this, name)
      // What a 3D scene shows of it (three.rs): its own settings and version, its canvas's size.
      if (name !== undefined) {
        const own = {}
        for (const k of Object.keys(this)) if (k !== 'image') own[k] = this[k]
        host.textureShown(name, own, this.image.width, this.image.height)
      }
    }
  }

  // A wired texture's class makes a `Texture` (three's, in the browser): `new seed.constructor(c)`.
  const opaque = bridge.opaque
  const made = new Map()
  bridge.opaque = (name) => {
    if (!name.startsWith('handle:texture#')) return opaque(name)
    let proto = made.get(name)
    if (!proto) {
      proto = ({ [name]: function (image) { return new Texture(image) } })[name].prototype
      made.set(name, proto)
    }
    return Object.create(proto)
  }
  // A handle-named object out of the runtime: its handle.
  bridge.kind = (v) => handles.get(v) ?? kind(v)

  // The end of a run: every canvas's calls to the host.
  const flush = () => {
    for (const r of [...waiting]) hand(r)
  }

  return { OffscreenCanvas, flush }
})
