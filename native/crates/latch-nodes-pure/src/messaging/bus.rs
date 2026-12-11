//! `services/messaging/MessageBus.ts`: the last value sent on each channel, and whether it
//! changed this frame. Channels are keyed by the raw `channel` control, as a JavaScript `Map` is
//! (SameValueZero: `5` and `'5'` are two channels). Its listeners have no users, so they aren't
//! here.

use latch_value::{Value, strict_eq};

/// SameValueZero, a `Map`'s key equality: `===`, except that NaN is NaN.
pub fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) if x.is_nan() && y.is_nan() => true,
        _ => strict_eq(a, b),
    }
}

struct Channel {
    key: Value,
    value: Value,
    changed: bool,
}

/// The bus: channels in the order first sent to (`getChannels`).
#[derive(Default)]
pub struct MessageBus {
    channels: Vec<Channel>,
}

impl MessageBus {
    fn find(&self, channel: &Value) -> Option<usize> {
        self.channels.iter().position(|c| same_value_zero(&c.key, channel))
    }

    /// `send`: a value that isn't `===` the channel's last becomes its value and flags a change.
    pub fn send(&mut self, channel: &Value, value: Value) {
        match self.find(channel) {
            Some(i) => {
                let c = &mut self.channels[i];
                if !strict_eq(&c.value, &value) {
                    c.value = value;
                    c.changed = true;
                }
            }
            // A channel never sent to reads undefined, and `send` never sends undefined.
            None => self.channels.push(Channel { key: channel.clone(), value, changed: true }),
        }
    }

    /// `get`: the channel's last value, or undefined.
    pub fn get(&self, channel: &Value) -> Value {
        self.find(channel).map_or(Value::Undefined, |i| self.channels[i].value.clone())
    }

    /// `hasChanged`.
    pub fn has_changed(&self, channel: &Value) -> bool {
        self.find(channel).is_some_and(|i| self.channels[i].changed)
    }

    /// `clearChangeFlag` on every channel (`getChannels().forEach`).
    pub fn clear_change_flags(&mut self) {
        self.channels.iter_mut().for_each(|c| c.changed = false);
    }

    /// `clear`.
    pub fn clear(&mut self) {
        self.channels.clear();
    }
}
