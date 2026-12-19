// HANDS: where each gingerbread man's hands and head really are in the scene (a to d = the cookies).
const at = (root, name) => {
  const key = `${root.uuid}:${name}`
  const o = getState(key) || root.getObjectByName(name)
  if (!o) return null
  setState(key, o)
  o.updateWorldMatrix(true, false)
  const e = o.matrixWorld.elements
  return [e[12], e[13], e[14]]
}
return { result: ['a', 'b', 'c', 'd'].map((k) => {
  const m = inputs[k]
  return m && m.scale.x > 0.2 ? { left: at(m, 'leftHand'), right: at(m, 'rightHand'), head: at(m, 'head') } : null
}) }
