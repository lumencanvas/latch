//! video/src/bgfg_gaussmix2.cpp `BackgroundSubtractorMOG2` on the CPU (`MOG2Invoker`), with its
//! defaults: five Gaussians a pixel, background ratio 0.9, generation threshold 9, initial variance
//! 15 (between 4 and 75), complexity prior 0.05, shadows marked 127 below a ratio of 0.5.

/// One pixel's Gaussian: `GMM { weight, variance }`.
#[derive(Clone, Copy, Default)]
struct Gmm {
    weight: f32,
    variance: f32,
}

const NMIXTURES: usize = 5;
const BACKGROUND_RATIO: f32 = 0.9;
const VAR_THRESHOLD_GEN: f32 = 3.0 * 3.0;
const VAR_INIT: f32 = 15.0;
const VAR_MAX: f32 = 5.0 * VAR_INIT;
const VAR_MIN: f32 = 4.0;
const CT: f32 = 0.05;
const SHADOW_VALUE: u8 = 127;
const TAU: f32 = 0.5;

/// A subtractor: the model of each pixel, as `createBackgroundSubtractorMOG2(history, varThreshold,
/// detectShadows)` makes it.
pub struct Mog2 {
    history: i32,
    /// `varThreshold`, through the constructor's float.
    var_threshold: f64,
    detect_shadows: bool,
    size: (usize, usize, usize),
    nframes: i32,
    gmm: Vec<Gmm>,
    mean: Vec<f32>,
    modes: Vec<u8>,
}

impl Mog2 {
    pub fn new(history: i32, var_threshold: f64, detect_shadows: bool) -> Mog2 {
        let vt = var_threshold as f32;
        Mog2 {
            history: if history > 0 { history } else { 500 },
            var_threshold: f64::from(if vt > 0.0 { vt } else { 4.0 * 4.0 }),
            detect_shadows,
            size: (0, 0, 0),
            nframes: 0,
            gmm: Vec::new(),
            mean: Vec::new(),
            modes: Vec::new(),
        }
    }

    /// `apply(image, fgmask)` (learning rate -1): the mask, 255 foreground, 127 shadow, 0 background.
    pub fn apply(&mut self, data: &[u8], w: usize, h: usize, cn: usize) -> Vec<u8> {
        if self.nframes == 0 || self.size != (w, h, cn) {
            self.size = (w, h, cn);
            self.nframes = 0;
            self.gmm = vec![Gmm::default(); w * h * NMIXTURES];
            self.mean = vec![0.0; w * h * NMIXTURES * cn];
            self.modes = vec![0; w * h];
        }
        self.nframes += 1;
        let lr = 1.0 / f64::from((2 * self.nframes).min(self.history));
        let alpha_t = lr as f32;
        let tb = self.var_threshold as f32;
        let prune = (-lr * f64::from(CT)) as f32;
        let (var_min, var_max) = (VAR_MIN.min(VAR_MAX), VAR_MIN.max(VAR_MAX));
        let alpha1 = 1.0 - alpha_t;
        let mut mask = vec![0u8; w * h];
        let mut d = [0f32; 4];
        for (p, out) in mask.iter_mut().enumerate() {
            let px: Vec<f32> = data[p * cn..(p + 1) * cn].iter().map(|&v| f32::from(v)).collect();
            let gmm = &mut self.gmm[p * NMIXTURES..(p + 1) * NMIXTURES];
            let mean = &mut self.mean[p * NMIXTURES * cn..(p + 1) * NMIXTURES * cn];
            let mut background = false;
            let mut fits = false;
            let mut nmodes = self.modes[p] as usize;
            let mut total = 0f32;
            let mut mode = 0;
            while mode < nmodes {
                let mut weight = alpha1 * gmm[mode].weight + prune;
                let mut swaps = 0;
                if !fits {
                    let var = gmm[mode].variance;
                    let m = &mean[mode * cn..(mode + 1) * cn];
                    let dist2 = if cn == 3 {
                        d[0] = m[0] - px[0];
                        d[1] = m[1] - px[1];
                        d[2] = m[2] - px[2];
                        d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
                    } else {
                        let mut s = 0.0;
                        for c in 0..cn {
                            d[c] = m[c] - px[c];
                            s += d[c] * d[c];
                        }
                        s
                    };
                    if total < BACKGROUND_RATIO && dist2 < tb * var {
                        background = true;
                    }
                    if dist2 < VAR_THRESHOLD_GEN * var {
                        fits = true;
                        weight += alpha_t;
                        let k = alpha_t / weight;
                        for c in 0..cn {
                            mean[mode * cn + c] -= k * d[c];
                        }
                        let varnew = (var + k * (dist2 - var)).max(var_min).min(var_max);
                        gmm[mode].variance = varnew;
                        let mut i = mode;
                        while i > 0 {
                            if weight < gmm[i - 1].weight {
                                break;
                            }
                            swaps += 1;
                            gmm.swap(i, i - 1);
                            for c in 0..cn {
                                mean.swap(i * cn + c, (i - 1) * cn + c);
                            }
                            i -= 1;
                        }
                    }
                }
                if weight < -prune {
                    weight = 0.0;
                    nmodes -= 1;
                }
                gmm[mode - swaps].weight = weight;
                total += weight;
                mode += 1;
            }
            let inv = if total.abs() > f32::EPSILON { 1.0 / total } else { 0.0 };
            for g in gmm.iter_mut().take(nmodes) {
                g.weight *= inv;
            }
            if !fits && alpha_t > 0.0 {
                let mode = if nmodes == NMIXTURES {
                    NMIXTURES - 1
                } else {
                    nmodes += 1;
                    nmodes - 1
                };
                if nmodes == 1 {
                    gmm[mode].weight = 1.0;
                } else {
                    gmm[mode].weight = alpha_t;
                    for g in gmm.iter_mut().take(nmodes - 1) {
                        g.weight *= alpha1;
                    }
                }
                mean[mode * cn..(mode + 1) * cn].copy_from_slice(&px);
                gmm[mode].variance = VAR_INIT;
                let mut i = nmodes - 1;
                while i > 0 {
                    if alpha_t < gmm[i - 1].weight {
                        break;
                    }
                    gmm.swap(i, i - 1);
                    for c in 0..cn {
                        mean.swap(i * cn + c, (i - 1) * cn + c);
                    }
                    i -= 1;
                }
            }
            self.modes[p] = nmodes as u8;
            *out = if background {
                0
            } else if self.detect_shadows && shadow(&px, nmodes, gmm, mean, tb) {
                SHADOW_VALUE
            } else {
                255
            };
        }
        mask
    }
}

/// `detectShadowGMM(data, nchannels, nmodes, gmm, mean, Tb, TB, tau)`.
fn shadow(px: &[f32], nmodes: usize, gmm: &[Gmm], mean: &[f32], tb: f32) -> bool {
    let cn = px.len();
    let mut t_weight = 0f32;
    for (mode, g) in gmm.iter().enumerate().take(nmodes) {
        let m = &mean[mode * cn..(mode + 1) * cn];
        let mut numerator = 0f32;
        let mut denominator = 0f32;
        for c in 0..cn {
            numerator += px[c] * m[c];
            denominator += m[c] * m[c];
        }
        if denominator == 0.0 {
            return false;
        }
        if numerator <= denominator && numerator >= TAU * denominator {
            let a = numerator / denominator;
            let mut dist2a = 0f32;
            for c in 0..cn {
                let dd = a * m[c] - px[c];
                dist2a += dd * dd;
            }
            if dist2a < tb * g.variance * a * a {
                return true;
            }
        }
        t_weight += g.weight;
        if t_weight > BACKGROUND_RATIO {
            return false;
        }
    }
    false
}
