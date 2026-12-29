//! The microphones a live host's nodes open (`audio`): what `navigator.mediaDevices.getUserMedia({
//! audio })` gives an Audio Input, natively. A Mac can take a minute to answer while it asks the
//! person, so each opens on a thread of its own while the flow goes on, as the page goes on.

use crate::live_devices::Missing;
use crate::throws::caught;
use latch_core::net::{Ticket, pick_device};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, TryRecvError, channel};
use web_audio_api::media_devices::{
    MediaDeviceInfoKind, MediaStreamConstraints, MediaTrackConstraints, enumerate_devices_sync, get_user_media_sync,
};
use web_audio_api::media_streams::MediaStream;

/// A microphone that's being opened: the device it was asked for as, and where its stream comes, or
/// the error's name.
struct Opening {
    device: String,
    answer: Receiver<Result<MediaStream, String>>,
}

#[derive(Default)]
pub(crate) struct Microphones {
    /// The open ones' nodes in the graph, by the device each was asked for as.
    nodes: HashMap<String, String>,
    opening: HashMap<Ticket, Opening>,
    asked: Ticket,
    missing: Arc<Missing>,
}

impl Microphones {
    /// Starts opening the one on `device`. [`Microphones::opened`] says how it went.
    pub fn open(&mut self, device: &str) -> Ticket {
        let (say, answer) = channel();
        let (asked, missing) = (device.to_owned(), Arc::clone(&self.missing));
        // A stream nobody waits for any more is let go of here, which closes it. A thread that
        // can't start hangs up, which reads as a refusal.
        let _ = std::thread::Builder::new()
            .name("latch-microphone".into())
            .spawn(move || say.send(listen(&asked, &missing)).ok());
        self.asked += 1;
        self.opening.insert(self.asked, Opening { device: device.to_owned(), answer });
        self.asked
    }

    /// The device and stream `ticket` opened, or the error's name, once: None while it's opening.
    pub fn opened(&mut self, ticket: Ticket) -> Option<Result<(String, MediaStream), String>> {
        let Some(opening) = self.opening.get(&ticket) else { return Some(Err("AbortError".into())) };
        let answer = match opening.answer.try_recv() {
            Err(TryRecvError::Empty) => return None,
            Err(TryRecvError::Disconnected) => Err("NotReadableError".into()),
            Ok(answer) => answer,
        };
        let device = self.opening.remove(&ticket)?.device;
        Some(answer.map(|stream| (device, stream)))
    }

    /// The stream `device` opened is in the graph, as `node`.
    pub fn joined(&mut self, device: String, node: String) {
        self.nodes.insert(device, node);
    }

    /// Lets go of the one on `device`, open or being opened: its node, for the graph to do away with.
    pub fn close(&mut self, device: &str) -> Option<String> {
        self.opening.retain(|_, o| o.device != device);
        self.nodes.remove(device)
    }
}

/// Opens `device`; one that isn't here is the system's own choice, as in the app.
fn listen(device: &str, missing: &Missing) -> Result<MediaStream, String> {
    let mut there = caught(enumerate_devices_sync).unwrap_or_default();
    there.retain(|d| d.kind() == MediaDeviceInfoKind::AudioInput);
    if there.is_empty() {
        return Err("NotFoundError".into());
    }
    let mut constraints = MediaStreamConstraints::Audio;
    if device != "default" {
        if let Some(at) = pick_device(device, there.iter().map(|d| (d.device_id(), d.label()))) {
            let mut track = MediaTrackConstraints::default();
            track.device_id = Some(there[at].device_id().to_owned());
            constraints = MediaStreamConstraints::AudioWithConstraints(track);
        } else {
            let here: Vec<&str> = there.iter().map(|d| d.label()).collect();
            missing.say("microphone", device, &here, Some("the system's own choice"));
        }
    }
    caught(|| get_user_media_sync(constraints)).ok_or_else(|| "NotAllowedError".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An ask whose answer the test gives.
    fn asked(
        mics: &mut Microphones,
        ticket: Ticket,
        device: &str,
    ) -> std::sync::mpsc::Sender<Result<MediaStream, String>> {
        let (say, answer) = channel();
        mics.opening.insert(ticket, Opening { device: device.into(), answer });
        say
    }

    #[test]
    fn a_microphone_opens_once_and_is_let_go_of_while_it_does() {
        let mut mics = Microphones::default();
        let (usb, desk) = (asked(&mut mics, 1, "usb"), asked(&mut mics, 2, "desk"));
        assert!(mics.opened(1).is_none(), "still opening");
        usb.send(Ok(MediaStream::from_tracks(Vec::new()))).unwrap();
        let (device, _) = mics.opened(1).unwrap().unwrap();
        mics.joined(device, "a1".into());

        // Closed while the person is asked: nobody takes what comes.
        assert_eq!(mics.close("desk"), None);
        assert!(desk.send(Ok(MediaStream::from_tracks(Vec::new()))).is_err());
        assert_eq!(mics.opened(2).unwrap().err().as_deref(), Some("AbortError"));

        assert_eq!(mics.close("usb").as_deref(), Some("a1"));
        assert_eq!(mics.close("usb"), None);

        drop(asked(&mut mics, 3, "usb"));
        assert_eq!(mics.opened(3).unwrap().err().as_deref(), Some("NotReadableError"));
    }
}
