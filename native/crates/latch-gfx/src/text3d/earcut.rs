//! three's `earcut` (src/extras/lib/earcut.js, earcut 3.0), step for step: a polygon with holes
//! cut into triangles, z-order hashed past 80 points. Nodes live in an arena; `null` is `None`.

use latch_value::number::to_int32;

#[derive(Clone, Debug)]
struct Node {
    /// The vertex's index in the coordinates (`data[i * dim]`).
    i: usize,
    x: f64,
    y: f64,
    prev: usize,
    next: usize,
    z: i32,
    prev_z: Option<usize>,
    next_z: Option<usize>,
    steiner: bool,
}

struct Earcut {
    nodes: Vec<Node>,
    triangles: Vec<usize>,
}

/// `earcut(data, holeIndices, dim)`: the triangles' vertex indices, three to a triangle.
pub fn earcut(data: &[f64], hole_indices: &[usize], dim: usize) -> Vec<usize> {
    let has_holes = !hole_indices.is_empty();
    let outer_len = if has_holes { hole_indices[0] * dim } else { data.len() };
    let mut e = Earcut { nodes: Vec::new(), triangles: Vec::new() };
    let Some(mut outer) = e.linked_list(data, 0, outer_len, dim, true) else { return e.triangles };
    if e.nodes[outer].next == e.nodes[outer].prev {
        return e.triangles;
    }
    let (mut min_x, mut min_y, mut inv_size) = (0.0, 0.0, 0.0);
    if has_holes {
        outer = e.eliminate_holes(data, hole_indices, outer, dim);
    }
    // A simple hash of the points, for big inputs.
    if data.len() > 80 * dim {
        min_x = data[0];
        min_y = data[1];
        let (mut max_x, mut max_y) = (min_x, min_y);
        let mut i = dim;
        while i < outer_len {
            let (x, y) = (data[i], data[i + 1]);
            if x < min_x {
                min_x = x;
            }
            if y < min_y {
                min_y = y;
            }
            if x > max_x {
                max_x = x;
            }
            if y > max_y {
                max_y = y;
            }
            i += dim;
        }
        // `Math.max(maxX - minX, maxY - minY)`, then 32767 over it (0 for none).
        let size = latch_value::number::js_max(max_x - min_x, max_y - min_y);
        inv_size = if size != 0.0 { 32767.0 / size } else { 0.0 };
    }
    e.earcut_linked(Some(outer), dim, min_x, min_y, inv_size, 0);
    e.triangles
}

/// A number's truthiness (`x ? … : …`).
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

impl Earcut {
    fn n(&self, p: usize) -> &Node {
        &self.nodes[p]
    }

    /// `linkedList`: a ring of the points from `start` to `end`, wound as asked.
    fn linked_list(&mut self, data: &[f64], start: usize, end: usize, dim: usize, clockwise: bool) -> Option<usize> {
        let mut last = None;
        if clockwise == (signed_area(data, start, end, dim) > 0.0) {
            let mut i = start;
            while i < end {
                last = Some(self.insert_node(i / dim, data[i], data[i + 1], last));
                i += dim;
            }
        } else if end >= dim {
            let mut i = end - dim;
            loop {
                if i < start {
                    break;
                }
                last = Some(self.insert_node(i / dim, data[i], data[i + 1], last));
                if i < dim {
                    break;
                }
                i -= dim;
            }
        }
        if let Some(l) = last
            && self.equals(l, self.n(l).next)
        {
            self.remove_node(l);
            last = Some(self.n(l).next);
        }
        last
    }

    /// `filterPoints`: drop duplicate and collinear points.
    fn filter_points(&mut self, start: Option<usize>, end: Option<usize>) -> Option<usize> {
        let start = start?;
        let mut end = end.unwrap_or(start);
        let mut p = start;
        loop {
            let mut again = false;
            let pn = self.n(p).next;
            if !self.n(p).steiner && (self.equals(p, pn) || area(self.n(self.n(p).prev), self.n(p), self.n(pn)) == 0.0)
            {
                self.remove_node(p);
                p = self.n(p).prev;
                end = p;
                if p == self.n(p).next {
                    break;
                }
                again = true;
            } else {
                p = self.n(p).next;
            }
            if !(again || p != end) {
                break;
            }
        }
        Some(end)
    }

    /// `earcutLinked`: the main ear-slicing loop, then its fallbacks.
    fn earcut_linked(&mut self, ear: Option<usize>, dim: usize, min_x: f64, min_y: f64, inv_size: f64, pass: u8) {
        let Some(mut ear) = ear else { return };
        if pass == 0 && truthy(inv_size) {
            self.index_curve(ear, min_x, min_y, inv_size);
        }
        let mut stop = ear;
        while self.n(ear).prev != self.n(ear).next {
            let prev = self.n(ear).prev;
            let next = self.n(ear).next;
            let is_ear =
                if truthy(inv_size) { self.is_ear_hashed(ear, min_x, min_y, inv_size) } else { self.is_ear(ear) };
            if is_ear {
                self.triangles.extend([self.n(prev).i, self.n(ear).i, self.n(next).i]);
                self.remove_node(ear);
                ear = self.n(next).next;
                stop = self.n(next).next;
                continue;
            }
            ear = next;
            if ear == stop {
                match pass {
                    0 => {
                        let f = self.filter_points(Some(ear), None);
                        self.earcut_linked(f, dim, min_x, min_y, inv_size, 1);
                    }
                    1 => {
                        let f = self.filter_points(Some(ear), None);
                        let cured = self.cure_local_intersections(f);
                        self.earcut_linked(cured, dim, min_x, min_y, inv_size, 2);
                    }
                    _ => self.split_earcut(ear, dim, min_x, min_y, inv_size),
                }
                break;
            }
        }
    }

    /// The box test and point-in-triangle of `isEar` for one candidate.
    #[allow(clippy::too_many_arguments)]
    fn blocks(&self, p: usize, a: usize, c: usize, tri: [f64; 6], bbox: [f64; 4], skip_ends: bool) -> bool {
        let n = self.n(p);
        let [ax, ay, bx, by, cx, cy] = tri;
        let [x0, y0, x1, y1] = bbox;
        n.x >= x0
            && n.x <= x1
            && n.y >= y0
            && n.y <= y1
            && (!skip_ends || (p != a && p != c))
            && point_in_triangle_except_first(ax, ay, bx, by, cx, cy, n.x, n.y)
            && area(self.n(n.prev), n, self.n(n.next)) >= 0.0
    }

    fn ear_frame(&self, ear: usize) -> Option<(usize, usize, [f64; 6], [f64; 4])> {
        let (a, b, c) = (self.n(ear).prev, ear, self.n(ear).next);
        if area(self.n(a), self.n(b), self.n(c)) >= 0.0 {
            return None; // reflex, can't be an ear
        }
        let (ax, bx, cx, ay, by, cy) = (self.n(a).x, self.n(b).x, self.n(c).x, self.n(a).y, self.n(b).y, self.n(c).y);
        let min3 = |p: f64, q: f64, r: f64| latch_value::number::js_min(latch_value::number::js_min(p, q), r);
        let max3 = |p: f64, q: f64, r: f64| latch_value::number::js_max(latch_value::number::js_max(p, q), r);
        Some((a, c, [ax, ay, bx, by, cx, cy], [min3(ax, bx, cx), min3(ay, by, cy), max3(ax, bx, cx), max3(ay, by, cy)]))
    }

    /// `isEar`: no other point inside the triangle (prev, ear, next).
    fn is_ear(&self, ear: usize) -> bool {
        let Some((a, c, tri, bbox)) = self.ear_frame(ear) else { return false };
        let mut p = self.n(c).next;
        while p != a {
            if self.blocks(p, a, c, tri, bbox, false) {
                return false;
            }
            p = self.n(p).next;
        }
        true
    }

    /// `isEarHashed`: the same, looking only along the z-order curve within the triangle's box.
    fn is_ear_hashed(&self, ear: usize, min_x: f64, min_y: f64, inv_size: f64) -> bool {
        let Some((a, c, tri, bbox)) = self.ear_frame(ear) else { return false };
        let min_z = z_order(bbox[0], bbox[1], min_x, min_y, inv_size);
        let max_z = z_order(bbox[2], bbox[3], min_x, min_y, inv_size);
        let mut p = self.n(ear).prev_z;
        let mut n = self.n(ear).next_z;
        while let (Some(pp), Some(nn)) = (p, n) {
            if !(self.n(pp).z >= min_z && self.n(nn).z <= max_z) {
                break;
            }
            if self.blocks(pp, a, c, tri, bbox, true) {
                return false;
            }
            p = self.n(pp).prev_z;
            if self.blocks(nn, a, c, tri, bbox, true) {
                return false;
            }
            n = self.n(nn).next_z;
        }
        while let Some(pp) = p {
            if self.n(pp).z < min_z {
                break;
            }
            if self.blocks(pp, a, c, tri, bbox, true) {
                return false;
            }
            p = self.n(pp).prev_z;
        }
        while let Some(nn) = n {
            if self.n(nn).z > max_z {
                break;
            }
            if self.blocks(nn, a, c, tri, bbox, true) {
                return false;
            }
            n = self.n(nn).next_z;
        }
        true
    }

    /// `cureLocalIntersections`: cut off small self-intersections as triangles.
    fn cure_local_intersections(&mut self, start: Option<usize>) -> Option<usize> {
        let mut start = start?;
        let mut p = start;
        loop {
            let a = self.n(p).prev;
            let b = self.n(self.n(p).next).next;
            let pn = self.n(p).next;
            if !self.equals(a, b)
                && self.intersects(a, p, pn, b)
                && self.locally_inside(a, b)
                && self.locally_inside(b, a)
            {
                self.triangles.extend([self.n(a).i, self.n(p).i, self.n(b).i]);
                // remove two nodes involved
                self.remove_node(p);
                let pn = self.n(p).next;
                self.remove_node(pn);
                p = b;
                start = b;
            }
            p = self.n(p).next;
            if p == start {
                break;
            }
        }
        self.filter_points(Some(p), None)
    }

    /// `splitEarcut`: split the polygon along a valid diagonal and cut each half.
    fn split_earcut(&mut self, start: usize, dim: usize, min_x: f64, min_y: f64, inv_size: f64) {
        let mut a = start;
        loop {
            let mut b = self.n(self.n(a).next).next;
            while b != self.n(a).prev {
                if self.n(a).i != self.n(b).i && self.is_valid_diagonal(a, b) {
                    let c = self.split_polygon(a, b);
                    let an = self.n(a).next;
                    let a2 = self.filter_points(Some(a), Some(an));
                    let cn = self.n(c).next;
                    let c2 = self.filter_points(Some(c), Some(cn));
                    self.earcut_linked(a2, dim, min_x, min_y, inv_size, 0);
                    self.earcut_linked(c2, dim, min_x, min_y, inv_size, 0);
                    return;
                }
                b = self.n(b).next;
            }
            a = self.n(a).next;
            if a == start {
                break;
            }
        }
    }

    /// `eliminateHoles`: each hole joined to the outer ring by a bridge, leftmost first.
    fn eliminate_holes(&mut self, data: &[f64], hole_indices: &[usize], mut outer: usize, dim: usize) -> usize {
        let mut queue = Vec::new();
        let len = hole_indices.len();
        for i in 0..len {
            let start = hole_indices[i] * dim;
            let end = if i < len - 1 { hole_indices[i + 1] * dim } else { data.len() };
            let Some(list) = self.linked_list(data, start, end, dim, false) else { continue };
            if list == self.n(list).next {
                self.nodes[list].steiner = true;
            }
            queue.push(self.get_leftmost(list));
        }
        // `queue.sort(compareXYSlope)`, as V8 sorts.
        latch_value::sort::sort_by(&mut queue, |&a, &b| self.compare_xy_slope(a, b));
        for h in queue {
            outer = self.eliminate_hole(h, outer);
        }
        outer
    }

    fn compare_xy_slope(&self, a: usize, b: usize) -> f64 {
        let (na, nb) = (self.n(a), self.n(b));
        let mut result = na.x - nb.x;
        if result == 0.0 {
            result = na.y - nb.y;
            if result == 0.0 {
                let (an, bn) = (self.n(na.next), self.n(nb.next));
                let a_slope = (an.y - na.y) / (an.x - na.x);
                let b_slope = (bn.y - nb.y) / (bn.x - nb.x);
                result = a_slope - b_slope;
            }
        }
        result
    }

    /// `eliminateHole`: find a bridge between the hole and the outer ring and link them.
    fn eliminate_hole(&mut self, hole: usize, outer: usize) -> usize {
        let Some(bridge) = self.find_hole_bridge(hole, outer) else { return outer };
        let bridge_reverse = self.split_polygon(bridge, hole);
        // filter collinear points around the cuts
        let brn = self.n(bridge_reverse).next;
        self.filter_points(Some(bridge_reverse), Some(brn));
        let bn = self.n(bridge).next;
        self.filter_points(Some(bridge), Some(bn)).unwrap_or(bridge)
    }

    /// `findHoleBridge` (David Eberly's algorithm).
    fn find_hole_bridge(&self, hole: usize, outer: usize) -> Option<usize> {
        let mut p = outer;
        let (hx, hy) = (self.n(hole).x, self.n(hole).y);
        let mut qx = f64::NEG_INFINITY;
        let mut m: Option<usize> = None;
        if self.equals(hole, p) {
            return Some(p);
        }
        loop {
            let pn = self.n(p).next;
            let (np, nn) = (self.n(p), self.n(pn));
            if self.equals(hole, pn) {
                return Some(pn);
            } else if hy <= np.y && hy >= nn.y && nn.y != np.y {
                let x = np.x + (hy - np.y) * (nn.x - np.x) / (nn.y - np.y);
                if x <= hx && x > qx {
                    qx = x;
                    m = Some(if np.x < nn.x { p } else { pn });
                    if x == hx {
                        return m; // hole touches outer segment; pick leftmost endpoint
                    }
                }
            }
            p = pn;
            if p == outer {
                break;
            }
        }
        let mut m = m?;
        let stop = m;
        let (mx, my) = (self.n(m).x, self.n(m).y);
        let mut tan_min = f64::INFINITY;
        p = m;
        loop {
            let np = self.n(p);
            if hx >= np.x
                && np.x >= mx
                && hx != np.x
                && point_in_triangle(
                    if hy < my { hx } else { qx },
                    hy,
                    mx,
                    my,
                    if hy < my { qx } else { hx },
                    hy,
                    np.x,
                    np.y,
                )
            {
                let tan = (hy - np.y).abs() / (hx - np.x); // tangential
                let nm = self.n(m);
                if self.locally_inside(p, hole)
                    && (tan < tan_min
                        || (tan == tan_min && (np.x > nm.x || (np.x == nm.x && self.sector_contains_sector(m, p)))))
                {
                    m = p;
                    tan_min = tan;
                }
            }
            p = self.n(p).next;
            if p == stop {
                break;
            }
        }
        Some(m)
    }

    fn sector_contains_sector(&self, m: usize, p: usize) -> bool {
        let (nm, np) = (self.n(m), self.n(p));
        area(self.n(nm.prev), nm, self.n(np.prev)) < 0.0 && area(self.n(np.next), nm, self.n(nm.next)) < 0.0
    }

    /// `indexCurve`: z-order values, and the nodes sorted along the curve.
    fn index_curve(&mut self, start: usize, min_x: f64, min_y: f64, inv_size: f64) {
        let mut p = start;
        loop {
            if self.nodes[p].z == 0 {
                self.nodes[p].z = z_order(self.nodes[p].x, self.nodes[p].y, min_x, min_y, inv_size);
            }
            self.nodes[p].prev_z = Some(self.nodes[p].prev);
            self.nodes[p].next_z = Some(self.nodes[p].next);
            p = self.nodes[p].next;
            if p == start {
                break;
            }
        }
        if let Some(pz) = self.nodes[p].prev_z {
            self.nodes[pz].next_z = None;
        }
        self.nodes[p].prev_z = None;
        self.sort_linked(Some(p));
    }

    /// `sortLinked`: Simon Tatham's linked-list merge sort, on `z`.
    fn sort_linked(&mut self, mut list: Option<usize>) -> Option<usize> {
        let mut in_size = 1;
        loop {
            let mut p = list;
            list = None;
            let mut tail: Option<usize> = None;
            let mut num_merges = 0;
            while let Some(start) = p {
                num_merges += 1;
                let mut q = Some(start);
                let mut p_size = 0;
                for _ in 0..in_size {
                    p_size += 1;
                    q = q.and_then(|qq| self.nodes[qq].next_z);
                    if q.is_none() {
                        break;
                    }
                }
                let mut q_size = in_size;
                while p_size > 0 || (q_size > 0 && q.is_some()) {
                    let take_p = match (p, q) {
                        (Some(pp), Some(qq)) => p_size != 0 && (q_size == 0 || self.nodes[pp].z <= self.nodes[qq].z),
                        (Some(_), None) => p_size != 0,
                        _ => false,
                    };
                    let e = if take_p {
                        let e = p.expect("a run left");
                        p = self.nodes[e].next_z;
                        p_size -= 1;
                        e
                    } else {
                        let e = q.expect("a run left");
                        q = self.nodes[e].next_z;
                        q_size -= 1;
                        e
                    };
                    match tail {
                        Some(t) => self.nodes[t].next_z = Some(e),
                        None => list = Some(e),
                    }
                    self.nodes[e].prev_z = tail;
                    tail = Some(e);
                }
                p = q;
            }
            if let Some(t) = tail {
                self.nodes[t].next_z = None;
            }
            in_size *= 2;
            if num_merges <= 1 {
                break;
            }
        }
        list
    }

    fn is_valid_diagonal(&self, a: usize, b: usize) -> bool {
        let (na, nb) = (self.n(a), self.n(b));
        self.n(na.next).i != nb.i
            && self.n(na.prev).i != nb.i
            && !self.intersects_polygon(a, b)
            && ((self.locally_inside(a, b)
                && self.locally_inside(b, a)
                && self.middle_inside(a, b)
                && (truthy(area(self.n(na.prev), na, self.n(nb.prev))) || truthy(area(na, self.n(nb.prev), nb))))
                || (self.equals(a, b)
                    && area(self.n(na.prev), na, self.n(na.next)) > 0.0
                    && area(self.n(nb.prev), nb, self.n(nb.next)) > 0.0))
    }

    fn equals(&self, p1: usize, p2: usize) -> bool {
        self.n(p1).x == self.n(p2).x && self.n(p1).y == self.n(p2).y
    }

    fn intersects(&self, p1: usize, q1: usize, p2: usize, q2: usize) -> bool {
        let (p1, q1, p2, q2) = (self.n(p1), self.n(q1), self.n(p2), self.n(q2));
        let o1 = sign(area(p1, q1, p2));
        let o2 = sign(area(p1, q1, q2));
        let o3 = sign(area(p2, q2, p1));
        let o4 = sign(area(p2, q2, q1));
        if o1 != o2 && o3 != o4 {
            return true; // general case
        }
        (o1 == 0 && on_segment(p1, p2, q1))
            || (o2 == 0 && on_segment(p1, q2, q1))
            || (o3 == 0 && on_segment(p2, p1, q2))
            || (o4 == 0 && on_segment(p2, q1, q2))
    }

    fn intersects_polygon(&self, a: usize, b: usize) -> bool {
        let (ai, bi) = (self.n(a).i, self.n(b).i);
        let mut p = a;
        loop {
            let pn = self.n(p).next;
            if self.n(p).i != ai
                && self.n(pn).i != ai
                && self.n(p).i != bi
                && self.n(pn).i != bi
                && self.intersects(p, pn, a, b)
            {
                return true;
            }
            p = pn;
            if p == a {
                break;
            }
        }
        false
    }

    fn locally_inside(&self, a: usize, b: usize) -> bool {
        let (na, nb) = (self.n(a), self.n(b));
        let (prev, next) = (self.n(na.prev), self.n(na.next));
        if area(prev, na, next) < 0.0 {
            area(na, nb, next) >= 0.0 && area(na, prev, nb) >= 0.0
        } else {
            area(na, nb, prev) < 0.0 || area(na, next, nb) < 0.0
        }
    }

    fn middle_inside(&self, a: usize, b: usize) -> bool {
        let mut p = a;
        let mut inside = false;
        let px = (self.n(a).x + self.n(b).x) / 2.0;
        let py = (self.n(a).y + self.n(b).y) / 2.0;
        loop {
            let (np, nn) = (self.n(p), self.n(self.n(p).next));
            if ((np.y > py) != (nn.y > py)) && nn.y != np.y && (px < (nn.x - np.x) * (py - np.y) / (nn.y - np.y) + np.x)
            {
                inside = !inside;
            }
            p = np.next;
            if p == a {
                break;
            }
        }
        inside
    }

    /// `splitPolygon`: link a and b with a bridge; the copies make two rings.
    fn split_polygon(&mut self, a: usize, b: usize) -> usize {
        let a2 = self.create_node(self.n(a).i, self.n(a).x, self.n(a).y);
        let b2 = self.create_node(self.n(b).i, self.n(b).x, self.n(b).y);
        let an = self.n(a).next;
        let bp = self.n(b).prev;
        self.nodes[a].next = b;
        self.nodes[b].prev = a;
        self.nodes[a2].next = an;
        self.nodes[an].prev = a2;
        self.nodes[b2].next = a2;
        self.nodes[a2].prev = b2;
        self.nodes[bp].next = b2;
        self.nodes[b2].prev = bp;
        b2
    }

    fn insert_node(&mut self, i: usize, x: f64, y: f64, last: Option<usize>) -> usize {
        let p = self.create_node(i, x, y);
        match last {
            None => {
                self.nodes[p].prev = p;
                self.nodes[p].next = p;
            }
            Some(l) => {
                let ln = self.nodes[l].next;
                self.nodes[p].next = ln;
                self.nodes[p].prev = l;
                self.nodes[ln].prev = p;
                self.nodes[l].next = p;
            }
        }
        p
    }

    fn remove_node(&mut self, p: usize) {
        let (prev, next, pz, nz) = (self.nodes[p].prev, self.nodes[p].next, self.nodes[p].prev_z, self.nodes[p].next_z);
        self.nodes[next].prev = prev;
        self.nodes[prev].next = next;
        if let Some(pz) = pz {
            self.nodes[pz].next_z = nz;
        }
        if let Some(nz) = nz {
            self.nodes[nz].prev_z = pz;
        }
    }

    fn create_node(&mut self, i: usize, x: f64, y: f64) -> usize {
        self.nodes.push(Node { i, x, y, prev: 0, next: 0, z: 0, prev_z: None, next_z: None, steiner: false });
        self.nodes.len() - 1
    }

    fn get_leftmost(&self, start: usize) -> usize {
        let mut p = start;
        let mut leftmost = start;
        loop {
            let (np, nl) = (self.n(p), self.n(leftmost));
            if np.x < nl.x || (np.x == nl.x && np.y < nl.y) {
                leftmost = p;
            }
            p = np.next;
            if p == start {
                break;
            }
        }
        leftmost
    }
}

/// `zOrder`: a point's place on the z-order curve, from its coordinates scaled to 0..32767.
fn z_order(x: f64, y: f64, min_x: f64, min_y: f64, inv_size: f64) -> i32 {
    let mut x = to_int32((x - min_x) * inv_size);
    let mut y = to_int32((y - min_y) * inv_size);
    x = (x | (x << 8)) & 0x00FF_00FF;
    x = (x | (x << 4)) & 0x0F0F_0F0F;
    x = (x | (x << 2)) & 0x3333_3333;
    x = (x | (x << 1)) & 0x5555_5555;
    y = (y | (y << 8)) & 0x00FF_00FF;
    y = (y | (y << 4)) & 0x0F0F_0F0F;
    y = (y | (y << 2)) & 0x3333_3333;
    y = (y | (y << 1)) & 0x5555_5555;
    x | (y << 1)
}

#[allow(clippy::too_many_arguments)]
fn point_in_triangle(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    (cx - px) * (ay - py) >= (ax - px) * (cy - py)
        && (ax - px) * (by - py) >= (bx - px) * (ay - py)
        && (bx - px) * (cy - py) >= (cx - px) * (by - py)
}

#[allow(clippy::too_many_arguments)]
fn point_in_triangle_except_first(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, px: f64, py: f64) -> bool {
    !(ax == px && ay == py) && point_in_triangle(ax, ay, bx, by, cx, cy, px, py)
}

/// `area(p, q, r)`: twice the signed area of a triangle.
fn area(p: &Node, q: &Node, r: &Node) -> f64 {
    (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y)
}

fn on_segment(p: &Node, q: &Node, r: &Node) -> bool {
    use latch_value::number::{js_max, js_min};
    q.x <= js_max(p.x, r.x) && q.x >= js_min(p.x, r.x) && q.y <= js_max(p.y, r.y) && q.y >= js_min(p.y, r.y)
}

fn sign(num: f64) -> i32 {
    if num > 0.0 {
        1
    } else if num < 0.0 {
        -1
    } else {
        0
    }
}

fn signed_area(data: &[f64], start: usize, end: usize, dim: usize) -> f64 {
    let mut sum = 0.0;
    if end < dim {
        return sum;
    }
    let mut j = end - dim;
    let mut i = start;
    while i < end {
        sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
        j = i;
        i += dim;
    }
    sum
}
