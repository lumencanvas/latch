// VILLAGE: brings the street to life. a = the scene, b = the game. Lights, windows, snowmen, train, sky.
const scene = inputs.a, G = inputs.b
if (!scene || !G) return { result: scene }
let V = getState('V')
if (!V || V.scene !== scene || !V.train) {
  V = { scene, bulbs: [[], [], [], []], windows: [], snowmen: [], train: null, seen: new Set() }
  scene.traverse((o) => {
    if (/^snowman/.test(o.name)) V.snowmen.push({ o, y: o.position.y, r: o.rotation.z })
    if (o.name === 'train') V.train = o
    const m = o.material
    if (!m || V.seen.has(m)) return
    V.seen.add(m)
    const b = /bulb(\d)$/.exec(m.name || '')
    if (b) V.bulbs[+b[1]].push({ m, tree: /Festival/.test(m.name) })
    else if (/sugar_glass|Caramel_window/.test(m.name)) V.windows.push(m)
  })
  setState('V', V)
}
const t = time, excited = G.party || G.clap < 4
const PAL = [[1, 0.25, 0.2], [0.25, 1, 0.4], [1, 0.8, 0.25], [0.35, 0.55, 1]]
V.bulbs.forEach((list, i) => list.forEach(({ m, tree }) => {
  const twinkle = excited ? (Math.floor(t * 6 + i) % 4 < 2 ? 2.6 : 0.25) : 0.75 + 0.45 * Math.sin(t * (1.3 + i * 0.4) + i * 1.9)
  // The tree's own lights come on a quarter at a time as the kids fill it.
  const on = tree ? Math.min(1, Math.max(0.06, G.tree * 4 - i)) : 1
  const c = excited ? PAL[(i + Math.floor(t * 3)) % 4] : [1, 0.8, 0.45]
  m.emissive.setRGB(c[0], c[1], c[2]); m.emissiveIntensity = twinkle * on * (tree ? 1.5 : 1.1)
}))
for (const m of V.windows) m.emissiveIntensity = 0.5 + (1 - G.day) * 0.35 + Math.sin(t * 0.8) * 0.04
V.snowmen.forEach((s, i) => {
  const hop = G.party || G.wind > 0.3 ? Math.abs(Math.sin(t * 6 + i)) * 0.35 : 0
  s.o.position.y = s.y + hop; s.o.rotation.z = s.r + Math.sin(t * (hop ? 9 : 1.2) + i * 2) * (hop ? 0.16 : 0.05)
})
if (V.train) V.train.position.x = G.train < 24 ? -75 + G.train * 5.2 : -400
scene.background = G.sky
return { result: scene }
