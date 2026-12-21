//! Pose's People output (registry/ai/mediapipe-pose/people.ts): which detected body is which
//! person. MediaPipe lists bodies in no steady order, so each one is matched to the nearest body of
//! the frame before and keeps its id (0, 1, 2…) while in view. Someone lost for a moment (turned
//! away, passed behind) gets the same id back.

use latch_core::net::MpLandmark;
use latch_value::number::{js_hypot, js_max, js_min};
use std::collections::{HashMap, HashSet};

/// How long an id waits for its person to come back, in seconds.
pub const HOLD_SECONDS: f64 = 1.0;

/// The shoulders and hips.
const TORSO: [usize; 4] = [11, 12, 23, 24];

/// One person: their id and body, and the middle of their torso and its length (0–1 of the image).
#[derive(Clone, Debug, PartialEq)]
pub struct Person {
    pub id: usize,
    pub landmarks: Vec<MpLandmark>,
    pub world_landmarks: Vec<MpLandmark>,
    pub x: f64,
    pub y: f64,
    pub size: f64,
}

struct Track {
    id: usize,
    x: f64,
    y: f64,
    size: f64,
    seen_at: f64,
}

/// `torso(lms)`: the middle of the shoulders and hips, and shoulders to hips.
fn torso(lms: &[MpLandmark]) -> Option<(f64, f64, f64)> {
    if lms.len() < 33 {
        return None;
    }
    let (mut x, mut y) = (0.0, 0.0);
    for i in TORSO {
        x += lms[i].x / 4.0;
        y += lms[i].y / 4.0;
    }
    let size = js_hypot(&[
        (lms[11].x + lms[12].x - lms[23].x - lms[24].x) / 2.0,
        (lms[11].y + lms[12].y - lms[23].y - lms[24].y) / 2.0,
    ]);
    (x + y + size).is_finite().then_some((x, y, size))
}

#[derive(Default)]
pub struct PeopleTracker {
    tracks: Vec<Track>,
}

impl PeopleTracker {
    /// `update(landmarks, worldLandmarks, max, now)`: this frame's people, by id.
    pub fn update(
        &mut self,
        landmarks: &[Vec<MpLandmark>],
        world: &[Vec<MpLandmark>],
        max: usize,
        now: f64,
    ) -> Vec<Person> {
        self.tracks.retain(|t| t.id < max && now >= t.seen_at && now - t.seen_at <= HOLD_SECONDS);

        let mut bodies: Vec<Person> = Vec::new();
        for (i, lms) in landmarks.iter().enumerate() {
            let Some((x, y, size)) = torso(lms) else { continue };
            // MediaPipe can report one person twice: a body on top of one already listed is the same one.
            if bodies.iter().any(|b| js_hypot(&[b.x - x, b.y - y]) < 0.35 * js_min(b.size, size)) {
                continue;
            }
            let world = world.get(i).cloned().unwrap_or_default();
            bodies.push(Person { id: 0, landmarks: lms.clone(), world_landmarks: world, x, y, size });
        }

        // Nearest pairs first, so two people side by side don't trade ids.
        let mut pairs: Vec<(usize, usize, f64)> = Vec::new();
        for (i, b) in bodies.iter().enumerate() {
            for t in &self.tracks {
                let d = js_hypot(&[b.x - t.x, b.y - t.y]);
                if d <= js_max(0.12, 1.2 * js_max(b.size, t.size)) {
                    pairs.push((i, t.id, d));
                }
            }
        }
        pairs.sort_by(|p, q| p.2.total_cmp(&q.2));
        let mut id_of: HashMap<usize, usize> = HashMap::new();
        let mut taken: HashSet<usize> = HashSet::new();
        for (i, id, _) in pairs {
            if id_of.contains_key(&i) || taken.contains(&id) {
                continue;
            }
            id_of.insert(i, id);
            taken.insert(id);
        }

        let mut people = Vec::new();
        for (i, mut body) in bodies.into_iter().enumerate() {
            let id = match id_of.get(&i) {
                Some(&id) => id,
                None => {
                    // Ids still held for someone just lost go last.
                    let held: HashSet<usize> = self.tracks.iter().map(|t| t.id).collect();
                    let ids: Vec<usize> = (0..max).filter(|n| !taken.contains(n)).collect();
                    let Some(&id) = ids.iter().find(|n| !held.contains(n)).or(ids.first()) else { continue };
                    taken.insert(id);
                    id
                }
            };
            body.id = id;
            people.push(body);
        }

        let seen: HashSet<usize> = people.iter().map(|p| p.id).collect();
        self.tracks.retain(|t| !seen.contains(&t.id));
        self.tracks.extend(people.iter().map(|p| Track { id: p.id, x: p.x, y: p.y, size: p.size, seen_at: now }));
        people.sort_by_key(|p| p.id);
        people
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A body whose torso is at (x, y), `size` long.
    fn body(x: f64, y: f64, size: f64) -> Vec<MpLandmark> {
        let mut lms = vec![MpLandmark { x, y, z: 0.0, visibility: 1.0, presence: None }; 33];
        for (i, dx, dy) in [(11, 0.3, -0.5), (12, -0.3, -0.5), (23, 0.2, 0.5), (24, -0.2, 0.5)] {
            lms[i].x = x + dx * size;
            lms[i].y = y + dy * size;
        }
        lms
    }

    #[test]
    fn ids_follow_people_not_the_order_they_are_listed() {
        let mut t = PeopleTracker::default();
        let (a, b) = (body(0.3, 0.5, 0.2), body(0.7, 0.5, 0.2));
        let ids = |p: &[Person]| p.iter().map(|p| (p.id, (p.x * 10.0).round())).collect::<Vec<_>>();
        assert_eq!(ids(&t.update(&[a.clone(), b.clone()], &[], 2, 0.0)), [(0, 3.0), (1, 7.0)]);
        assert_eq!(ids(&t.update(&[b.clone(), a.clone()], &[], 2, 0.1)), [(0, 3.0), (1, 7.0)]);
        // gone a moment: kept; a newcomer takes a free id, not the held one
        assert_eq!(ids(&t.update(std::slice::from_ref(&b), &[], 3, 0.2)), [(1, 7.0)]);
        assert_eq!(ids(&t.update(&[b.clone(), body(0.5, 0.2, 0.1)], &[], 3, 0.3)), [(1, 7.0), (2, 5.0)]);
        // a body found twice counts once
        assert_eq!(t.update(&[a.clone(), body(0.31, 0.5, 0.2)], &[], 3, 0.4).len(), 1);
        // too few landmarks: no torso
        assert!(t.update(&[a[..20].to_vec()], &[], 3, 0.5).is_empty());
    }
}
