/* eslint-disable @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
// three.js's objects for the code nodes (three.rs): a handle on a wire (`three#<n>`) is, in a
// runtime, an object over the flow's store (latch_core::three), so a script walks and changes a
// scene as it does three's (the Village scripts: `scene.traverse`, names, `position.y = …`,
// `rotation.z = …`, `material.emissive.setRGB(…)`, `scene.background = texture`).
//
// - One object per item for the runtime's life, so `===` (and a Set of them) holds across frames.
// - What a script reads and sets goes to the store as it's done: a value as given (three stores
//   what it's given), a vector's or colour's parts one by one, `rotation` as three's Euler (the
//   quaternion follows it, and it follows the quaternion).
// - Anything else on an item is its stored value (a material's numbers and flags), and a key the
//   item doesn't have is read from the object as JavaScript reads one (`toString`).
// - Not here: three's methods beyond `traverse`, `getObjectByName`, `set` and `setRGB` (a script
//   calling another gets "not a function"), and `userData` changed in place (a read is a copy).
(function (host, bridge) {
  'use strict'

  const opaque = bridge.opaque
  const kind = bridge.kind
  const objects = new Map()
  const handles = new WeakMap()
  const protos = new Map()
  // Each kind's prototype, named for it (`o.constructor.name` is 'Mesh').
  const proto = (k) => {
    let p = protos.get(k)
    if (!p) {
      p = ({ [k]: function () {} })[k].prototype
      protos.set(k, p)
    }
    return p
  }

  // A vector's (position, scale), a colour's or a quaternion's parts, read and set through the store.
  const parts = (n, key, names, kindName, methods) => {
    const o = Object.create(proto(kindName))
    names.forEach((name, i) => {
      Object.defineProperty(o, name, {
        get: () => host.threeComponent(n, key, i),
        set: (v) => {
          host.threeSetComponent(n, key, i, v)
        },
        enumerable: true,
      })
    })
    Object.assign(o, methods(o))
    return o
  }
  const vector = (n, key) => parts(n, key, ['x', 'y', 'z'], 'Vector3', (o) => ({
    isVector3: true,
    set(x, y, z) {
      o.x = x
      o.y = y
      // three's `set(x, y, z = this.z)`.
      if (z !== undefined) o.z = z
      return o
    },
  }))
  const color = (n, key) => parts(n, key, ['r', 'g', 'b'], 'Color', (o) => ({
    isColor: true,
    // Its working space is linear, as three's ColorManagement has it: set as given.
    setRGB(r, g, b) {
      o.r = r
      o.g = g
      o.b = b
      return o
    },
  }))
  const euler = (n) => {
    const o = Object.create(proto('Euler'))
    ;['x', 'y', 'z'].forEach((name, i) => {
      Object.defineProperty(o, name, {
        get: () => host.threeEuler(n, i),
        set: (v) => {
          host.threeSetEuler(n, i, v)
        },
        enumerable: true,
      })
    })
    o.isEuler = true
    o.order = 'XYZ'
    o.set = (x, y, z) => {
      host.threeSetEuler(n, 0, x)
      host.threeSetEuler(n, 1, y)
      host.threeSetEuler(n, 2, z)
      return o
    }
    return o
  }

  const COLORS = new Set(['color', 'emissive', 'specular', 'specularColor', 'sheenColor', 'attenuationColor', 'groundColor'])

  const object = (n) => {
    const known = objects.get(n)
    if (known) return known
    const k = host.threeKind(n)
    if (k === undefined) return opaque(`three#${n}`)
    const own = new Map()
    const held = (key, make) => {
      let v = own.get(key)
      if (v === undefined) {
        v = make()
        own.set(key, v)
      }
      return v
    }
    const isObject = host.threeIsObject(n)
    const methods = {
      traverse(callback) {
        callback(proxy)
        const children = proxy.children
        for (let i = 0, l = children.length; i < l; i++) children[i].traverse(callback)
      },
      getObjectByName(name) {
        if (proxy.name === name) return proxy
        for (const c of proxy.children) {
          const found = c.getObjectByName(name)
          if (found !== undefined) return found
        }
        return undefined
      },
    }
    const special = (key) => {
      if (isObject && (key === 'position' || key === 'scale')) return held(key, () => vector(n, key))
      if (isObject && key === 'rotation') return held(key, () => euler(n))
      if (isObject && key === 'quaternion') {
        return held(key, () => parts(n, key, ['x', 'y', 'z', 'w'], 'Quaternion', () => ({ isQuaternion: true })))
      }
      if (COLORS.has(key) && Array.isArray(host.threeGet(n, key))) return held(key, () => color(n, key))
      if (key === 'children') return host.threeChildren(n)
      if (key === 'parent') return host.threeParent(n)
      if (isObject && (key === 'traverse' || key === 'getObjectByName')) return methods[key]
      return undefined
    }
    const target = Object.create(proto(k))
    const proxy = new Proxy(target, {
      get(t, key, receiver) {
        if (typeof key === 'symbol') return Reflect.get(t, key, receiver)
        const s = special(key)
        if (s !== undefined) return s
        if (host.threeHas(n, key)) return host.threeGet(n, key)
        return Reflect.get(t, key, receiver)
      },
      set(t, key, v) {
        if (typeof key === 'symbol') return Reflect.set(t, key, v)
        host.threeSet(n, key, v)
        return true
      },
      has(t, key) {
        return (typeof key === 'string' && (special(key) !== undefined || host.threeHas(n, key))) || Reflect.has(t, key)
      },
    })
    objects.set(n, proxy)
    handles.set(proxy, `three#${n}`)
    return proxy
  }

  bridge.opaque = (name) => {
    const m = /^three#(\d+)$/.exec(name)
    return m ? object(Number(m[1])) : opaque(name)
  }
  // An item out of the runtime: its handle.
  bridge.kind = (v) => handles.get(v) ?? kind(v)

  return {}
})
