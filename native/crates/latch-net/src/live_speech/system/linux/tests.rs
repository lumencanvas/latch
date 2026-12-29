//! Conversations with a made-up Speech Dispatcher.

use super::*;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// What each connection was told, a line each, in the order they were opened.
type Told = Arc<Mutex<Vec<Vec<String>>>>;

/// A connection to a server that says a text with "long" in it for ever, and any other at once.
fn dispatcher(told: &Told) -> io::Result<Client> {
    let (ours, theirs) = UnixStream::pair()?;
    ours.set_read_timeout(Some(Duration::from_millis(5)))?;
    let n = {
        let mut told = told.lock().unwrap();
        told.push(Vec::new());
        told.len() - 1
    };
    let told = Arc::clone(told);
    std::thread::spawn(move || serve(theirs, &|line| told.lock().unwrap()[n].push(line.to_owned())));
    Client::over(Box::new(ours))
}

fn serve(wire: UnixStream, told: &dyn Fn(&str)) {
    let mut answers = wire.try_clone().unwrap();
    let mut lines = BufReader::new(wire).lines().map_while(Result::ok);
    let (mut message, mut speaking) = (20, false);
    let mut module = String::from("espeak-ng");
    let ended = |message: i32, how: &str| format!("{how}-{message}\r\n{how}-1\r\n{how} END\r\n");
    while let Some(line) = lines.next() {
        told(&line);
        let answer = match line.as_str() {
            "SPEAK" => {
                answers.write_all(b"230 OK RECEIVING DATA\r\n").unwrap();
                let text: Vec<String> = lines.by_ref().take_while(|l| l != ".").collect();
                told(&format!("> {}", text.join("|")));
                message += 1;
                speaking = text.iter().any(|l| l.contains("long"));
                let begun =
                    format!("225-{message}\r\n225 OK MESSAGE QUEUED\r\n701-{message}\r\n701-1\r\n701 BEGIN\r\n");
                if speaking { begun } else { begun + &ended(message, "702") }
            }
            "CANCEL self" if std::mem::take(&mut speaking) => format!("210 OK CANCELED\r\n{}", ended(message, "703")),
            "LIST OUTPUT_MODULES" => {
                "250-espeak-ng\r\n250-broken\r\n250-festival\r\n250 OK MODULE LIST SENT\r\n".into()
            }
            "SET self OUTPUT_MODULE broken" => "414 ERR COULDNT SET OUTPUT MODULE\r\n".into(),
            "LIST SYNTHESIS_VOICES" if module == "festival" => {
                "249-Kal Diphone\ten\tnone\r\n249 OK VOICE LIST SENT\r\n".into()
            }
            "LIST SYNTHESIS_VOICES" => {
                "249-English (America)\ten-US\tnone\r\n249-French (France)\tfr-FR\tnone\r\n249 OK VOICE LIST SENT\r\n"
                    .into()
            }
            _ => {
                if let Some(m) = line.strip_prefix("SET self OUTPUT_MODULE ") {
                    module = m.to_owned();
                }
                "200 OK\r\n".into()
            }
        };
        if answers.write_all(answer.as_bytes()).is_err() {
            return;
        }
    }
}

fn opts(voice: &str) -> SpeechOptions {
    SpeechOptions { rate: 2.0, pitch: 1.0, volume: 0.5, voice: voice.into() }
}

/// `scene` with a voice to ask, and what it says of each utterance.
fn with_voice(
    connect: &(dyn Fn() -> io::Result<Client> + Sync),
    utterances: u64,
    scene: impl FnOnce(&Sender<Ask>, &Events),
) {
    let events = Events::default();
    for id in 1..=utterances {
        events.lock().insert(id, Vec::new());
    }
    let (asks, asked) = channel();
    std::thread::scope(|s| {
        let heard = events.clone();
        s.spawn(move || talk(&asked, &heard, &|| connect()));
        scene(&asks, &events);
        drop(asks);
    });
}

fn end_of(events: &Events, id: u64) -> SpeechEvent {
    let from = Instant::now();
    loop {
        if let Some(e) = events.lock().get_mut(&id).and_then(Vec::pop) {
            return e;
        }
        assert!(from.elapsed() < Duration::from_secs(5), "utterance {id} never ended");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn it_says_a_text_and_hears_its_end() {
    let told = Told::default();
    with_voice(&|| dispatcher(&told), 1, |asks, events| {
        asks.send(Ask::Speak(1, "Hello\n.net\r\n. ".into(), opts(""))).unwrap();
        assert_eq!(end_of(events, 1), SpeechEvent::End);
    });
    let told = told.lock().unwrap();
    assert_eq!(told.len(), 1, "one connection");
    assert!(told[0][0].starts_with("SET self CLIENT_NAME ") && told[0][0].ends_with(":latch:voice"), "{}", told[0][0]);
    assert_eq!(
        told[0][1..],
        [
            "SET self NOTIFICATION ALL on",
            "CANCEL self",
            "SET self RATE 63",
            "SET self PITCH 0",
            "SET self VOLUME 0",
            "SPEAK",
            "> Hello|..net|.. ",
            "CANCEL self",
        ]
    );
}

#[test]
fn a_new_text_cuts_the_last_one_off() {
    let told = Told::default();
    with_voice(&|| dispatcher(&told), 2, |asks, events| {
        asks.send(Ask::Speak(1, "a long story".into(), opts(""))).unwrap();
        asks.send(Ask::Speak(2, "stop".into(), opts(""))).unwrap();
        assert_eq!(end_of(events, 2), SpeechEvent::End);
        assert_eq!(events.lock()[&1], [], "the first one's end isn't its own");
    });
    assert_eq!(told.lock().unwrap().len(), 1, "the same connection");
}

#[test]
fn a_voice_is_found_in_any_module_and_let_go_of() {
    let told = Told::default();
    with_voice(&|| dispatcher(&told), 3, |asks, events| {
        for (id, voice) in [(1, " KAL "), (2, "nobody"), (3, "")] {
            asks.send(Ask::Speak(id, "hi".into(), opts(voice))).unwrap();
            assert_eq!(end_of(events, id), SpeechEvent::End);
        }
    });
    let told = told.lock().unwrap();
    let chose =
        |n: usize| told[n].iter().filter(|l| l.contains("MODULE") || l.contains("VOICE")).cloned().collect::<Vec<_>>();
    // (each asked-for voice: the speaking connection, then the one that lists them)
    assert_eq!(chose(0), ["SET self OUTPUT_MODULE festival", "SET self SYNTHESIS_VOICE Kal Diphone"]);
    assert_eq!(chose(2), Vec::<String>::new(), "a voice no one has: the system's own");
    assert_eq!((told.len(), chose(4)), (5, Vec::new()), "and with none asked for");
}

#[test]
fn a_server_that_went_is_asked_again_and_one_that_isnt_there_is_an_error() {
    let told = Told::default();
    let up = Mutex::new(true);
    let connect = || {
        if !*up.lock().unwrap() {
            return Err(io::ErrorKind::NotFound.into());
        }
        // One that ends after its first text.
        let (ours, theirs) = UnixStream::pair()?;
        ours.set_read_timeout(Some(Duration::from_millis(5)))?;
        let told = Arc::clone(&told);
        std::thread::spawn(move || {
            let gone = theirs.try_clone().unwrap();
            serve(theirs, &|line| {
                told.lock().unwrap().push(vec![line.to_owned()]);
                if line == "> bye" {
                    gone.shutdown(std::net::Shutdown::Both).unwrap();
                }
            });
        });
        Client::over(Box::new(ours))
    };
    with_voice(&connect, 3, |asks, events| {
        asks.send(Ask::Speak(1, "one".into(), opts(""))).unwrap();
        assert_eq!(end_of(events, 1), SpeechEvent::End);
        *up.lock().unwrap() = false;
        asks.send(Ask::Speak(2, "bye".into(), opts(""))).unwrap();
        assert_eq!(end_of(events, 2), SpeechEvent::Error);
        *up.lock().unwrap() = true;
        asks.send(Ask::Speak(3, "three".into(), opts(""))).unwrap();
        assert_eq!(end_of(events, 3), SpeechEvent::End);
    });
}
