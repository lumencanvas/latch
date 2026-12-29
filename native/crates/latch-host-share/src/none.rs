//! A system with neither Syphon nor Spout.

use crate::{Picture, Source};

pub const NAME: &str = "";
const WHY: &str = "Sharing pictures with other programs needs a Mac (Syphon) or Windows (Spout)";

pub struct Sender;
impl Sender {
    pub fn new(_name: &str) -> Result<Sender, String> {
        Err(WHY.into())
    }
    pub fn watched(&self) -> bool {
        false
    }
    pub fn send(&mut self, _width: u32, _height: u32, _rgba: &[u8], _flip: bool) -> Result<(), String> {
        Err(WHY.into())
    }
}

pub struct Receiver;
impl Receiver {
    pub fn open(_source: &Source) -> Result<Receiver, String> {
        Err(WHY.into())
    }
    pub fn alive(&self) -> bool {
        false
    }
    pub fn take(&mut self, _flip: bool) -> Option<Picture> {
        None
    }
}

pub fn sources() -> Vec<Source> {
    Vec::new()
}

pub fn pump() {}
