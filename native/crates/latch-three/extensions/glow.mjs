// Instances 3D's glow (src/renderer/registry/3d/instances-3d/node.ts): the app patches its standard
// material's fragment shader (onBeforeCompile) so the emissive term is multiplied by the copy's own
// colour (WebGL's vColor, which carries the instance colour). In r187's node material that is the
// emissive node times the instance colour's varying, which r187 fills for an InstancedMesh with
// instanceColor. A three.c generator extension (three.c's tools/extensions/), built at run time by
// three.c's builder from this file (embedded as ext-glow.mjs). It declares no values of its own, so
// its hook fills nothing; a shadow caster's depth program is left as it is.
export const name = 'glow';
export async function apply({ TSL, mat, kind }) {
  if (kind === 'depth') return;
  mat.emissiveNode = TSL.materialEmissive.mul(TSL.instanceColor);
}
