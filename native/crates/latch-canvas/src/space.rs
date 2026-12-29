//! CSS Color 4's colour spaces, into gamma-encoded sRGB: the conversions as the standard's sample
//! code has them (§18), in f64. A colour outside sRGB is clipped channel by channel, as Chrome's
//! canvas draws it (no gamut mapping: `lab(50 200 -200)` is magenta pushed to the edges).

use latch_value::math::{cos, pow, sin};

type Vec3 = [f64; 3];
type Mat3 = [[f64; 3]; 3];

fn mul(m: &Mat3, v: Vec3) -> Vec3 {
    [0, 1, 2].map(|i| m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2])
}

/// A transfer function applied to |x|, the sign kept (the standard extends them to negatives).
fn signed(x: f64, f: impl Fn(f64) -> f64) -> f64 {
    if x < 0.0 { -f(-x) } else { f(x) }
}

fn srgb_to_linear(c: f64) -> f64 {
    signed(c, |c| if c <= 0.04045 { c / 12.92 } else { pow((c + 0.055) / 1.055, 2.4) })
}

fn linear_to_srgb(c: f64) -> f64 {
    signed(c, |c| if c > 0.0031308 { 1.055 * pow(c, 1.0 / 2.4) - 0.055 } else { 12.92 * c })
}

const D50: Vec3 = [0.3457 / 0.3585, 1.0, (1.0 - 0.3457 - 0.3585) / 0.3585];

/// Bradford, D50 to D65.
const D50_TO_D65: Mat3 = [
    [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
    [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
    [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];

const XYZ_TO_LINEAR_SRGB: Mat3 = [
    [12831.0 / 3959.0, -329.0 / 214.0, -1974.0 / 3959.0],
    [-851781.0 / 878810.0, 1648619.0 / 878810.0, 36519.0 / 878810.0],
    [705.0 / 12673.0, -2585.0 / 12673.0, 705.0 / 667.0],
];

const LINEAR_P3_TO_XYZ: Mat3 = [
    [608311.0 / 1250200.0, 189793.0 / 714400.0, 198249.0 / 1000160.0],
    [35783.0 / 156275.0, 247089.0 / 357200.0, 198249.0 / 2500400.0],
    [0.0, 32229.0 / 714400.0, 5220557.0 / 5000800.0],
];

const LINEAR_A98_TO_XYZ: Mat3 = [
    [573536.0 / 994567.0, 263643.0 / 1420810.0, 187206.0 / 994567.0],
    [591459.0 / 1989134.0, 6239551.0 / 9945670.0, 374412.0 / 4972835.0],
    [53769.0 / 1989134.0, 351524.0 / 4972835.0, 4929758.0 / 4972835.0],
];

const LINEAR_PROPHOTO_TO_XYZ_D50: Mat3 = [
    [0.7977666449006423, 0.13518129740053308, 0.0313477341283922],
    [0.2880748288194013, 0.711835234241873, 0.00008993693872564],
    [0.0, 0.0, 0.8251046025104602],
];

const LINEAR_REC2020_TO_XYZ: Mat3 = [
    [63426534.0 / 99577255.0, 20160776.0 / 139408157.0, 47086771.0 / 278816314.0],
    [26158966.0 / 99577255.0, 472592308.0 / 697040785.0, 8267143.0 / 139408157.0],
    [0.0, 19567812.0 / 697040785.0, 295819943.0 / 278816314.0],
];

const OKLAB_TO_LMS: Mat3 = [
    [1.0, 0.3963377773761749, 0.2158037573099136],
    [1.0, -0.1055613458156586, -0.0638541728258133],
    [1.0, -0.0894841775298119, -1.2914855480194092],
];

const LMS_TO_XYZ: Mat3 = [
    [1.2268798758459243, -0.5578149944602171, 0.2813910456659647],
    [-0.0405757452148008, 1.112286803280317, -0.0717110580655164],
    [-0.0763729366746601, -0.4214933324022432, 1.5869240198367816],
];

/// The predefined spaces `color()` takes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Space {
    Srgb,
    SrgbLinear,
    DisplayP3,
    A98Rgb,
    ProphotoRgb,
    Rec2020,
    XyzD50,
    XyzD65,
}

impl Space {
    /// The space `color()` names, ASCII case-insensitively (`xyz` is D65's).
    pub fn named(name: &str) -> Option<Space> {
        Some(match name.to_ascii_lowercase().as_str() {
            "srgb" => Space::Srgb,
            "srgb-linear" => Space::SrgbLinear,
            "display-p3" => Space::DisplayP3,
            "a98-rgb" => Space::A98Rgb,
            "prophoto-rgb" => Space::ProphotoRgb,
            "rec2020" => Space::Rec2020,
            "xyz-d50" => Space::XyzD50,
            "xyz" | "xyz-d65" => Space::XyzD65,
            _ => return None,
        })
    }

    /// A colour in this space, as sRGB (unclipped).
    pub fn to_srgb(self, c: Vec3) -> Vec3 {
        let xyz65 = match self {
            Space::Srgb => return c,
            Space::SrgbLinear => return c.map(linear_to_srgb),
            Space::DisplayP3 => mul(&LINEAR_P3_TO_XYZ, c.map(srgb_to_linear)),
            Space::A98Rgb => mul(&LINEAR_A98_TO_XYZ, c.map(|x| signed(x, |x| pow(x, 563.0 / 256.0)))),
            Space::ProphotoRgb => {
                let lin = c.map(|x| signed(x, |x| if x <= 16.0 / 512.0 { x / 16.0 } else { pow(x, 1.8) }));
                mul(&D50_TO_D65, mul(&LINEAR_PROPHOTO_TO_XYZ_D50, lin))
            }
            Space::Rec2020 => {
                const A: f64 = 1.09929682680944;
                const B: f64 = 0.018053968510807;
                let lin =
                    c.map(|x| signed(x, |x| if x < B * 4.5 { x / 4.5 } else { pow((x + A - 1.0) / A, 1.0 / 0.45) }));
                mul(&LINEAR_REC2020_TO_XYZ, lin)
            }
            Space::XyzD50 => mul(&D50_TO_D65, c),
            Space::XyzD65 => c,
        };
        xyz_to_srgb(xyz65)
    }
}

fn xyz_to_srgb(xyz65: Vec3) -> Vec3 {
    mul(&XYZ_TO_LINEAR_SRGB, xyz65).map(linear_to_srgb)
}

/// CIE Lab (D50), as sRGB.
pub fn lab_to_srgb(l: f64, a: f64, b: f64) -> Vec3 {
    const K: f64 = 24389.0 / 27.0;
    const E: f64 = 216.0 / 24389.0;
    let f1 = (l + 16.0) / 116.0;
    let f0 = a / 500.0 + f1;
    let f2 = f1 - b / 200.0;
    let cube = |f: f64| f * f * f;
    let xyz = [
        if cube(f0) > E { cube(f0) } else { (116.0 * f0 - 16.0) / K },
        if l > K * E { cube(f1) } else { l / K },
        if cube(f2) > E { cube(f2) } else { (116.0 * f2 - 16.0) / K },
    ];
    xyz_to_srgb(mul(&D50_TO_D65, [0, 1, 2].map(|i| xyz[i] * D50[i])))
}

/// Oklab, as sRGB.
pub fn oklab_to_srgb(l: f64, a: f64, b: f64) -> Vec3 {
    let lms = mul(&OKLAB_TO_LMS, [l, a, b]).map(|x| x * x * x);
    xyz_to_srgb(mul(&LMS_TO_XYZ, lms))
}

/// A polar form's chroma and hue (degrees) as its rectangular a and b.
pub fn polar(c: f64, h: f64) -> (f64, f64) {
    let r = h.to_radians();
    (c * cos(r), c * sin(r))
}

/// HSL (hue in degrees, saturation and lightness 0 to 1), as sRGB: the standard's `hslToRgb`.
pub fn hsl_to_srgb(h: f64, s: f64, l: f64) -> Vec3 {
    let a = s * l.min(1.0 - l);
    let f = |n: f64| {
        let k = (n + h / 30.0) % 12.0;
        l - a * (-1f64).max((k - 3.0).min(9.0 - k).min(1.0))
    };
    [f(0.0), f(8.0), f(4.0)]
}

/// HWB (hue in degrees, whiteness and blackness 0 to 1), as sRGB: past a sum of 1 it's grey.
pub fn hwb_to_srgb(h: f64, w: f64, b: f64) -> Vec3 {
    if w + b >= 1.0 {
        let grey = w / (w + b);
        return [grey; 3];
    }
    hsl_to_srgb(h, 1.0, 0.5).map(|c| c * (1.0 - w - b) + w)
}
