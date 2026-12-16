//! `Array.prototype.sort(comparefn)` as V8 runs it (`third_party/v8/builtins/array-sort.tq`):
//! TimSort, after CPython's `listsort`. With a comparator that orders consistently any stable
//! sort gives the same result; with one that doesn't (a NaN, which the spec reads as 0, so "equal"
//! to everything; answers that contradict each other), the order is whatever V8's algorithm
//! leaves, so it's ported step for step, comparisons in the same order with the same arguments.
//! `tests/sort.rs` checks it against V8 itself (`tests/sort_v8.mjs`).
//!
//! What V8 does around the algorithm is the caller's: `undefined` elements (and holes) are taken
//! out first, never passed to the comparator, and put back at the end ([`sort_values_by`]).

use crate::Value;

/// A run winning this many times in a row turns a merge to galloping (`kMinGallopWins`); the
/// threshold then moves with how well galloping pays.
const MIN_GALLOP: usize = 7;

/// Sorts `v` as `v.sort((a, b) => cmp(a, b))` does in V8, the comparator's answer taken as
/// `ToNumber`'s: below 0, `a` goes first; NaN counts as 0.
pub fn sort_by<T: Clone>(v: &mut [T], mut cmp: impl FnMut(&T, &T) -> f64) {
    let mut s = State { work: v, temp: Vec::new(), runs: Vec::new(), min_gallop: MIN_GALLOP };
    s.sort(&mut |a: &T, b: &T| {
        let order = cmp(a, b);
        if order.is_nan() { 0.0 } else { order }
    });
}

/// [`sort_by`] over JavaScript values: `undefined` (and holes, which a native array holds as
/// `undefined`) is never compared and goes last, as V8 compacts the array before sorting.
pub fn sort_values_by(v: &mut Vec<Value>, cmp: impl FnMut(&Value, &Value) -> f64) {
    let undefined = v.iter().filter(|x| matches!(x, Value::Undefined)).count();
    v.retain(|x| !matches!(x, Value::Undefined));
    sort_by(v, cmp);
    v.extend(std::iter::repeat_n(Value::Undefined, undefined));
}

struct State<'a, T> {
    work: &'a mut [T],
    temp: Vec<T>,
    /// Pending runs: (base, length).
    runs: Vec<(usize, usize)>,
    min_gallop: usize,
}

/// `ComputeMinRunLength`: n itself below 64, else a length between 32 and 64 that splits n into
/// runs of nearly equal, power-of-two count.
fn min_run_length(mut n: usize) -> usize {
    let mut r = 0;
    while n >= 64 {
        r |= n & 1;
        n >>= 1;
    }
    n + r
}

impl<T: Clone> State<'_, T> {
    fn sort(&mut self, cmp: &mut impl FnMut(&T, &T) -> f64) {
        let length = self.work.len();
        if length < 2 {
            return;
        }
        let mut remaining = length;
        let mut low = 0;
        let min_run = min_run_length(remaining);
        while remaining != 0 {
            let mut run = self.count_and_make_run(low, low + remaining, cmp);
            if run < min_run {
                let forced = min_run.min(remaining);
                self.binary_insertion_sort(low, low + run, low + forced, cmp);
                run = forced;
            }
            self.runs.push((low, run));
            self.merge_collapse(cmp);
            low += run;
            remaining -= run;
        }
        self.merge_force_collapse(cmp);
    }

    /// `BinaryInsertionSort(low, start, high)`: `[low, start)` is sorted; each element after it is
    /// placed by binary search, after any it compares equal to.
    fn binary_insertion_sort(&mut self, low: usize, start: usize, high: usize, cmp: &mut impl FnMut(&T, &T) -> f64) {
        let mut start = if low == start { start + 1 } else { start };
        while start < high {
            let (mut left, mut right) = (low, start);
            let pivot = self.work[start].clone();
            while left < right {
                let mid = left + ((right - left) >> 1);
                if cmp(&pivot, &self.work[mid]) < 0.0 {
                    right = mid;
                } else {
                    left = mid + 1;
                }
            }
            self.work[left..=start].rotate_right(1);
            self.work[left] = pivot;
            start += 1;
        }
    }

    /// `CountAndMakeRun(low, high)`: the run starting at `low`, ascending (each not below the one
    /// before) or strictly descending, which is reversed in place.
    fn count_and_make_run(&mut self, low: usize, high: usize, cmp: &mut impl FnMut(&T, &T) -> f64) -> usize {
        let next = low + 1;
        if next == high {
            return 1;
        }
        let mut run = 2;
        let descending = cmp(&self.work[next], &self.work[low]) < 0.0;
        let mut previous = next;
        for idx in next + 1..high {
            let order = cmp(&self.work[idx], &self.work[previous]);
            if descending {
                if order >= 0.0 {
                    break;
                }
            } else if order < 0.0 {
                break;
            }
            previous = idx;
            run += 1;
        }
        if descending {
            self.work[low..low + run].reverse();
        }
        run
    }

    fn run_invariant_established(&self, n: usize) -> bool {
        if n < 2 {
            return true;
        }
        self.runs[n - 2].1 > self.runs[n - 1].1 + self.runs[n].1
    }

    /// `MergeCollapse`: merges until the pending runs' lengths shrink as the invariants say.
    fn merge_collapse(&mut self, cmp: &mut impl FnMut(&T, &T) -> f64) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            if !self.run_invariant_established(n + 1) || !self.run_invariant_established(n) {
                if self.runs[n - 1].1 < self.runs[n + 1].1 {
                    n -= 1;
                }
                self.merge_at(n, cmp);
            } else if self.runs[n].1 <= self.runs[n + 1].1 {
                self.merge_at(n, cmp);
            } else {
                break;
            }
        }
    }

    /// `MergeForceCollapse`: merges every pending run, at the end.
    fn merge_force_collapse(&mut self, cmp: &mut impl FnMut(&T, &T) -> f64) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            if n > 0 && self.runs[n - 1].1 < self.runs[n + 1].1 {
                n -= 1;
            }
            self.merge_at(n, cmp);
        }
    }

    /// `MergeAt(i)`: merges pending runs i and i + 1.
    fn merge_at(&mut self, i: usize, cmp: &mut impl FnMut(&T, &T) -> f64) {
        let (mut base_a, mut length_a) = self.runs[i];
        let (base_b, mut length_b) = self.runs[i + 1];
        self.runs[i].1 = length_a + length_b;
        self.runs.remove(i + 1);

        // Where does b start in a? Elements of a before that are in place already.
        let key_right = self.work[base_b].clone();
        let k = gallop_right(self.work, &key_right, base_a, length_a, 0, cmp);
        base_a += k;
        length_a -= k;
        if length_a == 0 {
            return;
        }
        // Where does a end in b? Elements of b after that are in place already.
        let key_left = self.work[base_a + length_a - 1].clone();
        length_b = gallop_left(self.work, &key_left, base_b, length_b, length_b - 1, cmp);
        if length_b == 0 {
            return;
        }
        if length_a <= length_b {
            self.merge_low(base_a, length_a, base_b, length_b, cmp);
        } else {
            self.merge_high(base_a, length_a, base_b, length_b, cmp);
        }
    }

    /// `MergeLow`: merges the runs from the front, run a (the shorter) copied out.
    fn merge_low(
        &mut self,
        base_a: usize,
        mut length_a: usize,
        base_b: usize,
        mut length_b: usize,
        cmp: &mut impl FnMut(&T, &T) -> f64,
    ) {
        self.temp.clear();
        self.temp.extend_from_slice(&self.work[base_a..base_a + length_a]);
        let (mut dest, mut cursor_temp, mut cursor_b) = (base_a, 0, base_b);
        self.work[dest] = self.work[cursor_b].clone();
        dest += 1;
        cursor_b += 1;

        enum End {
            Succeed,
            CopyB,
        }
        let end = 'merge: {
            length_b -= 1;
            if length_b == 0 {
                break 'merge End::Succeed;
            }
            if length_a == 1 {
                break 'merge End::CopyB;
            }
            let mut min_gallop = self.min_gallop;
            loop {
                let (mut wins_a, mut wins_b) = (0, 0);
                // One at a time, until one run seems to win consistently.
                loop {
                    if cmp(&self.work[cursor_b], &self.temp[cursor_temp]) < 0.0 {
                        self.work[dest] = self.work[cursor_b].clone();
                        dest += 1;
                        cursor_b += 1;
                        wins_b += 1;
                        length_b -= 1;
                        wins_a = 0;
                        if length_b == 0 {
                            break 'merge End::Succeed;
                        }
                        if wins_b >= min_gallop {
                            break;
                        }
                    } else {
                        self.work[dest] = self.temp[cursor_temp].clone();
                        dest += 1;
                        cursor_temp += 1;
                        wins_a += 1;
                        length_a -= 1;
                        wins_b = 0;
                        if length_a == 1 {
                            break 'merge End::CopyB;
                        }
                        if wins_a >= min_gallop {
                            break;
                        }
                    }
                }
                // Galloping, while it pays.
                min_gallop += 1;
                let mut first = true;
                while wins_a >= MIN_GALLOP || wins_b >= MIN_GALLOP || first {
                    first = false;
                    min_gallop = min_gallop.saturating_sub(1).max(1);
                    self.min_gallop = min_gallop;

                    let key = self.work[cursor_b].clone();
                    wins_a = gallop_right(&self.temp, &key, cursor_temp, length_a, 0, cmp);
                    if wins_a > 0 {
                        self.work[dest..dest + wins_a].clone_from_slice(&self.temp[cursor_temp..cursor_temp + wins_a]);
                        dest += wins_a;
                        cursor_temp += wins_a;
                        length_a -= wins_a;
                        if length_a == 1 {
                            break 'merge End::CopyB;
                        }
                        // Impossible with a consistent comparator; possible here.
                        if length_a == 0 {
                            break 'merge End::Succeed;
                        }
                    }
                    self.work[dest] = self.work[cursor_b].clone();
                    dest += 1;
                    cursor_b += 1;
                    length_b -= 1;
                    if length_b == 0 {
                        break 'merge End::Succeed;
                    }

                    let key = self.temp[cursor_temp].clone();
                    wins_b = gallop_left(self.work, &key, cursor_b, length_b, 0, cmp);
                    if wins_b > 0 {
                        self.work.copy_within_clone(cursor_b, dest, wins_b);
                        dest += wins_b;
                        cursor_b += wins_b;
                        length_b -= wins_b;
                        if length_b == 0 {
                            break 'merge End::Succeed;
                        }
                    }
                    self.work[dest] = self.temp[cursor_temp].clone();
                    dest += 1;
                    cursor_temp += 1;
                    length_a -= 1;
                    if length_a == 1 {
                        break 'merge End::CopyB;
                    }
                }
                // Leaving gallop mode costs.
                min_gallop += 1;
                self.min_gallop = min_gallop;
            }
        };
        match end {
            End::Succeed => {
                if length_a > 0 {
                    self.work[dest..dest + length_a].clone_from_slice(&self.temp[cursor_temp..cursor_temp + length_a]);
                }
            }
            End::CopyB => {
                // The last of run a belongs at the end of the merge.
                self.work.copy_within_clone(cursor_b, dest, length_b);
                self.work[dest + length_b] = self.temp[cursor_temp].clone();
            }
        }
    }

    /// `MergeHigh`: merges the runs from the back, run b (the shorter) copied out.
    fn merge_high(
        &mut self,
        base_a: usize,
        mut length_a: usize,
        base_b: usize,
        mut length_b: usize,
        cmp: &mut impl FnMut(&T, &T) -> f64,
    ) {
        self.temp.clear();
        self.temp.extend_from_slice(&self.work[base_b..base_b + length_b]);
        // Cursors count from one past, so "one before the start" needs no negative index.
        let mut dest = base_b + length_b; // one past the next place written
        let mut cursor_temp = length_b; // one past the next element of b
        let mut cursor_a = base_a + length_a; // one past the next element of a
        self.work[dest - 1] = self.work[cursor_a - 1].clone();
        dest -= 1;
        cursor_a -= 1;

        enum End {
            Succeed,
            CopyA,
        }
        let end = 'merge: {
            length_a -= 1;
            if length_a == 0 {
                break 'merge End::Succeed;
            }
            if length_b == 1 {
                break 'merge End::CopyA;
            }
            let mut min_gallop = self.min_gallop;
            loop {
                let (mut wins_a, mut wins_b) = (0, 0);
                loop {
                    if cmp(&self.temp[cursor_temp - 1], &self.work[cursor_a - 1]) < 0.0 {
                        self.work[dest - 1] = self.work[cursor_a - 1].clone();
                        dest -= 1;
                        cursor_a -= 1;
                        wins_a += 1;
                        length_a -= 1;
                        wins_b = 0;
                        if length_a == 0 {
                            break 'merge End::Succeed;
                        }
                        if wins_a >= min_gallop {
                            break;
                        }
                    } else {
                        self.work[dest - 1] = self.temp[cursor_temp - 1].clone();
                        dest -= 1;
                        cursor_temp -= 1;
                        wins_b += 1;
                        length_b -= 1;
                        wins_a = 0;
                        if length_b == 1 {
                            break 'merge End::CopyA;
                        }
                        if wins_b >= min_gallop {
                            break;
                        }
                    }
                }
                min_gallop += 1;
                let mut first = true;
                while wins_a >= MIN_GALLOP || wins_b >= MIN_GALLOP || first {
                    first = false;
                    min_gallop = min_gallop.saturating_sub(1).max(1);
                    self.min_gallop = min_gallop;

                    let key = self.temp[cursor_temp - 1].clone();
                    let k = gallop_right(self.work, &key, base_a, length_a, length_a - 1, cmp);
                    wins_a = length_a - k;
                    if wins_a > 0 {
                        dest -= wins_a;
                        cursor_a -= wins_a;
                        self.work.copy_within_clone(cursor_a, dest, wins_a);
                        length_a -= wins_a;
                        if length_a == 0 {
                            break 'merge End::Succeed;
                        }
                    }
                    self.work[dest - 1] = self.temp[cursor_temp - 1].clone();
                    dest -= 1;
                    cursor_temp -= 1;
                    length_b -= 1;
                    if length_b == 1 {
                        break 'merge End::CopyA;
                    }

                    let key = self.work[cursor_a - 1].clone();
                    let k = gallop_left(&self.temp, &key, 0, length_b, length_b - 1, cmp);
                    wins_b = length_b - k;
                    if wins_b > 0 {
                        dest -= wins_b;
                        cursor_temp -= wins_b;
                        self.work[dest..dest + wins_b].clone_from_slice(&self.temp[cursor_temp..cursor_temp + wins_b]);
                        length_b -= wins_b;
                        if length_b == 1 {
                            break 'merge End::CopyA;
                        }
                        // Impossible with a consistent comparator; possible here.
                        if length_b == 0 {
                            break 'merge End::Succeed;
                        }
                    }
                    self.work[dest - 1] = self.work[cursor_a - 1].clone();
                    dest -= 1;
                    cursor_a -= 1;
                    length_a -= 1;
                    if length_a == 0 {
                        break 'merge End::Succeed;
                    }
                }
                min_gallop += 1;
                self.min_gallop = min_gallop;
            }
        };
        match end {
            End::Succeed => {
                if length_b > 0 {
                    self.work[dest - length_b..dest].clone_from_slice(&self.temp[..length_b]);
                }
            }
            End::CopyA => {
                // The first of run b belongs at the front of the merge.
                dest -= length_a;
                cursor_a -= length_a;
                self.work.copy_within_clone(cursor_a, dest, length_a);
                self.work[dest - 1] = self.temp[cursor_temp - 1].clone();
            }
        }
    }
}

/// `GallopLeft(key, base, length, hint)`: where `key` goes in the sorted `a[base..base +
/// length]`, before any it compares equal to; the search starts at `hint`.
fn gallop_left<T>(
    a: &[T],
    key: &T,
    base: usize,
    length: usize,
    hint: usize,
    cmp: &mut impl FnMut(&T, &T) -> f64,
) -> usize {
    let (mut last_ofs, mut offset) = (0usize, 1usize);
    // V8 works in signed integers: `last_ofs` can reach -1 here, so it's held one up.
    let (lo, hi);
    if cmp(&a[base + hint], key) < 0.0 {
        // a[hint] < key: gallop right, until a[hint + last_ofs] < key <= a[hint + offset].
        let max_ofs = length - hint;
        while offset < max_ofs {
            if cmp(&a[base + hint + offset], key) >= 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        offset = offset.min(max_ofs);
        (lo, hi) = (last_ofs + hint + 1, offset + hint);
    } else {
        // key <= a[hint]: gallop left, until a[hint - offset] < key <= a[hint - last_ofs].
        let max_ofs = hint + 1;
        while offset < max_ofs {
            if cmp(&a[base + hint - offset], key) < 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        offset = offset.min(max_ofs);
        // last_ofs = hint - offset (maybe -1), then ++: hint - offset + 1.
        (lo, hi) = (hint + 1 - offset, hint - last_ofs);
    }
    // a[lo - 1] < key <= a[hi]: binary search between.
    let (mut lo, mut hi) = (lo, hi);
    while lo < hi {
        let m = lo + ((hi - lo) >> 1);
        if cmp(&a[base + m], key) < 0.0 {
            lo = m + 1;
        } else {
            hi = m;
        }
    }
    hi
}

/// `GallopRight(key, base, length, hint)`: where `key` goes in the sorted `a[base..base +
/// length]`, after any it compares equal to; the search starts at `hint`.
fn gallop_right<T>(
    a: &[T],
    key: &T,
    base: usize,
    length: usize,
    hint: usize,
    cmp: &mut impl FnMut(&T, &T) -> f64,
) -> usize {
    let (mut last_ofs, mut offset) = (0usize, 1usize);
    let (lo, hi);
    if cmp(key, &a[base + hint]) < 0.0 {
        // key < a[hint]: gallop left, until a[hint - offset] <= key < a[hint - last_ofs].
        let max_ofs = hint + 1;
        while offset < max_ofs {
            if cmp(key, &a[base + hint - offset]) >= 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        offset = offset.min(max_ofs);
        (lo, hi) = (hint + 1 - offset, hint - last_ofs);
    } else {
        // a[hint] <= key: gallop right, until a[hint + last_ofs] <= key < a[hint + offset].
        let max_ofs = length - hint;
        while offset < max_ofs {
            if cmp(key, &a[base + hint + offset]) < 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        offset = offset.min(max_ofs);
        (lo, hi) = (last_ofs + hint + 1, offset + hint);
    }
    let (mut lo, mut hi) = (lo, hi);
    while lo < hi {
        let m = lo + ((hi - lo) >> 1);
        if cmp(key, &a[base + m]) < 0.0 {
            hi = m;
        } else {
            lo = m + 1;
        }
    }
    hi
}

/// `copy_within` for elements that are only `Clone`, overlapping ranges included, as V8's `Copy`
/// moves them (front to back when the destination is lower, else back to front).
trait CopyWithinClone {
    fn copy_within_clone(&mut self, src: usize, dest: usize, count: usize);
}

impl<T: Clone> CopyWithinClone for [T] {
    fn copy_within_clone(&mut self, src: usize, dest: usize, count: usize) {
        if dest < src {
            for i in 0..count {
                self[dest + i] = self[src + i].clone();
            }
        } else {
            for i in (0..count).rev() {
                self[dest + i] = self[src + i].clone();
            }
        }
    }
}
