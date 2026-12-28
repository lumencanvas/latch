//! A store filled beside the frame, moved into the flow's: a model's file makes thousands of items,
//! which a worker makes in a store of its own.

use super::animation::clip_id;
use super::{Three, handle, id_of};
use latch_value::Value;
use std::collections::HashMap;
use std::sync::Arc;

/// Handles of one store as they are in another.
struct Renumber {
    items: u32,
    clips: u64,
    /// The arrays and objects with handles in them met so far, as they were and as they are now: what two
    /// items share (a skin's skeleton), they share still. (Those held here keep their addresses.)
    shared: HashMap<usize, (Value, Value)>,
}

impl Renumber {
    /// `v` in the new store, or `None` where it's the same there.
    fn value(&mut self, v: &Value) -> Option<Value> {
        let at = match v {
            Value::Opaque(_) => {
                let item = id_of(v).map(|id| handle(id + self.items));
                return item.or_else(|| clip_id(v).map(|n| Value::Opaque(format!("clip#{}", n + self.clips))));
            }
            Value::Array(xs) => Arc::as_ptr(xs) as usize,
            Value::Object(m) => Arc::as_ptr(m) as usize,
            _ => return None,
        };
        if let Some((_, now)) = self.shared.get(&at) {
            return Some(now.clone());
        }
        let now = match v {
            Value::Array(xs) => {
                let changed: Vec<_> = xs.iter().enumerate().filter_map(|(i, x)| Some((i, self.value(x)?))).collect();
                if changed.is_empty() {
                    return None;
                }
                let mut xs = xs.to_vec();
                for (i, x) in changed {
                    xs[i] = x;
                }
                Value::array(xs)
            }
            Value::Object(m) => {
                let changed: Vec<_> = m.iter().filter_map(|(k, x)| Some((k.clone(), self.value(x)?))).collect();
                if changed.is_empty() {
                    return None;
                }
                let mut m = (**m).clone();
                m.extend(changed);
                Value::object(m)
            }
            _ => return None,
        };
        self.shared.insert(at, (v.clone(), now.clone()));
        Some(now)
    }
}

impl Three {
    /// The items and clips of `other` (what nodes keep of a store isn't looked at), numbered on from this
    /// one's as if they had been made here. What to add to an id `other` gave.
    pub fn adopt(&mut self, other: Three) -> u32 {
        let by = self.next;
        let mut handles = Renumber { items: by, clips: self.next_clip, shared: HashMap::new() };
        let mut items: Vec<_> = other.items.map.into_iter().map(|(id, (item, _))| (id, item)).collect();
        items.sort_unstable_by_key(|(id, _)| *id);
        for (id, mut item) in items {
            for v in item.props.values_mut() {
                if let Some(now) = handles.value(v) {
                    *v = now;
                }
            }
            item.parent = item.parent.map(|p| p + by);
            item.children.iter_mut().for_each(|c| *c += by);
            self.items.insert(id + by, item);
        }
        self.clips.extend(other.clips.into_iter().map(|(n, clip)| (n + handles.clips, clip)));
        self.next += other.next;
        self.next_clip += other.next_clip;
        by
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::three::animation::Clip;
    use latch_value::Map;

    /// A skinned mesh of two parts that share a skeleton, its bone and its clip.
    fn filled() -> (Three, u32) {
        let mut three = Three::default();
        let gone = three.make("Mesh");
        let (root, bone) = (three.make("Group"), three.make("Bone"));
        three.add(root, bone);
        let bones = Value::array(vec![Value::Null, handle(bone)]);
        let skeleton = Value::object(Map::from_iter([("bones".to_owned(), bones)]));
        for _ in 0..2 {
            let mesh = three.make("Mesh");
            three.get_mut(mesh).unwrap().set("skeleton", skeleton.clone());
            three.add(root, mesh);
        }
        let clip = three.add_clip(Clip::new("walk".into(), Vec::new()));
        three.get_mut(root).unwrap().set("animations", Value::array(vec![clip]));
        three.free(gone);
        (three, root)
    }

    #[test]
    fn a_store_is_taken_in_as_if_it_had_been_filled_here() {
        let mut three = Three::default();
        three.make("Mesh");
        three.add_clip(Clip::new("own".into(), Vec::new()));
        for _ in 0..2 {
            let (other, root) = filled();
            let (last, items) = (three.last_id(), three.item_ids().len());
            let root = root + three.adopt(other);
            assert_eq!(three.item_ids().len(), items + 4);
            let children = three.get(root).unwrap().children.clone();
            assert!(root > last && children.iter().all(|c| *c > last && three.parent(*c) == Some(root)));

            let skeleton = |of: u32| three.get(of).unwrap().get("skeleton").clone();
            let Value::Object(parts) = skeleton(children[1]) else { panic!("no skeleton") };
            assert_eq!(parts.get("bones"), Some(&Value::array(vec![Value::Null, handle(children[0])])));
            assert!(skeleton(children[1]).same_ref(&skeleton(children[2])));
            assert_eq!(three.clips_of(root).len(), 1);
            let clip = three.clips_of(root)[0];
            assert_eq!(three.clips[&clip].name, "walk");
        }
        // What's made next is numbered past all of it.
        let last = *three.item_ids().last().unwrap();
        assert!(three.make("Mesh") > last);
        assert_eq!(three.clips.len(), 3);
    }

    #[test]
    fn what_has_no_handles_stays_the_very_same() {
        let mut other = Three::default();
        let mesh = other.make("Mesh");
        let numbers = Value::array(vec![Value::Num(1.0), Value::Num(2.0)]);
        other.get_mut(mesh).unwrap().set("userData", numbers.clone());
        let mut three = Three::default();
        three.make("Mesh");
        let mesh = mesh + three.adopt(other);
        assert!(three.get(mesh).unwrap().get("userData").same_ref(&numbers));
    }
}
