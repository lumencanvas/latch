//! Render 3D's ambient occlusion on the GPU host: three r187's `GTAOPass` (`GTAOShader`,
//! `PoissonDenoiseShader`, `GTAOBlendShader`) as `PostFx` sets it, ported to WGSL for [`crate::fx3d`]
//! to run between the render and the depth of field:
//!
//! - the meshes drawn again with a `MeshNormalMaterial` (`gpu3d`'s `normals`, into [`Ao`]'s normals
//!   and depth): not lines or points, which neither cast nor take occlusion;
//! - **gtao**: at each pixel, how open the horizon is in three directions, six steps each way, turned
//!   by a tiled 5 × 5 magic square;
//! - **denoise**: 16 taps on a disk of up to 8 pixels, turned by a tiled noise, each weighed by how
//!   alike its normal, depth and light are;
//! - **ao_blend**: the picture darkened by it, as far as AO Intensity says.
//!
//! The shaders count rows from the bottom, as WebGL does, so that both noises fall on the pixels they
//! fall on in the app; [`WGSL`]'s `texel` turns that into this host's rows, top first. The denoise's
//! noise is seeded here and random each time in three.js, so its last speckle differs between any two
//! runs of the app too.

use crate::fx3d::{DEPTH, HALF, Tex};

/// The passes' shaders, after `fx3d`'s own: its bindings, uniforms and `at`.
pub(crate) const WGSL: &str = r"
const PI: f32 = 3.14159265359;

// This pixel's uv, rows from the bottom.
fn gl_uv(p: vec4<f32>) -> vec2<f32> { return vec2<f32>(p.x * u.px.x, 1.0 - p.y * u.px.y); }
// The texel a nearest, clamped sample at `uv` takes.
fn texel(uv: vec2<f32>) -> vec2<i32> {
  let size = vec2<f32>(textureDimensions(depth));
  let p = clamp(floor(uv * size), vec2<f32>(0.0), size - 1.0);
  return vec2<i32>(i32(p.x), i32(size.y - 1.0 - p.y));
}
// A tiled noise's texel under this pixel (its rows from the bottom too, as three.js uploads them).
fn tiled(t: texture_2d<f32>, uv: vec2<f32>) -> vec4<f32> {
  let at = vec2<i32>(floor(uv * vec2<f32>(textureDimensions(depth))));
  return textureLoad(t, at % vec2<i32>(textureDimensions(t)), 0);
}
fn depth_at(uv: vec2<f32>) -> f32 { return textureLoad(depth, texel(uv), 0); }
// (three.c decodes a normal's colour as it does any other's, sRGB, on the way to linear light)
fn normal_at(t: texture_2d<f32>, uv: vec2<f32>) -> vec3<f32> { return 2.0 * srgb(textureLoad(t, texel(uv), 0).rgb) - 1.0; }
fn view_position(uv: vec2<f32>, d: f32) -> vec3<f32> {
  let v = u.unproject * vec4<f32>(vec3<f32>(uv, d) * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
// The surface seen where `position` (in view space) falls on the screen.
fn seen_at(position: vec3<f32>) -> vec3<f32> {
  let clip = u.project * vec4<f32>(position, 1.0);
  let uv = clip.xy / clip.w * 0.5 + 0.5;
  return view_position(uv, depth_at(uv));
}
// A horizon's cosine raised by a sample `delta` away, less the further along it is.
fn raised(cosine: f32, delta: vec3<f32>, view_dir: vec3<f32>, step: i32) -> f32 {
  // (thickness 1; a sample on the pixel itself has no direction)
  if (abs(delta.z) >= 1.0 || dot(delta, delta) == 0.0) { return cosine; }
  return cosine + max(0.0, (dot(view_dir, normalize(delta)) - cosine) * (2.0 / f32(step + 2)));
}

// GTAOShader: t0 the normals, t1 the magic square; a = radius, perspective (1) or not.
@fragment fn gtao(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = gl_uv(p);
  let d = depth_at(uv);
  if (d >= 1.0) { return vec4<f32>(1.0); }
  let position = view_position(uv, d);
  let normal = normal_at(t0, uv);
  let noise = tiled(t1, uv);
  let tangent = normalize(vec3<f32>(noise.xy * 2.0 - 1.0, 0.0));
  let turn = mat3x3<f32>(tangent, vec3<f32>(-tangent.y, tangent.x, 0.0), vec3<f32>(0.0, 0.0, 1.0));
  let view_dir = select(vec3<f32>(0.0, 0.0, 1.0), normalize(-position), u.a.y > 0.5);
  var ao = 0.0;
  for (var i = 0; i < 3; i++) {
    let angle = f32(i) / 3.0 * PI;
    let dir = normalize(turn * vec3<f32>(cos(angle), sin(angle), 0.0));
    let slice_bitangent = normalize(cross(dir, view_dir));
    let slice_tangent = cross(slice_bitangent, view_dir);
    let in_slice = normalize(normal - slice_bitangent * dot(normal, slice_bitangent));
    let to_normal = cross(in_slice, slice_bitangent);
    var h = vec2<f32>(dot(view_dir, to_normal), dot(view_dir, -to_normal));
    for (var j = 0; j < 6; j++) {
      let offset = dir * u.a.x * (0.5 + 0.5 * noise.w) * (f32(j + 1) / 6.0);
      h.x = raised(h.x, seen_at(position + offset) - position, view_dir, j);
      h.y = raised(h.y, seen_at(position - offset) - position, view_dir, j);
    }
    h = clamp(h, vec2<f32>(-1.0), vec2<f32>(1.0));
    let sines = sqrt(1.0 - h * h);
    let nx = dot(in_slice, slice_tangent);
    let ny = dot(in_slice, view_dir);
    let nxb = 0.5 * (acos(h.y) - acos(h.x) + sines.x * h.x - sines.y * h.y);
    let nyb = 0.5 * (2.0 - h.x * h.x - h.y * h.y);
    ao += nx * nxb + ny * nyb;
  }
  return vec4<f32>(vec3<f32>(clamp(ao / 3.0, 0.0, 1.0)), 1.0);
}

// PoissonDenoiseShader: t0 the occlusion, t1 the normals, t2 the noise. lumaPhi 10, depthPhi 2,
// normalPhi 3, radius 8, two rings.
@fragment fn denoise(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = gl_uv(p);
  let d = depth_at(uv);
  let normal = normal_at(t1, uv);
  if (d == 1.0 || dot(normal, normal) == 0.0) { return vec4<f32>(1.0); }
  let center = at(t0, p.xy * u.px).r;
  let position = view_position(uv, d);
  let turn = tiled(t2, uv).x * 2.0 * PI;
  let rotation = mat2x2<f32>(sin(turn), -cos(turn), sin(turn), cos(turn));
  var total = 1.0;
  var sum = center;
  for (var i = 0; i < 16; i++) {
    let angle = f32(i) * PI / 4.0;
    let reach = 1.0 + f32(i) / 15.0 * 7.0;
    let tap = uv + rotation * (vec2<f32>(cos(angle), sin(angle)) * reach * u.px);
    let light = at(t0, vec2<f32>(tap.x, 1.0 - tap.y)).r;
    let same_normal = pow(max(dot(normal, normal_at(t1, tap)), 0.0), 3.0);
    let same_light = max(1.0 - abs(light - center) / 10.0, 0.0);
    let apart = abs(dot(position - view_position(tap, depth_at(tap)), normal));
    let w = same_light * max(1.0 - apart / 2.0, 0.0) * same_normal;
    sum += w * light;
    total += w;
  }
  return vec4<f32>(vec3<f32>(sum / total), 1.0);
}

// GTAOBlendShader over the picture it multiplies: t0 the picture, t1 the occlusion; a = intensity.
@fragment fn ao_blend(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = p.xy * u.px;
  let picture = at(t0, uv);
  let light = at(t1, uv);
  return vec4<f32>(picture.rgb * mix(vec3<f32>(1.0), light.rgb, u.a.x), picture.a * light.a);
}
";

/// The occlusion's targets at one size, and its noises.
pub(crate) struct Ao {
    pub size: (u32, u32),
    /// The meshes' normals (`n * 0.5 + 0.5`, decoded from sRGB) and depth.
    pub normal: Tex,
    pub depth: Tex,
    pub open: Tex,
    pub soft: Tex,
    pub square: Tex,
    pub noise: Tex,
}

impl Ao {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue, w: u32, h: u32) -> Ao {
        Ao {
            size: (w, h),
            normal: Tex::new(device, w, h, HALF),
            depth: Tex::new(device, w, h, DEPTH),
            open: Tex::new(device, w, h, HALF),
            soft: Tex::new(device, w, h, HALF),
            square: Tex::filled(device, queue, SQUARE, &square_noise()),
            noise: Tex::filled(device, queue, NOISE, &simplex_noise()),
        }
    }
}

/// `_renderOverride`'s clear colour, `0x7777ff`: 0.184475 in the linear light three.js clears a target
/// in, decoded once more as the normals beside it are.
pub(crate) const NORMAL_CLEAR: [f32; 4] = [0.028_47, 0.028_47, 1.0, 1.0];

const SQUARE: u32 = 5;
const NOISE: u32 = 64;

/// `generateMagicSquareNoise()`: a direction a texel, in the order of a 5 × 5 magic square.
fn square_noise() -> Vec<u8> {
    let n = SQUARE as i32;
    let mut square = [0i32; (SQUARE * SQUARE) as usize];
    let (mut i, mut j, mut k) = (n / 2, n - 1, 1);
    while k <= n * n {
        if i == -1 && j == n {
            (i, j) = (0, n - 2);
        } else {
            j = if j == n { 0 } else { j };
            i = if i < 0 { n - 1 } else { i };
        }
        let slot = &mut square[(i * n + j) as usize];
        if *slot != 0 {
            (i, j) = (i + 1, j - 2);
            continue;
        }
        *slot = k;
        k += 1;
        (i, j) = (i - 1, j + 1);
    }
    let byte = |x: f64| ((x * 0.5 + 0.5) * 255.0) as u8;
    let turn = |a: &i32| 2.0 * std::f64::consts::PI * f64::from(*a) / square.len() as f64;
    square
        .iter()
        .flat_map(|a| [byte(latch_value::math::cos(turn(a))), byte(latch_value::math::sin(turn(a))), 127, 255])
        .collect()
}

/// `GTAOPass._generateNoise()`, of which the denoise reads the red channel: three.js's 2D simplex noise
/// at whole coordinates, its table seeded here.
fn simplex_noise() -> Vec<u8> {
    let mut seed = 1u32;
    let table: Vec<usize> = std::iter::repeat_with(|| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 24) as usize
    })
    .take(256)
    .collect();
    let perm = |i: usize| table[i & 255];
    // The first two of each of grad3's.
    const GRAD: [[f64; 2]; 12] = [
        [1.0, 1.0],
        [-1.0, 1.0],
        [1.0, -1.0],
        [-1.0, -1.0],
        [1.0, 0.0],
        [-1.0, 0.0],
        [1.0, 0.0],
        [-1.0, 0.0],
        [0.0, 1.0],
        [0.0, -1.0],
        [0.0, 1.0],
        [0.0, -1.0],
    ];
    let sqrt3 = 3f64.sqrt();
    let (skew, unskew) = (0.5 * (sqrt3 - 1.0), (3.0 - sqrt3) / 6.0);
    let noise = |x: f64, y: f64| {
        let s = (x + y) * skew;
        let (i, j) = ((x + s).floor(), (y + s).floor());
        let t = (i + j) * unskew;
        let (x0, y0) = (x - (i - t), y - (j - t));
        let (i1, j1) = if x0 > y0 { (1, 0) } else { (0, 1) };
        let (ii, jj) = (i as usize & 255, j as usize & 255);
        [(0, 0, 0.0), (i1, j1, unskew), (1, 1, 2.0 * unskew)]
            .into_iter()
            .map(|(di, dj, back)| {
                let (x, y) = (x0 - di as f64 + back, y0 - dj as f64 + back);
                let near = 0.5 - x * x - y * y;
                let g = GRAD[perm(ii + di + perm(jj + dj)) % 12];
                if near < 0.0 { 0.0 } else { near * near * near * near * (g[0] * x + g[1] * y) }
            })
            .sum::<f64>()
            * 70.0
    };
    let size = NOISE as usize;
    (0..size * size)
        .flat_map(|k| [((noise((k / size) as f64, (k % size) as f64) * 0.5 + 0.5) * 255.0) as u8, 0, 0, 255])
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_square_is_three_js_s() {
        // generateMagicSquareNoise()'s texture, read from three r187 (blue 127 and alpha 255 throughout).
        let want: [[u8; 2]; 25] = [
            [46, 225],
            [220, 214],
            [220, 40],
            [46, 29],
            [24, 52],
            [239, 188],
            [195, 19],
            [166, 6],
            [8, 80],
            [73, 242],
            [255, 127],
            [135, 0],
            [1, 111],
            [103, 252],
            [250, 159],
            [103, 2],
            [1, 143],
            [135, 254],
            [166, 248],
            [250, 95],
            [8, 174],
            [24, 202],
            [195, 235],
            [239, 66],
            [73, 12],
        ];
        assert_eq!(square_noise(), want.iter().flat_map(|[r, g]| [*r, *g, 127, 255]).collect::<Vec<u8>>());
    }

    #[test]
    fn the_noise_turns_every_way() {
        let n = simplex_noise();
        let red: Vec<u8> = n.chunks(4).map(|t| t[0]).collect();
        assert_eq!(red.len(), 4096);
        assert!(
            red.iter().any(|r| *r < 40) && red.iter().any(|r| *r > 215),
            "{:?}",
            (red.iter().min(), red.iter().max())
        );
    }
}
