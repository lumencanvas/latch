//! core/src/copy.cpp's `borderInterpolate`: where a row or column outside the image reads from.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Border {
    /// `BORDER_CONSTANT`: outside reads the border value (`None` here).
    Constant,
    /// `BORDER_REPLICATE`: `aaaaaa|abcdefgh|hhhhhhh`.
    Replicate,
    /// `BORDER_REFLECT`: `fedcba|abcdefgh|hgfedcb`.
    Reflect,
    /// `BORDER_REFLECT_101` (`BORDER_DEFAULT`): `gfedcb|abcdefgh|gfedcba`.
    Reflect101,
}

/// `borderInterpolate(p, len, borderType)`: the index `p` reads from, or `None` (constant).
pub fn interpolate(p: isize, len: usize, border: Border) -> Option<usize> {
    let len = len as isize;
    if (p as usize) < len as usize && p >= 0 {
        return Some(p as usize);
    }
    match border {
        Border::Replicate => Some(if p < 0 { 0 } else { (len - 1) as usize }),
        Border::Reflect | Border::Reflect101 => {
            let delta = (border == Border::Reflect101) as isize;
            if len == 1 {
                return Some(0);
            }
            let mut p = p;
            loop {
                if p < 0 {
                    p = -p - 1 + delta;
                } else {
                    p = len - 1 - (p - len) - delta;
                }
                if (p as usize) < len as usize && p >= 0 {
                    break;
                }
            }
            Some(p as usize)
        }
        Border::Constant => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reflect_101_reflects_without_repeating_the_edge() {
        let at = |p| interpolate(p, 4, Border::Reflect101).unwrap();
        assert_eq!([at(-1), at(-2), at(-3), at(4), at(5), at(6)], [1, 2, 3, 2, 1, 0]);
        assert_eq!(interpolate(-5, 1, Border::Reflect101), Some(0));
        assert_eq!(interpolate(9, 3, Border::Reflect101), Some(1));
    }
}
