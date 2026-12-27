/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Shader on
 * the scripted renderer (tests/helpers/fakeGfx.ts), which logs each compile (the code's hash, the
 * vertex code's, Shadertoy mode, the uniform definitions) and each render (the uniforms as the
 * node hands them over). The engine's part, storing what a preset load asks for, is played by
 * the frames themselves: a frame after a load carries the code and `_presetLoaded` it stored.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'

const cam = { $texture: 'cam' }
/** The code a preset puts in Code. */
const presetCode = (id: string): string => {
  const p = getPresetById(id)!
  return injectUniformDeclarations(p.fragmentCode, p.uniforms)
}

const MAIN = 'void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(1.0); }'
const OTHER = 'void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(0.5); }'
const THIRD = 'void main() { gl_FragColor = vec4(0.25); }'
const VERT = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position, 1.0); }'

/** One of each type, and names that pick each default and label rule. */
const UNIFORMS = `
uniform float u_speed;
uniform float u_rotationAngle;
uniform float zoom;
uniform float u_num_items;
uniform float u_size2;
uniform float u_strength;
uniform float collideDamage;
uniform float u_plain;
uniform int u_segments;
uniform int u_mode;
uniform bool u_enabled;
uniform vec2 u_position;
uniform vec2 u_scale;
uniform vec2 u_center;
uniform vec3 u_color;
uniform vec3 baseCol;
uniform vec3 u_rgbShift;
uniform vec3 u_offset3;
uniform vec3 u_dir;
uniform vec4 u_tintColour;
uniform vec4 u_v4;
uniform ivec3 u_iv;
uniform bvec2 u_bv;
uniform sampler2D u_image;
uniform samplerCube u_env;
uniform mat3 u_m;
${MAIN}`

/**
 * What the parser takes and leaves: precision, arrays, any case, a repeat, the built-in names,
 * comments (a block one taken out before the line ones; a line one ends at any line end), one
 * declaration split over lines, two on one line, and names whose labels split oddly.
 */
const PARSING = [
  'uniform highp float u_hp;',
  'uniform mediump vec2 u_mp;',
  'uniform lowp float u_lp;',
  'uniform float u_arr[4];',
  'uniform float u_arr2 [ 3 ] ;',
  'UNIFORM FLOAT u_shout;',
  'uniform Float u_mixed;',
  'uniform SAMPLER2D u_tex2;',
  'uniform float iTime;',
  'uniform sampler2D u_texture;',
  'uniform float u_hp;',
  '// uniform float u_line_comment;',
  '/* uniform float u_block_comment; */',
  '// a line comment /* that opens a block',
  'uniform float u_hidden_by_block; */ uniform float u_after_block;',
  '// a comment ended by a carriage return\runiform float u_after_cr;',
  '// one ended by a line separator uniform float u_after_ls;',
  'uniform float u_after_comment; // trailing',
  'uniform float u_myParam2;',
  'uniform float u__double;',
  'uniform float a1b2;',
  'uniform float ABC;',
  'uniform float camelCaseXY;',
  'uniform float u_lowp;',
  'uniform float\n  u_split;',
  'uniform float u_a; uniform float u_b;',
  'uniform float u_nosemicolon',
  'uniform float u_bad[];',
  'uniform float u_ünicode;',
  'uniformfloat u_glued;',
  'uniform float　u_wide_spaces;',
  'uniform highpfloat u_glued_precision;',
  'uniform highp u_no_type;',
  // A matrix (left out) takes its name all the same: the float under it (an #else) isn't one.
  '#ifdef SOMETHING\nuniform mat3 u_mat_first;\n#else\nuniform float u_mat_first;\n#endif',
  MAIN,
].join('\n')

const plasma = presetCode('plasma')
const edited = `${plasma}\nuniform float u_extra;`

export default defineVectors({
  net: [
    // Nothing to draw, a heading, and values that aren't text where text is read: each throws
    // where the browser's would (a throw ends a story).
    [
      { inputs: {}, controls: {} },
      { inputs: {}, controls: { code: ' \n\t ' } },
      { inputs: {}, controls: { code: MAIN, preset: '--- Effects ---' } },
      { inputs: {}, controls: { code: MAIN, preset: 7 } },
    ],
    [{ inputs: {}, controls: { code: 42 } }],
    [
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: MAIN, vertexCode: 3 } },
    ],
    // The code's key: the vertex code (blank is the default), and Shadertoy mode as the key
    // spells it and as the compile reads it.
    [
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: MAIN, vertexCode: '  \n' } },
      { inputs: {}, controls: { code: MAIN, vertexCode: VERT } },
      { inputs: {}, controls: { code: MAIN, vertexCode: VERT, shadertoy: false } },
      { inputs: {}, controls: { code: MAIN, vertexCode: VERT, shadertoy: 'no' } },
      { inputs: {}, controls: { code: MAIN, vertexCode: VERT, shadertoy: 0 } },
      { inputs: {}, controls: { code: MAIN, vertexCode: VERT, shadertoy: null } },
      { inputs: {}, controls: { code: MAIN, shadertoy: [1, 2] } },
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: MAIN, preset: 'custom' } },
      { inputs: {}, controls: { code: MAIN, preset: null } },
    ],
    // Every uniform type from the code: its default, then values a control or a wire can hold.
    [
      { inputs: {}, controls: { code: UNIFORMS } },
      {
        inputs: {},
        controls: {
          code: UNIFORMS, u_speed: '3', u_segments: 2.5, u_enabled: true, u_position: [1], u_center: 'x',
          u_color: '#ff8000', baseCol: '#fff', u_rgbShift: '#zz0000', u_offset3: ' #123456', u_dir: [1, '2', null],
          u_tintColour: [1, 2, 3], u_v4: [1, 2, 3, '0.5'],
        },
      },
      {
        inputs: {},
        controls: {
          code: UNIFORMS, u_speed: [2], u_segments: -2.5, u_mode: '7', u_position: [1, '2'], u_color: '#0x1234',
          baseCol: '#-1+f00', u_rgbShift: '# 1 2 3', u_tintColour: [1, 2, 3, null], u_v4: [1, 2, 3, Infinity], u_dir: { 0: 1 },
        },
      },
      {
        inputs: {},
        controls: {
          code: UNIFORMS, u_speed: 'abc', u_segments: NaN, u_mode: [], u_color: [0.1, 0.2], baseCol: '#',
          u_tintColour: 'red', u_v4: [], u_center: [], u_strength: null, u_plain: false, u_bv: [true, 'x'],
        },
      },
      // A vec4's control is a color picker, which has no alpha.
      { inputs: {}, controls: { code: UNIFORMS, u_tintColour: '#ff8000', u_v4: '#0f0' } },
      { inputs: {}, controls: { code: UNIFORMS, u_tintColour: '#zz0000', u_v4: '#11223344' } },
      // -0 is 0 through `|| 0` (an int rounding to it too), but not as a vec4's alpha.
      {
        inputs: {},
        controls: {
          code: UNIFORMS, u_speed: -0, u_segments: -0.3, u_mode: '-0', u_position: [-0, '-0'], u_dir: [-0, -0, -0],
          u_v4: [-0, -0, -0, -0], u_scale: -0,
        },
      },
      {
        inputs: { u_speed: 9, u_segments: null, u_image: cam, iChannel0: cam, iChannel2: cam, u_env: 5 },
        controls: { code: UNIFORMS, u_speed: 2, u_segments: 4 },
        net: [{ texture: ['cam', 64, 32] }],
      },
      {
        inputs: { u_speed: undefined, u_image: 0, iChannel1: 'tex', iChannel3: cam, u_env: cam },
        controls: { code: UNIFORMS, u_speed: 2 },
      },
    ],
    // The parser's edge cases (what it found is the node's `_detectedUniforms`).
    [
      { inputs: {}, controls: { code: PARSING } },
      { inputs: {}, controls: { code: PARSING, u_hp: 2, u_split: '4', u_mp: [9, 9] } },
    ],
    // A compile that fails: it isn't tried again while the code stays; the code before it is still
    // compiled (going back to it compiles nothing), until new code compiles and replaces it.
    [
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: OTHER }, net: [{ gfxCompileFail: "ERROR: 0:12: 'x' : undeclared identifier" }] },
      { inputs: {}, controls: { code: OTHER } },
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: OTHER } },
      { inputs: {}, controls: { code: THIRD } },
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: OTHER } },
    ],
    // The context lost: renders give nothing, with no error, and come back.
    [
      { inputs: {}, controls: { code: MAIN } },
      { inputs: {}, controls: { code: MAIN }, net: [{ gfxLost: true }] },
      { inputs: {}, controls: { code: OTHER } },
      { inputs: {}, controls: { code: OTHER }, net: [{ gfxLost: false }] },
    ],
    // A preset: chosen, it loads (its code, uniforms, ports) and draws its own code that frame;
    // stored, it draws what's in Code, its uniforms as the preset defines them; edited, the
    // edit's too; Custom asks to forget it, while the code stays (and the same number of
    // uniforms keeps the material); chosen again, it loads again.
    [
      { inputs: {}, controls: { preset: 'plasma', code: MAIN } },
      { inputs: {}, controls: { preset: 'plasma', code: plasma, _presetLoaded: 'plasma' } },
      { inputs: { u_scale: 4 }, controls: { preset: 'plasma', code: plasma, _presetLoaded: 'plasma', u_speed: '2' } },
      { inputs: {}, controls: { preset: 'plasma', code: edited, _presetLoaded: 'plasma', u_extra: 0.25 } },
      { inputs: {}, controls: { preset: 'custom', code: edited, _presetLoaded: 'plasma' } },
      { inputs: {}, controls: { preset: 'custom', code: edited, _presetLoaded: 'custom' } },
      { inputs: {}, controls: { preset: 'plasma', code: edited, _presetLoaded: 'custom' } },
      { inputs: {}, controls: { preset: 'plasma', code: plasma, _presetLoaded: 'plasma' } },
    ],
    // Presets whose uniforms aren't floats: a select, bools, a hidden one (no control), a colour
    // list, a multi-pass one (Code takes its last stage), and a name no preset has (Code runs).
    // The node sends none of those uniforms' values; the material keeps its own.
    [
      { inputs: {}, controls: { preset: 'pixel-sort', code: MAIN } },
      { inputs: {}, controls: { preset: 'pixel-sort', code: presetCode('pixel-sort'), _presetLoaded: 'pixel-sort', u_direction: 'vertical', u_reverse: true } },
      { inputs: {}, controls: { preset: 'color-map', code: MAIN, _presetLoaded: 'pixel-sort' } },
      { inputs: {}, controls: { preset: 'color-map', code: presetCode('color-map'), _presetLoaded: 'color-map', u_colors: ['#f00', '#00f'] } },
      { inputs: { iChannel0: cam }, controls: { preset: 'tile', code: MAIN }, net: [{ texture: ['cam', 8, 8] }] },
      { inputs: {}, controls: { preset: 'no-such-preset', code: MAIN, _presetLoaded: 'tile' } },
      { inputs: {}, controls: { preset: 'toString', code: OTHER } },
    ],
  ],
})
