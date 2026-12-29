/* eslint-disable @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
// three.js's objects for the code nodes (three.rs): a handle on a wire (`three#<n>`) is, in a
// runtime, an object over the flow's store (latch_core::three), so a script walks and changes a
// scene as it does three's (`scene.traverse`, `position.lerp(…)`, `rotation.z = …`,
// `material.color.set('red')`, `camera.lookAt(…)`, `scene.background = texture`).
//
// - Its methods are three's own (three_classes.js, taken when a runtime's first object arrives):
//   a position is a `Vector3`, a colour a `Color`, an object has `Object3D.prototype`'s, a camera
//   its class's, all reading and setting the store through the fields three keeps them in.
// - One object per item for the runtime's life, so `===` (and a Set of them) holds across frames.
// - What a script reads and sets goes to the store as it's done: a value as given (three stores
//   what it's given), a vector's or colour's parts one by one, `rotation` as three's Euler (the
//   quaternion follows it, and it follows the quaternion).
// - `matrix` and `matrixWorld` are Matrix4s, filled on a run's first read of them and by three's
//   updates (the store works a world matrix out whenever it's asked, so the parents' are never old).
// - `userData`, and an object or array a script sets under a name of its own, are the script's:
//   changed in place, they go to the store as the run ends. What isn't data (a function) stays here.
// - Anything else on an item is its stored value (a material's numbers and flags), and a key the
//   item doesn't have is read from the object as JavaScript reads one (`toString`).
// - Not here: a geometry's attributes changed in place, a ShaderMaterial's `uniforms`, layers, and
//   making new objects other than by `clone()` (a script has no THREE to make them with anyway).
(function (host, bridge) {
  'use strict'

  const opaque = bridge.opaque
  const kind = bridge.kind
  const objects = new Map()
  const handles = new WeakMap()
  const protos = new Map()
  let classes = null
  const T = () => (classes ??= host.threeClasses())

  // Counts what may have moved an object: a run's end, and three's updates.
  let stamp = 0
  // What scripts may change in place, sent to the store as a run ends if it changed.
  const live = new Set()

  // Each kind's prototype, named for it (`o.constructor.name` is 'Mesh'), over three's.
  const proto = (k, isObject) => {
    let p = protos.get(k)
    if (!p) {
      p = ({ [k]: function () {} })[k].prototype
      if (isObject) Object.setPrototypeOf(p, (/Camera$/.test(k) && T()[k] ? T()[k] : T().Object3D).prototype)
      protos.set(k, p)
    }
    return p
  }

  // An object of three's class `name` whose fields are the store's.
  const backed = (name, fields, get, set) => {
    const o = Object.create(T()[name].prototype)
    fields.forEach((field, i) => {
      Object.defineProperty(o, field, { get: () => get(i), set: (v) => { set(i, v) }, enumerable: true })
    })
    return o
  }
  const parts = (n, key, name, fields) =>
    backed(name, fields, (i) => host.threeComponent(n, key, i), (i, v) => host.threeSetComponent(n, key, i, v))
  const color = (n, key) => {
    const o = parts(n, key, 'Color', ['r', 'g', 'b'])
    o.isColor = true
    return o
  }
  const quaternion = (n) => {
    const o = parts(n, 'quaternion', 'Quaternion', ['_x', '_y', '_z', '_w'])
    o.isQuaternion = true
    return o
  }

  // `rotation`: the store's is XYZ. In another order the angles are kept here, with the quaternion
  // they made, for as long as it's still that one.
  const euler = (n, q) => {
    let order = 'XYZ'
    let other = null
    const turned = () => {
      const now = [q._x, q._y, q._z, q._w]
      if (!other || now.some((v, i) => v !== other.q[i])) {
        const e = new (T().Euler)().setFromQuaternion(q, order)
        other = { a: [e._x, e._y, e._z], q: now }
      }
      return other.a
    }
    const turn = (a) => {
      const made = new (T().Quaternion)().setFromEuler(new (T().Euler)(a[0], a[1], a[2], order))
      q.copy(made)
      other = { a, q: [made._x, made._y, made._z, made._w] }
    }
    const o = backed('Euler', ['_x', '_y', '_z'], (i) => (order === 'XYZ' ? host.threeEuler(n, i) : turned()[i]), (i, v) => {
      if (order === 'XYZ') host.threeSetEuler(n, i, v)
      else turn(turned().map((a, j) => (j === i ? v : a)))
    })
    Object.defineProperty(o, '_order', {
      get: () => order,
      set(v) {
        if (v === order) return
        const a = [o._x, o._y, o._z]
        order = v
        other = null
        if (v === 'XYZ') a.forEach((x, i) => host.threeSetEuler(n, i, x))
        else turn(a)
      },
      enumerable: true,
    })
    o.isEuler = true
    return o
  }

  // As text, to see a change: a picture or an object of a scene by its handle.
  const text = (v) => {
    try {
      return JSON.stringify(v, (_, x) => {
        if (typeof x !== 'object' || x === null) return x
        const k = kindOf(x)
        return k === 'plain' || k === 'array' ? x : k
      })
    } catch {
      return 'cyclic'
    }
  }
  const isData = (v) => typeof v === 'object' && v !== null && ['plain', 'array'].includes(kindOf(v))

  const COLORS = new Set(['color', 'emissive', 'specular', 'specularColor', 'sheenColor', 'attenuationColor', 'groundColor'])
  // three's own, which are changed and never replaced.
  const FIXED = new Set(['position', 'scale', 'rotation', 'quaternion', 'matrix', 'matrixWorld', 'parent', 'children', 'id', 'uuid'])
  // What three's objects have that the store doesn't keep.
  const UNKEPT = { matrixAutoUpdate: true, matrixWorldAutoUpdate: true, matrixWorldNeedsUpdate: false, pivot: null }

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

    // A matrix, filled when what it's of may have moved since.
    const matrix = (key, fill) => {
      const m = held(key, () => ({ at: -1, value: new (T().Matrix4)() }))
      if (m.at !== stamp) {
        m.at = stamp
        fill(m.value)
      }
      return m.value
    }
    const local = () => matrix('matrix', (m) => m.compose(proxy.position, proxy.quaternion, proxy.scale))
    const world = () => matrix('matrixWorld', (m) => m.fromArray(host.threeWorldMatrix(n)))

    // Data of the script's under `key`: `value` as it has it, `seen` as the store last had it.
    const mine = (key) => {
      const d = own.get(key)
      if (d.at !== stamp) {
        d.at = stamp
        const now = host.threeGet(n, key)
        const seen = text(now)
        if (seen !== d.seen && isData(now)) {
          d.value = now
          d.seen = seen
        }
        live.add(d)
      }
      return d.value
    }
    const keep = (key, value) => {
      const d = { n, key, value, seen: text(value), at: stamp }
      own.set(key, d)
      live.add(d)
      return value
    }

    const methods = {
      add(...children) {
        for (const c of children) if (c?.isObject3D && handles.has(c)) host.threeAdd(n, c.id)
        stamp++
        return proxy
      },
      remove(...children) {
        for (const c of children) if (handles.has(c)) host.threeRemove(n, c.id)
        stamp++
        return proxy
      },
      // three's, which sets `parent` and `children` itself: added where it stands.
      attach(child) {
        const m = new (T().Matrix4)().copy(proxy.matrixWorld).invert()
        if (child.parent !== null) m.multiply(child.parent.matrixWorld)
        child.applyMatrix4(m)
        return methods.add(child)
      },
      clone: () => object(host.threeClone(n)),
      updateMatrix() {
        stamp++
        local()
      },
      updateMatrixWorld() {
        stamp++
        world()
      },
      updateWorldMatrix() {
        stamp++
        world()
      },
    }
    // Everything else of an item's own: a copy of it, and nothing to free (the store does).
    const itemMethods = { clone: methods.clone, dispose() {} }

    const special = (key) => {
      if (isObject) {
        if (key === 'position' || key === 'scale') return held(key, () => parts(n, key, 'Vector3', ['x', 'y', 'z']))
        if (key === 'rotation') return held(key, () => euler(n, special('quaternion')))
        if (key === 'quaternion') return held(key, () => quaternion(n))
        if (key === 'matrix') return local()
        if (key === 'matrixWorld') return world()
        if (key === 'children') return host.threeChildren(n)
        if (key === 'parent') return host.threeParent(n)
        if (key === 'up') return held(key, () => new (T().Vector3)(0, 1, 0))
        if (/Camera$/.test(k)) {
          if (key === 'projectionMatrix' || key === 'projectionMatrixInverse') {
            const m = held(key, () => ({ at: -1, value: new (T().Matrix4)() }))
            if (m.at !== stamp) {
              m.at = stamp
              // Sets both, reading this one again, by now up to date.
              if (key === 'projectionMatrix') proxy.updateProjectionMatrix()
              else m.value.copy(proxy.projectionMatrix).invert()
            }
            return m.value
          }
          if (key === 'matrixWorldInverse') return matrix(key, (m) => m.copy(world()).invert())
          if (key === 'view') return null
        }
        if (Object.hasOwn(methods, key)) return methods[key]
      } else if (Object.hasOwn(itemMethods, key)) {
        return itemMethods[key]
      }
      if (COLORS.has(key) && Array.isArray(host.threeGet(n, key))) return held(key, () => color(n, key))
      if (key === 'userData' && !own.has(key)) {
        const now = host.threeGet(n, key)
        return keep(key, isData(now) ? now : {})
      }
      if (key === 'id') return n
      // The shape of three's, and as lasting.
      if (key === 'uuid') return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
      const d = own.get(key)
      if (d !== undefined && Object.hasOwn(d, 'seen')) return mine(key)
      return undefined
    }
    const target = Object.create(proto(k, isObject))
    const proxy = new Proxy(target, {
      get(t, key, receiver) {
        if (typeof key === 'symbol') return Reflect.get(t, key, receiver)
        const s = special(key)
        if (s !== undefined) return s
        if (host.threeHas(n, key)) return host.threeGet(n, key)
        if (isObject && Object.hasOwn(UNKEPT, key) && !Object.hasOwn(t, key)) return UNKEPT[key]
        return Reflect.get(t, key, receiver)
      },
      set(t, key, v) {
        if (isObject && FIXED.has(key)) return true
        if (typeof key === 'symbol' || typeof v === 'function') return Reflect.set(t, key, v)
        if (isObject && Object.hasOwn(UNKEPT, key)) return Reflect.set(t, key, v)
        if (COLORS.has(key) && v?.isColor) {
          host.threeSet(n, key, [v.r, v.g, v.b])
          return true
        }
        const d = own.get(key)
        if (d !== undefined && Object.hasOwn(d, 'seen')) own.delete(key)
        host.threeSet(n, key, v)
        if (isData(v)) keep(key, v)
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
  const kindOf = (v) => handles.get(v) ?? kind(v)
  bridge.kind = kindOf

  return {
    // A run's end: what a script changed in place, to the store.
    flush() {
      for (const d of live) {
        const now = text(d.value)
        if (now === d.seen) continue
        d.seen = now
        host.threeSet(d.n, d.key, d.value)
      }
      live.clear()
      stamp++
    },
  }
})
