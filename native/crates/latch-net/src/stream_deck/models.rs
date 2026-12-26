//! Every USB Stream Deck @elgato-stream-deck/core 7.9.0 knows, as its `models/definitions.js`,
//! `modelInfo.js` and `registry.js` describe it: only the controls that drive the device (each
//! button's index, the index its reports use, its screen, and its row and column counted from the
//! grid's corner, as only where screens sit relative to each other matters; the encoders' lights;
//! the touch strips), not where they sit on its face.
//!
//! Left out, as the browser can't reach them either: the Galleon K100 (Corsair's vendor id, which
//! `requestStreamDecks` doesn't ask for) and the Network Dock (not a USB device).

/// Elgato's USB vendor id (`VENDOR_ID`).
pub const VENDOR_ID: u16 = 0x0fd9;

/// What a button shows (`feedbackType`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Feedback {
    Lcd,
    Rgb,
    None,
}

impl Feedback {
    pub fn name(self) -> &'static str {
        match self {
            Feedback::Lcd => "lcd",
            Feedback::Rgb => "rgb",
            Feedback::None => "none",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Button {
    pub index: u32,
    /// Where its state sits in a report, and the key a write names.
    pub hid_index: u32,
    pub feedback: Feedback,
    pub row: u32,
    pub column: u32,
    /// Its screen (lcd buttons).
    pub size: (u32, u32),
}

/// An encoder's lights: the ones `clearPanel` turns off (`StudioEncoderLedService`).
#[derive(Debug, Clone, PartialEq)]
pub struct Encoder {
    pub index: u32,
    pub has_led: bool,
    pub ring_steps: u32,
}

/// How a model's touch strip is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Strip {
    /// `StreamdeckDefaultLcdService` (Stream Deck +, + XL): rotated on the + XL.
    Generic { rotate: bool },
    /// `StreamDeckNeoLcdService`: the Neo's.
    Neo,
}

/// A key's image as the model takes it (`transformImageBuffer`'s target).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Transform {
    pub x_flip: bool,
    pub y_flip: bool,
    pub rotate: bool,
}

/// How the model's keys are driven: its factory in `registry.js`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drive {
    /// `StreamDeckOriginalFactory`: BMP, BGR, two big packets per key.
    Original,
    /// `StreamDeck6KeyFactory`: BMP, BGR, 1024-byte packets with the gen1 header.
    SixKey,
    /// The gen2 factories: JPEG, 1024-byte packets.
    Gen2(Transform),
    /// `StreamDeckPedalFactory`: nothing to show.
    Pedal,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Model {
    pub name: &'static str,
    pub drive: Drive,
    pub buttons: Vec<Button>,
    pub encoders: Vec<Encoder>,
    /// The touch strip, its pixel size and how it's written.
    pub strip: Option<(Strip, (u32, u32))>,
    pub key_data_offset: usize,
    pub supports_rgb_key_fill: bool,
    pub fullscreen_panels: u8,
}

const FLIPPED: Transform = Transform { x_flip: true, y_flip: true, rotate: false };
const STRAIGHT: Transform = Transform { x_flip: false, y_flip: false, rotate: false };

/// `generateButtonsGrid`: a grid of lcd buttons, indexed by row; `rtl` reverses each row's
/// report order (the original Stream Deck's).
fn grid(width: u32, height: u32, size: (u32, u32), rtl: bool) -> Vec<Button> {
    let mut out = Vec::new();
    for row in 0..height {
        for column in 0..width {
            let index = row * width + column;
            // `flipKeyIndex`: only the original (5 columns) is rtl, where this is whole.
            let hid_index = if rtl { row * width + (width - 1 - column) } else { index };
            out.push(Button { index, hid_index, feedback: Feedback::Lcd, row, column, size });
        }
    }
    out
}

fn model(name: &'static str, drive: Drive, buttons: Vec<Button>) -> Model {
    Model {
        name,
        drive,
        buttons,
        encoders: Vec::new(),
        strip: None,
        key_data_offset: 3,
        supports_rgb_key_fill: true,
        fullscreen_panels: 1,
    }
}

fn original() -> Model {
    Model {
        key_data_offset: 0,
        supports_rgb_key_fill: false,
        fullscreen_panels: 0,
        ..model("Stream Deck", Drive::Original, grid(5, 3, (72, 72), true))
    }
}

fn six_key(name: &'static str) -> Model {
    Model {
        key_data_offset: 0,
        supports_rgb_key_fill: false,
        fullscreen_panels: 0,
        ..model(name, Drive::SixKey, grid(3, 2, (80, 80), false))
    }
}

fn fifteen_key(name: &'static str) -> Model {
    model(name, Drive::Gen2(FLIPPED), grid(5, 3, (72, 72), false))
}

fn thirty_two_key(name: &'static str) -> Model {
    model(name, Drive::Gen2(FLIPPED), grid(8, 4, (96, 96), false))
}

fn encoders(count: u32, has_led: bool, ring_steps: u32) -> Vec<Encoder> {
    (0..count).map(|index| Encoder { index, has_led, ring_steps }).collect()
}

fn plus() -> Model {
    Model {
        encoders: encoders(4, false, 0),
        strip: Some((Strip::Generic { rotate: false }, (800, 100))),
        ..model("Stream Deck +", Drive::Gen2(STRAIGHT), grid(4, 2, (120, 120), false))
    }
}

fn plus_xl() -> Model {
    let turned = Transform { x_flip: false, y_flip: true, rotate: true };
    Model {
        encoders: encoders(6, false, 0),
        strip: Some((Strip::Generic { rotate: true }, (1200, 100))),
        ..model("Stream Deck + XL", Drive::Gen2(turned), grid(9, 4, (112, 112), false))
    }
}

fn neo() -> Model {
    let mut buttons = grid(4, 2, (96, 96), false);
    // The touch strips either side of the screen, under the outer columns: lights, not screens.
    for (index, column) in [(8, 0), (9, 3)] {
        buttons.push(Button { index, hid_index: index, feedback: Feedback::Rgb, row: 2, column, size: (0, 0) });
    }
    Model { strip: Some((Strip::Neo, (248, 58))), ..model("Stream Deck Neo", Drive::Gen2(FLIPPED), buttons) }
}

fn pedal() -> Model {
    let buttons = (0..3)
        .map(|index| Button { index, hid_index: index, feedback: Feedback::None, row: 0, column: index, size: (0, 0) })
        .collect();
    Model { supports_rgb_key_fill: false, fullscreen_panels: 0, ..model("Stream Deck Pedal", Drive::Pedal, buttons) }
}

fn studio() -> Model {
    Model {
        encoders: encoders(2, true, 24),
        fullscreen_panels: 2,
        ..model("Stream Deck Studio", Drive::Gen2(STRAIGHT), grid(16, 2, (144, 112), false))
    }
}

/// The model of an Elgato device by its USB product id (`findModelByUsb`).
pub fn by_product_id(product_id: u16) -> Option<Model> {
    Some(match product_id {
        0x0060 => original(),
        0x0063 | 0x0090 | 0x00b3 => six_key("Stream Deck Mini"),
        0x006c | 0x008f => thirty_two_key("Stream Deck XL"),
        0x006d => fifteen_key("Stream Deck"),
        0x0080 => fifteen_key("Stream Deck MK.2"),
        0x00a5 => fifteen_key("Stream Deck MK.2 (Scissor)"),
        0x0084 => plus(),
        0x0086 => pedal(),
        0x009a => neo(),
        0x00aa => studio(),
        0x00b8 => six_key("Stream Deck 6 Module"),
        0x00b9 => fifteen_key("Stream Deck 15 Module"),
        0x00e4 => fifteen_key("Stream Deck 15 Module (Scissor)"),
        0x00ba => thirty_two_key("Stream Deck 32 Module"),
        0x00c6 => plus_xl(),
        _ => return None,
    })
}
