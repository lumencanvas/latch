//! What an exported show asks and says in the system's own boxes. Opened by its icon it has no
//! terminal: what it says on stderr reaches nobody.

use std::io::IsTerminal;
use std::path::Path;

/// Says `why` in a box, where nobody would read it on stderr. A kiosk's show doesn't: whatever
/// starts it again waits for it to end, and a box would hold it open.
pub fn cant_play(show: &Path, why: &str) {
    if std::io::stderr().is_terminal() || is_kiosk(show) {
        return;
    }
    let exe = std::env::current_exe().unwrap_or_default();
    show_box(&format!("{} can't play", name(&exe)), why);
}

/// Asks whether to play a show that's new to this computer (`packed.rs`), which `uses` those devices.
pub fn may_play(uses: &str) -> bool {
    let show = name(&std::env::current_exe().unwrap_or_default());
    let title = format!("Play “{show}”?");
    let mut text = "Someone made this show with LATCH. The player is LATCH’s own, but the show in it isn’t: \
                    play it if you trust whoever it came from."
        .to_owned();
    if !uses.is_empty() {
        text += &format!("\n\nIt uses {uses}.");
    }
    ask(&title, &text, "Play", "Don’t Play")
}

/// The system's box with two buttons: whether `yes` was pressed. Core Foundation's, which needs no
/// app running: winit has to be the first to start one.
#[cfg(target_os = "macos")]
fn ask(title: &str, text: &str, yes: &str, no: &str) -> bool {
    use objc2_core_foundation::{
        CFString, CFURL, CFUserNotification, kCFUserNotificationCancelResponse, kCFUserNotificationDefaultResponse,
    };
    let icon = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.parent()?.join("Resources/icon.icns")));
    let icon = icon.and_then(CFURL::from_file_path);
    let [title, text, yes, no] = [title, text, yes, no].map(CFString::from_str);
    // Anything but a press of `yes` is a no.
    let mut pressed = kCFUserNotificationCancelResponse;
    // SAFETY: everything given outlives the call, which returns when a button is pressed.
    let shown = unsafe {
        CFUserNotification::display_alert(
            0.0,
            0,
            icon.as_deref(),
            None,
            None,
            Some(&title),
            Some(&text),
            Some(&yes),
            Some(&no),
            None,
            &raw mut pressed,
        )
    };
    // The button is in the lowest two bits.
    shown == 0 && pressed & 3 == kCFUserNotificationDefaultResponse
}

/// Only a Mac's shows come in someone else's signed app.
#[cfg(not(target_os = "macos"))]
fn ask(_title: &str, _text: &str, _yes: &str, _no: &str) -> bool {
    false
}

fn is_kiosk(show: &Path) -> bool {
    crate::show::settings(show).is_ok_and(|(_, s)| s.get("kiosk").is_some_and(|k| k == true))
}

/// What the program at `exe` is called: its app's name on a Mac, else its own.
fn name(exe: &Path) -> String {
    let app = exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app"));
    app.unwrap_or(exe).file_stem().unwrap_or_default().to_string_lossy().into_owned()
}

#[cfg(all(target_os = "macos", feature = "window"))]
fn show_box(title: &str, text: &str) {
    use objc2_app_kit::{NSAlert, NSApplication, NSApplicationActivationPolicy};
    use objc2_foundation::NSString;
    let Some(main) = objc2::MainThreadMarker::new() else { return };
    let app = NSApplication::sharedApplication(main);
    app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
    let alert = NSAlert::new(main);
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(text));
    // `activate` is macOS 14's.
    #[allow(deprecated)]
    app.activateIgnoringOtherApps(true);
    alert.runModal();
}

#[cfg(windows)]
fn show_box(title: &str, text: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MessageBoxW};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (title, text) = (wide(title), wide(text));
    // SAFETY: both end in a zero and outlive the call, and no window owns the box.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR | MB_SETFOREGROUND)
    };
}

/// GNOME's box or KDE's; a desktop with neither has only stderr.
#[cfg(all(unix, not(target_os = "macos")))]
fn show_box(title: &str, text: &str) {
    let boxes: [(&str, &[&str]); 2] = [
        ("zenity", &["--error", "--no-markup", "--title", title, "--text", text]),
        ("kdialog", &["--title", title, "--error", text]),
    ];
    let _ = boxes.iter().find(|(program, args)| std::process::Command::new(program).args(*args).status().is_ok());
}

/// A `latch` without windows isn't one a person opens.
#[cfg(all(target_os = "macos", not(feature = "window")))]
fn show_box(_title: &str, _text: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_goes_by_the_name_it_was_exported_under() {
        assert_eq!(name(Path::new("/Users/a/Lobby Wall.app/Contents/MacOS/latch")), "Lobby Wall");
        assert_eq!(name(Path::new("/home/a/Lobby Wall/Lobby Wall")), "Lobby Wall");
    }

    #[test]
    fn a_kiosk_s_show_is_known() {
        let at = std::env::temp_dir().join(format!("latch-notice-{}", std::process::id()));
        std::fs::create_dir_all(&at).unwrap();
        assert!(!is_kiosk(&at));
        for (settings, kiosk) in [(r#"{"kiosk": true}"#, true), (r#"{"kiosk": false}"#, false), ("not json", false)] {
            std::fs::write(at.join("show.json"), settings).unwrap();
            assert_eq!(is_kiosk(&at), kiosk, "{settings}");
        }
        std::fs::remove_dir_all(&at).unwrap();
    }
}
