//! The parts of `@hackbuild/act` (0.x, node_modules/@hackbuild/act/dist) Speech Actions uses, and
//! the tag parser it runs on from `@hackbuild/structured` (dist/tags.js): `bindActs`,
//! `buildVocabulary`, `promptBlock` and `createDirector` with no embedder, so every match is the
//! lexical one. Both libraries are JavaScript, so they are ported rather than called. Offsets and
//! lengths are JavaScript's, in UTF-16 code units, and the regular expressions run on the same
//! ECMAScript engine the other text nodes use.

use std::collections::HashSet;
use std::sync::LazyLock;

use indexmap::IndexMap;
use latch_value::jsstr::{self, from_units, index_of_units, to_lower, units};
use latch_value::math;
use latch_value::number::js_trim;
use latch_value::regexp::RegExp;

macro_rules! regex {
    ($p:expr, $f:expr) => {{
        static R: LazyLock<RegExp> = LazyLock::new(|| RegExp::new($p, $f).expect("one of act's patterns"));
        &*R
    }};
}

/// `s.match(re)` for a global `re`: every match's text.
fn match_all(re: &RegExp, s: &str) -> Vec<String> {
    let u = units(s);
    let mut out = Vec::new();
    let mut last = 0;
    while let Some(m) = re.exec_at(&u, last) {
        last = if m.end == m.start { jsstr::advance(&u, m.end, re.unicode) } else { m.end };
        out.push(from_units(&u[m.start..m.end]));
    }
    out
}

/// `[...new Set(xs.map((x) => x.trim()).filter(Boolean))]`.
fn uniq<S: AsRef<str>>(xs: impl IntoIterator<Item = S>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for x in xs {
        let t = js_trim(x.as_ref());
        if !t.is_empty() && !out.iter().any(|o| o == t) {
            out.push(t.to_owned());
        }
    }
    out
}

/// A word table: each name and the words for it, in the library's order.
type Table = &'static [(&'static str, &'static [&'static str])];

// words.js
const EMOTION_WORDS: Table = &[
    (
        "happy",
        &[
            "happy",
            "joy",
            "joyful",
            "glad",
            "smile",
            "smiling",
            "grin",
            "grinning",
            "cheerful",
            "delight",
            "delighted",
            "pleased",
            "fun",
        ],
    ),
    (
        "sad",
        &[
            "sad",
            "sorrow",
            "unhappy",
            "depressed",
            "cry",
            "crying",
            "tear",
            "tears",
            "gloomy",
            "upset",
            "disappointed",
            "hurt",
            "lonely",
            "frown",
            "frowning",
        ],
    ),
    (
        "angry",
        &[
            "angry",
            "anger",
            "mad",
            "annoyed",
            "irritated",
            "rage",
            "furious",
            "pout",
            "pouting",
            "frustrated",
            "cross",
            "grumpy",
        ],
    ),
    (
        "surprised",
        &["surprised", "surprise", "shock", "shocked", "wow", "astonished", "amazed", "startled", "gasp", "whoa"],
    ),
    (
        "relaxed",
        &[
            "relaxed", "relax", "calm", "chill", "serene", "peaceful", "sleepy", "soft", "gentle", "warm", "mellow",
            "cozy",
        ],
    ),
    ("neutral", &["neutral", "normal", "default", "plain", "rest", "blank"]),
    ("fear", &["fear", "afraid", "scared", "nervous", "anxious", "worried", "panic", "frightened"]),
    ("disgust", &["disgust", "disgusted", "ew", "gross", "displeased"]),
    ("love", &["love", "heart", "adore", "affection", "blush", "blushing", "shy", "smitten", "flustered"]),
    ("smug", &["smug", "smirk", "smirking", "confident", "proud", "cocky", "teasing"]),
    ("excited", &["excited", "excite", "hype", "hyped", "eager", "thrilled", "yay"]),
];
const GESTURE_WORDS: Table = &[
    ("wave", &["wave", "waving", "hi", "hello", "hey", "greet", "greeting", "bye", "goodbye", "welcome"]),
    ("nod", &["nod", "nodding", "yes", "yeah", "agree", "okay", "ok", "sure", "understood", "right", "mhm"]),
    ("shake", &["shake", "no", "nope", "disagree", "deny", "refuse", "nah"]),
    ("bow", &["bow", "bowing", "thanks", "thank", "apology", "apologize", "sorry", "respect"]),
    ("point", &["point", "pointing", "look", "there", "show", "indicate"]),
    (
        "cheer",
        &[
            "cheer",
            "cheering",
            "celebrate",
            "celebration",
            "hooray",
            "woohoo",
            "win",
            "victory",
            "congrats",
            "congratulations",
        ],
    ),
    ("shrug", &["shrug", "shrugging", "dunno", "whatever", "unsure", "maybe", "idk"]),
    ("think", &["think", "thinking", "hmm", "ponder", "wonder", "wondering", "consider", "curious"]),
    ("laugh", &["laugh", "laughing", "lol", "haha", "funny", "giggle", "hehe"]),
    ("peace", &["peace", "vsign"]),
    ("clap", &["clap", "clapping", "applaud", "applause", "bravo"]),
    ("facepalm", &["facepalm", "ugh", "sigh"]),
];
const POSTURE_WORDS: Table = &[
    ("sit", &["sit", "sitting", "seated", "chair", "bench", "couch"]),
    ("lie", &["lie", "lying", "laying", "bed", "sleep", "sleeping", "nap"]),
    ("kneel", &["kneel", "kneeling"]),
    ("lean", &["lean", "leaning", "bent", "bend"]),
    ("squat", &["squat", "crouch", "crouching"]),
];
const ACTION_WORDS: Table = &[
    ("dance", &["dance", "dancing", "groove", "party"]),
    ("spin", &["spin", "spinning", "twirl", "turn"]),
    ("jump", &["jump", "jumping", "hop", "leap"]),
    ("stretch", &["stretch", "stretching", "tired", "yawn"]),
    ("pose", &["pose", "posing", "model", "showoff", "show"]),
    ("shoot", &["shoot", "bang", "finger", "gun"]),
    ("idle", &["idle", "stand", "standing", "wait", "waiting", "breathe"]),
];
/// `MOTION_WORDS`: `{ ...GESTURE_WORDS, ...POSTURE_WORDS, ...ACTION_WORDS }` (no name repeats).
const MOTION_WORDS: &[Table] = &[GESTURE_WORDS, POSTURE_WORDS, ACTION_WORDS];

/// `nameTokens`: camelCase, letter–digit runs and punctuation split into lowercase words.
fn name_tokens(s: &str) -> Vec<String> {
    let s = regex!("([a-z])([A-Z])", "g").replace(s, "$1 $2");
    let s = regex!("([A-Z]+)([A-Z][a-z])", "g").replace(&s, "$1 $2");
    let s = regex!("([a-zA-Z])(\\d)", "g").replace(&s, "$1 $2");
    let s = regex!("(\\d)([a-zA-Z])", "g").replace(&s, "$1 $2");
    to_lower(&s)
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect()
}

const NOISE: &[&str] = &[
    "anim",
    "anims",
    "animation",
    "animations",
    "motion",
    "motions",
    "clip",
    "clips",
    "take",
    "mixamo",
    "com",
    "vrma",
    "vmd",
    "vpd",
    "bvh",
    "fbx",
    "glb",
    "unity",
    "pack",
    "motionpack",
    "the",
    "a",
    "an",
    "and",
    "of",
    "to",
    "with",
    "in",
    "on",
    "for",
    "v",
    "ver",
    "version",
    "copy",
    "final",
    "new",
    "test",
    "untitled",
    "armature",
    "rig",
    "root",
    "loop",
    "inplace",
];

/// `meaningfulWords`: a name's words without numbers, single letters and file or rig noise.
fn meaningful_words(s: &str) -> Vec<String> {
    name_tokens(s)
        .into_iter()
        .filter(|t| t.len() > 1 && !t.bytes().all(|b| b.is_ascii_digit()) && !NOISE.contains(&t.as_str()))
        .collect()
}

/// `forms`: a word and a few inflections stripped, never shorter than three letters (the words
/// are `nameTokens`', all ASCII).
fn forms(t: &str) -> Vec<String> {
    let mut out = vec![t.to_owned()];
    let add = |out: &mut Vec<String>, s: String| {
        if s.len() >= 3 && !out.contains(&s) {
            out.push(s);
        }
    };
    for suf in ["s", "es", "ed", "ing", "ly"] {
        let Some(stem) = t.strip_suffix(suf) else { continue };
        add(&mut out, stem.to_owned());
        if suf == "ed" || suf == "ing" {
            add(&mut out, format!("{stem}e"));
            // `/([b-df-hj-np-tv-z])\1$/`: a doubled consonant
            let b = stem.as_bytes();
            if b.len() >= 2
                && b[b.len() - 1] == b[b.len() - 2]
                && b[b.len() - 1].is_ascii_lowercase()
                && !b"aeiou".contains(&b[b.len() - 1])
            {
                add(&mut out, stem[..stem.len() - 1].to_owned());
            }
        }
    }
    out
}

/// `bucketOf`: the first of `text`'s words naming a table's entry, or found among its words.
fn bucket_of(tables: &[Table], text: &str) -> Option<&'static str> {
    let entries = || tables.iter().flat_map(|t| t.iter());
    for t in name_tokens(text) {
        for f in forms(&t) {
            if let Some((name, _)) = entries().find(|(name, _)| *name == f) {
                return Some(name);
            }
            if let Some((name, _)) = entries().find(|(_, ws)| ws.contains(&f.as_str())) {
                return Some(name);
            }
        }
    }
    None
}

/// `bucketsOf`: each phrase's bucket, once each.
fn buckets_of(tables: &[Table], phrases: &[&str]) -> Vec<&'static str> {
    let mut out = Vec::new();
    for p in phrases {
        if let Some(c) = bucket_of(tables, p)
            && !out.contains(&c)
        {
            out.push(c);
        }
    }
    out
}

/// `aliasesFrom`: every word of the tables to its name, the first table's first.
fn aliases_from(tables: &[Table]) -> IndexMap<String, String> {
    let mut out = IndexMap::new();
    for t in tables {
        for (name, ws) in t.iter() {
            for w in ws.iter() {
                if w != name && !out.contains_key(*w) {
                    out.insert((*w).to_owned(), (*name).to_owned());
                }
            }
        }
    }
    out
}

// bind.js
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ClipClass {
    Idle,
    Talk,
    Gesture,
    Posture,
    Dance,
    Reaction,
    Locomotion,
    Action,
    Odd,
}

/// `CLIP_RULES`, in order.
fn clip_rules() -> &'static [(ClipClass, RegExp)] {
    static RULES: LazyLock<Vec<(ClipClass, RegExp)>> = LazyLock::new(|| {
        use ClipClass::*;
        [
            (Odd, r"\b(drunk|robot|teapot|heavyset|beat chest|balance|monk|old|zombie|lean on rail|idle still|idle shifting|waiting|pacing|high five|shake hands|curtsey|mope|peekaboo|jump (start|midair|land))\b"),
            (Locomotion, r"\b(locomotion|walk|walking|jog|jogging|run|running|sprint|crawl|strafe|roll|swim|climb)\b"),
            (Action, r"\b(action|exercise|jumping jacks|sun salutation|warm up|chop|harvest|plant|water plants|open chest|pick up|push|pull|throw|carry|carrying|eat|drink|phone|punch|kick|sword|attack|shoot|fixing|driving)\b"),
            (Reaction, r"\b(reaction|fall|falling|fall down|hit|hurt|death|die|dying|stagger|knockdown)\b"),
            (Talk, r"\b(talk|talking|storytelling|explaining|conversation)\b"),
            (Posture, r"\b(sit|sitting|seat|seated|lie|lying|kneel|kneeling|crouch|crouching|get up|lay)\b"),
            (Dance, r"\b(dance|dancing|charleston|samba|hip hop|twerk)\b"),
            (Idle, r"\b(idle|stand|standing|breathing)\b"),
        ]
        .into_iter()
        .map(|(c, p)| (c, RegExp::new(p, "").expect("a clip rule")))
        .collect()
    });
    &RULES
}

/// `classifyClip` for a clip known by its name only (no folder, tags or description).
fn classify_clip(name: &str) -> ClipClass {
    let text = name_tokens(&format!(" {name}")).join(" ");
    clip_rules().iter().find(|(_, re)| re.test(&text)).map_or(ClipClass::Gesture, |(c, _)| *c)
}

/// `plainLabel`.
fn plain_label(name: &str, buckets: &[&str]) -> String {
    if regex!("^[a-z][a-z ]{1,24}$", "i").test(name) {
        return to_lower(name);
    }
    match buckets.first() {
        Some(b) => (*b).to_owned(),
        None => meaningful_words(name).into_iter().take(2).collect::<Vec<_>>().join(" "),
    }
}

struct BoundClip {
    name: String,
    cls: ClipClass,
    buckets: Vec<&'static str>,
    label: String,
}

/// What `bindActs` gives: the acts the clips make, and each act's clips (by name, lowercase).
pub struct Binding {
    pub expressions: Vec<String>,
    pub gestures: Vec<String>,
    pub postures: Vec<String>,
    /// Each act's clips, as indices into `names`.
    clips: IndexMap<String, Vec<usize>>,
    names: Vec<String>,
}

impl Binding {
    /// `binding.clips[key]`: the names of the clips bound to an act, when any are.
    pub fn clips(&self, key: &str) -> Option<Vec<&str>> {
        self.clips.get(key).map(|ix| ix.iter().map(|&i| self.names[i].as_str()).collect())
    }
}

/// `bindActs({ expressions, clips: names.map((name) => ({ id: name, name })) })`.
pub fn bind_acts(expressions: &[String], clip_names: &[String]) -> Binding {
    const MAX: usize = 14;
    let all: Vec<BoundClip> = clip_names
        .iter()
        .map(|name| {
            let cls = classify_clip(name);
            // `place`: a name that says what the clip is decides alone
            let named = buckets_of(MOTION_WORDS, &[name]);
            let buckets = if named.is_empty() {
                let mut words: Vec<String> = Vec::new();
                for w in meaningful_words(name) {
                    if !words.contains(&w) {
                        words.push(w);
                    }
                }
                let mut phrases: Vec<&str> = vec![name];
                phrases.extend(words.iter().map(String::as_str));
                buckets_of(MOTION_WORDS, &phrases)
            } else {
                named
            };
            let label = plain_label(name, &buckets);
            BoundClip { name: name.clone(), cls, buckets, label }
        })
        .collect();
    let is_posture = |c: &BoundClip| {
        c.cls == ClipClass::Posture
            || (c.cls == ClipClass::Gesture && c.buckets.iter().any(|b| POSTURE_WORDS.iter().any(|(n, _)| n == b)))
    };
    let cue: Vec<usize> = (0..all.len())
        .filter(|&i| {
            matches!(all[i].cls, ClipClass::Gesture | ClipClass::Dance | ClipClass::Reaction | ClipClass::Posture)
        })
        .collect();
    let names = |pool: &[usize]| {
        let mut out: Vec<String> = Vec::new();
        let mut push = |n: &str| {
            let l = to_lower(n);
            if !l.is_empty() && !out.contains(&l) && out.len() < MAX {
                out.push(l);
            }
        };
        // kinds of movement first, most common first; then plain names of clips no bucket holds
        let mut count: IndexMap<&str, usize> = IndexMap::new();
        for &c in pool {
            for b in &all[c].buckets {
                *count.entry(b).or_insert(0) += 1;
            }
        }
        let mut counted: Vec<(&str, usize)> = count.into_iter().collect();
        counted.sort_by_key(|c| std::cmp::Reverse(c.1));
        for (b, _) in counted {
            push(b);
        }
        for &c in pool {
            if all[c].buckets.is_empty() {
                push(&all[c].label);
            }
        }
        out
    };
    let postures: Vec<usize> = cue.iter().copied().filter(|&c| is_posture(&all[c])).collect();
    let gestures: Vec<usize> = cue.iter().copied().filter(|&c| !is_posture(&all[c])).collect();
    let mut clips: IndexMap<String, Vec<usize>> = IndexMap::new();
    let mut add = |name: &str, c: usize| {
        let k = to_lower(name);
        if !k.is_empty() {
            let list = clips.entry(k).or_default();
            if !list.contains(&c) {
                list.push(c);
            }
        }
    };
    for &c in &cue {
        for b in &all[c].buckets {
            add(b, c);
        }
        add(&all[c].label, c);
    }
    let mut exprs: Vec<String> = Vec::new();
    for e in expressions {
        if !exprs.contains(e) {
            exprs.push(e.clone());
        }
    }
    Binding {
        expressions: exprs,
        gestures: names(&gestures),
        postures: names(&postures),
        clips,
        names: all.into_iter().map(|c| c.name).collect(),
    }
}

// vocab.js
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Mood,
    Gesture,
    Posture,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Mood => "mood",
            Kind::Gesture => "gesture",
            Kind::Posture => "posture",
        }
    }
}

const KINDS: [Kind; 3] = [Kind::Mood, Kind::Gesture, Kind::Posture];

const MOOD_RELATIVES: &[(&str, &str)] = &[
    ("love", "happy"),
    ("excited", "happy"),
    ("amused", "happy"),
    ("proud", "happy"),
    ("smug", "happy"),
    ("fear", "surprised"),
    ("scared", "surprised"),
    ("confused", "surprised"),
    ("disgust", "angry"),
    ("worried", "sad"),
    ("lonely", "sad"),
    ("bored", "relaxed"),
    ("sleepy", "relaxed"),
];

/// `DEFAULT_ALIASES`' own entries, after the word tables'.
const HAND_ALIASES: &[(&str, &str)] = &[
    ("smile", "happy"),
    ("smiles", "happy"),
    ("grin", "happy"),
    ("grins", "happy"),
    ("laugh", "happy"),
    ("laughs", "happy"),
    ("giggle", "happy"),
    ("beam", "happy"),
    ("joy", "happy"),
    ("glad", "happy"),
    ("cheerful", "happy"),
    ("frown", "sad"),
    ("cry", "sad"),
    ("cries", "sad"),
    ("tear", "sad"),
    ("sigh", "sad"),
    ("upset", "sad"),
    ("mad", "angry"),
    ("furious", "angry"),
    ("annoyed", "angry"),
    ("scowl", "angry"),
    ("gasp", "surprised"),
    ("shocked", "surprised"),
    ("surprise", "surprised"),
    ("startled", "surprised"),
    ("calm", "relaxed"),
    ("content", "relaxed"),
    ("serene", "relaxed"),
    ("hello", "wave"),
    ("waves hello", "wave"),
    ("greet", "wave"),
    ("bye", "wave"),
    ("agree", "nod"),
    ("nods", "nod"),
    ("shakes head", "shake"),
    ("shake head", "shake"),
    ("shrugs", "shrug"),
    ("bows", "bow"),
    ("points", "point"),
    ("sit down", "sit"),
    ("sits", "sit"),
    ("stand up", "stand"),
    ("stands", "stand"),
    ("lie down", "lie"),
    ("lies down", "lie"),
];

/// `{ ...MOOD_RELATIVES, ...DEFAULT_ALIASES }`, in JavaScript's key order: a key spread again
/// keeps its place and takes the later value.
fn alias_table() -> &'static IndexMap<String, String> {
    static T: LazyLock<IndexMap<String, String>> = LazyLock::new(|| {
        let mut defaults = aliases_from(&[EMOTION_WORDS, GESTURE_WORDS, POSTURE_WORDS, ACTION_WORDS]);
        for (k, v) in HAND_ALIASES {
            defaults.insert((*k).to_owned(), (*v).to_owned());
        }
        let mut t: IndexMap<String, String> =
            MOOD_RELATIVES.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        for (k, v) in defaults {
            t.insert(k, v);
        }
        t
    });
    &T
}

/// An avatar's action vocabulary (`buildVocabulary`).
pub struct Vocab {
    pub moods: Vec<String>,
    pub gestures: Vec<String>,
    pub postures: Vec<String>,
    pub aliases: IndexMap<String, String>,
}

/// `buildVocabulary({ expressions, gestures, postures })` with the default aliases.
pub fn build_vocabulary(expressions: &[String], gestures: &[String], postures: &[String]) -> Vocab {
    let moods = uniq(expressions);
    let gestures = uniq(gestures);
    let postures = uniq(postures);
    // a `Map`: a later name of the same lowercase replaces the earlier, in its place
    let mut names: IndexMap<String, String> = IndexMap::new();
    for n in moods.iter().chain(&gestures).chain(&postures) {
        names.insert(to_lower(n), n.clone());
    }
    let mut aliases = IndexMap::new();
    for (word, target) in alias_table() {
        let w = js_trim(&to_lower(word)).to_owned();
        if names.contains_key(&w) {
            continue; // a real name is never shadowed by an alias
        }
        let mut t = to_lower(target);
        if !names.contains_key(&t)
            && let Some((_, rel)) = MOOD_RELATIVES.iter().find(|(k, _)| *k == t)
        {
            t = (*rel).to_owned();
        }
        if let Some(hit) = names.get(&t) {
            aliases.insert(w, hit.clone());
        }
    }
    Vocab { moods, gestures, postures, aliases }
}

impl Vocab {
    /// `kindOf`.
    fn kind_of(&self, name: &str) -> Option<Kind> {
        let n = to_lower(name);
        KINDS.into_iter().find(|&k| self.names_of(k).iter().any(|x| to_lower(x) == n))
    }

    /// `namesOf`.
    fn names_of(&self, kind: Kind) -> &[String] {
        match kind {
            Kind::Mood => &self.moods,
            Kind::Gesture => &self.gestures,
            Kind::Posture => &self.postures,
        }
    }

    /// `surfaceForms`: every name and alias word, longest first.
    fn surface_forms(&self) -> Vec<String> {
        let mut all = uniq(self.moods.iter().chain(&self.gestures).chain(&self.postures).chain(self.aliases.keys()));
        all.sort_by_key(|s| std::cmp::Reverse(jsstr::len(s)));
        all
    }
}

/// `promptBlock(vocab)`, in the tags style.
pub fn prompt_block(v: &Vocab) -> String {
    let take = |xs: &[String], n: usize| xs.iter().take(n).cloned().collect::<Vec<_>>();
    let (m, g, p) = (take(&v.moods, 10), take(&v.gestures, 14), take(&v.postures, 6));
    let mut lines = vec![
        "You can act while you speak. Put a tag in square brackets where it happens, like [happy] or [happy, wave]."
            .to_owned(),
    ];
    if !m.is_empty() {
        lines.push(format!("moods: {}", m.join(", ")));
    }
    if !g.is_empty() {
        lines.push(format!("gestures: {}", g.join(", ")));
    }
    if !p.is_empty() {
        lines.push(format!("postures, only when asked: {}", p.join(", ")));
    }
    lines.push("Always say something; tags never stand alone.".into());
    lines.join("\n")
}

// resolve.js
/// `stem`: a few endings off, in code units as JavaScript counts them.
pub fn stem(w: &str) -> String {
    let mut s = units(&to_lower(w));
    for suf in ["ing", "ed", "es", "s"] {
        let su = units(suf);
        if s.len() > su.len() + 2 && s.ends_with(&su) {
            s.truncate(s.len() - su.len());
            if (suf == "ing" || suf == "ed") && s.len() > 2 && s[s.len() - 1] == s[s.len() - 2] {
                s.pop();
            }
            break;
        }
    }
    // wave, waves, waved and waving all end as "wav"
    if s.len() > 3 && s.last() == Some(&u16::from(b'e')) {
        s.pop();
    }
    from_units(&s)
}

/// `words`: letters, digits and apostrophes, lowercase, without the apostrophes.
pub fn words(s: &str) -> Vec<String> {
    match_all(regex!("[\\p{L}\\p{N}']+", "gu"), &to_lower(s)).into_iter().map(|w| w.replace('\'', "")).collect()
}

const STOP: &[&str] = &[
    "a", "an", "the", "and", "to", "at", "of", "with", "her", "his", "my", "your", "their", "own", "very", "softly",
    "slowly", "little", "bit",
];

fn stems(s: &str) -> Vec<String> {
    words(s).into_iter().filter(|w| !STOP.contains(&w.as_str())).map(|w| stem(&w)).collect()
}

/// `createResolver(vocab)` without an embedder.
struct Resolver {
    all: Vec<(Kind, String, Vec<String>)>,
    alias_stems: Vec<(Vec<String>, String)>,
}

impl Resolver {
    fn new(v: &Vocab) -> Resolver {
        let all = KINDS.into_iter().flat_map(|k| v.names_of(k).iter().map(move |n| (k, n.clone(), stems(n)))).collect();
        let alias_stems = v.aliases.iter().map(|(w, t)| (stems(w), t.clone())).collect();
        Resolver { all, alias_stems }
    }

    fn resolve(&self, v: &Vocab, raw: &str, kind: Option<Kind>) -> Option<(Kind, String)> {
        let n = regex!("\\s+", "g").replace(&to_lower(js_trim(raw)), " ");
        if n.is_empty() {
            return None;
        }
        if let Some(k) = v.kind_of(&n) {
            let name = self.all.iter().find(|x| to_lower(&x.1) == n).map(|x| x.1.clone())?;
            return Some((k, name));
        }
        if let Some(t) = v.aliases.get(&n)
            && let Some(tk) = v.kind_of(t)
        {
            return Some((tk, t.clone()));
        }
        let ws = stems(&n);
        if ws.is_empty() {
            return None;
        }
        let wset: HashSet<&str> = ws.iter().map(String::as_str).collect();
        let mut best: Option<(Kind, String, usize)> = None;
        let mut consider = |k: Kind, name: &str, ss: &[String]| {
            if kind.is_some_and(|want| want != k) {
                return;
            }
            let hit = ss.iter().filter(|s| wset.contains(s.as_str())).count();
            // every word of the name must appear, so "sit" never matches "sit up straight" as "stand"
            if hit == 0 || hit < ss.len() {
                return;
            }
            if best.as_ref().is_none_or(|b| hit > b.2) {
                best = Some((k, name.to_owned(), hit));
            }
        };
        for (k, name, ss) in &self.all {
            consider(*k, name, ss);
        }
        for (ss, target) in &self.alias_stems {
            if let Some(k) = v.kind_of(target) {
                consider(k, target, ss);
            }
        }
        best.map(|(k, name, _)| (k, name))
    }
}

// infer.js
const HAND_KEYWORDS: Table = &[
    ("happy", &["glad", "great", "awesome", "wonderful", "haha", "love", "fantastic", "yay", "happy", "nice"]),
    ("sad", &["sorry", "sad", "unfortunately", "miss", "lost", "terrible"]),
    ("angry", &["hate", "furious", "annoying", "angry", "unfair"]),
    ("surprised", &["wow", "whoa", "really", "incredible", "unbelievable", "surprise"]),
    ("relaxed", &["relax", "calm", "peaceful", "easy"]),
    ("wave", &["hello", "hi", "hey", "bye", "goodbye", "welcome"]),
    ("nod", &["yes", "yeah", "exactly", "agreed", "sure", "right"]),
    ("shake", &["no", "nope", "never"]),
    ("shrug", &["maybe", "perhaps", "dunno", "whatever"]),
    ("think", &["hmm", "wonder", "consider", "think"]),
];

const WEAK_WORDS: &[&str] = &[
    "right", "look", "there", "show", "sure", "okay", "ok", "yes", "no", "think", "welcome", "love", "maybe", "win",
    "down", "soft", "warm", "fun", "rest", "plain", "normal", "default", "heart", "blue", "over", "this", "that",
    "please",
];
const WEAK_PHRASES: &[&str] = &[
    "i think",
    "i guess",
    "no worries",
    "no problem",
    "you're welcome",
    "you are welcome",
    "not bad",
    "right now",
    "all right",
    "pretty sure",
    "i'm sure",
    "to be sure",
    "really quick",
];

/// `DEFAULT_KEYWORDS`: the hand table, then the emotion and gesture words, each list once.
fn default_keywords() -> &'static IndexMap<&'static str, Vec<&'static str>> {
    static K: LazyLock<IndexMap<&'static str, Vec<&'static str>>> = LazyLock::new(|| {
        let mut out: IndexMap<&'static str, Vec<&'static str>> = IndexMap::new();
        for t in [HAND_KEYWORDS, EMOTION_WORDS, GESTURE_WORDS] {
            for (k, ws) in t {
                let list = out.entry(k).or_default();
                for w in ws.iter() {
                    if !list.contains(w) {
                        list.push(w);
                    }
                }
            }
        }
        out
    });
    &K
}

/// `createInferrer(vocab)` without an embedder: only its keyword step.
struct Inferrer {
    labels: Vec<(Kind, String, HashSet<String>)>,
}

impl Inferrer {
    // A mood or gesture named like a property of `Object.prototype` ("constructor") makes the
    // library throw building its label; such names aren't handled here.
    fn new(v: &Vocab) -> Inferrer {
        let weak_words: HashSet<String> = WEAK_WORDS.iter().map(|w| stem(w)).collect();
        let mut labels = Vec::new();
        for (kind, list) in [(Kind::Mood, &v.moods), (Kind::Gesture, &v.gestures)] {
            for name in list {
                let kw = default_keywords().get(to_lower(name).as_str()).cloned().unwrap_or_default();
                let keys = kw.iter().map(|k| stem(k)).filter(|k| !weak_words.contains(k)).collect();
                labels.push((kind, name.clone(), keys));
            }
        }
        Inferrer { labels }
    }

    fn keyword(&self, sentence: &str) -> Option<(Kind, String)> {
        let mut s = format!(" {} ", to_lower(sentence).replace(['\u{2018}', '\u{2019}'], "'"));
        for p in WEAK_PHRASES {
            s = s.split(&format!(" {p} ")).collect::<Vec<_>>().join(" ");
            s = s.split(&format!(" {p},")).collect::<Vec<_>>().join(" ");
            s = s.split(&format!(" {p}.")).collect::<Vec<_>>().join(" ");
        }
        let ws: Vec<String> = words(&s).iter().map(|w| stem(w)).collect();
        let mut best = None;
        let mut best_n = 0;
        for (kind, name, keys) in &self.labels {
            let n = ws.iter().filter(|w| keys.contains(*w)).count();
            if n > best_n {
                best_n = n;
                best = Some((*kind, name.clone()));
            }
        }
        best
    }
}

// @hackbuild/structured tags.js
const MAX_TAG: usize = 48;

fn closer(open: u16) -> Option<u16> {
    const OPENERS: [(char, char); 7] =
        [('[', ']'), ('*', '*'), ('(', ')'), ('{', '}'), ('【', '】'), ('「', '」'), ('（', '）')];
    OPENERS.iter().find(|(o, _)| *o as u32 == u32::from(open)).map(|(_, c)| *c as u16)
}

fn unit(c: char) -> u16 {
    c as u16
}

/// `tokens`: a value's words longer than one letter.
fn tokens(s: &str) -> Vec<String> {
    regex!("[^\\p{L}\\p{N}]+", "u")
        .split(&to_lower(s), None)
        .into_iter()
        .flatten()
        .filter(|t| jsstr::len(t) > 1)
        .collect()
}

/// `resolveValue(value, vocab)` with no synonyms: exact, then contained, then most words shared.
fn resolve_value(value: &str, vocab: &[String]) -> Option<String> {
    let v = to_lower(js_trim(value));
    if v.is_empty() {
        return None;
    }
    let lower: Vec<String> = vocab.iter().map(|x| to_lower(x)).collect();
    if let Some(i) = lower.iter().position(|w| *w == v) {
        return Some(vocab[i].clone());
    }
    for (i, w) in lower.iter().enumerate() {
        if jsstr::len(w) > 2 && (v.contains(w.as_str()) || w.contains(v.as_str())) {
            return Some(vocab[i].clone());
        }
    }
    let vt: HashSet<String> = tokens(&v).into_iter().collect();
    let mut best = None;
    let mut best_n = 0;
    for (i, w) in lower.iter().enumerate() {
        let n = tokens(w).iter().filter(|t| vt.contains(*t)).count();
        if n > best_n {
            best_n = n;
            best = Some(i);
        }
    }
    best.map(|i| vocab[i].clone())
}

/// A tag the parser took out: its key, the value it resolved to, the text it was, and where in
/// the visible text it sat.
struct Tag {
    key: &'static str,
    value: String,
    raw: String,
    at: usize,
}

/// `createTagParser({ keys: { mood: null, gesture: null, posture: null, act: null, cue: forms }, plain: true })`.
struct TagParser {
    cue: Vec<String>,
    buf: Vec<u16>,
    visible_len: usize,
    /// The last visible character, `None` before any (the library's `""`).
    last_char: Option<u16>,
    skip_space: bool,
}

const KEYS: [&str; 5] = ["mood", "gesture", "posture", "act", "cue"];

impl TagParser {
    fn new(cue: Vec<String>) -> TagParser {
        TagParser { cue, buf: Vec::new(), visible_len: 0, last_char: None, skip_space: false }
    }

    /// `keyed`: `key: value` inside a tag, for one of the keys.
    fn keyed(&self, inner: &str) -> Option<(&'static str, String)> {
        let re = regex!("^\\s*([\\p{L}_][\\p{L}\\p{N}_ -]{0,24}?)\\s*[:=]\\s*(.+?)\\s*$", "u");
        let u = units(inner);
        let m = re.exec(&u)?;
        let key = m.group(&u, 1).map(|k| to_lower(&k))?;
        let key = *KEYS.iter().find(|k| **k == key)?;
        let value = m.group(&u, 2).unwrap_or_default();
        if key != "cue" {
            return Some((key, value));
        }
        resolve_value(&value, &self.cue).map(|r| (key, r))
    }

    /// `readTag`: how many units the tag at the start of `s` takes (-1: wait for more), and what
    /// it says.
    fn read_tag(&self, s: &[u16], last: bool) -> (isize, Option<(&'static str, String)>) {
        let open = s[0];
        let Some(close) = closer(open) else { return (0, None) };
        if open == unit('*') && s.get(1) == Some(&unit('*')) {
            return (0, None); // markdown bold is not a tag
        }
        let nl = unit('\n');
        let Some(end) = index_of_units(s, &[close], 1) else {
            let wait = !last && s.len() < MAX_TAG && !s.contains(&nl);
            return (if wait { -1 } else { 0 }, None);
        };
        let inner_u = &s[1..end];
        let inner = from_units(inner_u);
        if js_trim(&inner).is_empty() || inner_u.len() > MAX_TAG || inner_u.contains(&nl) {
            return (0, None);
        }
        let len = (end + 1) as isize;
        if let Some(k) = self.keyed(&inner) {
            return (len, Some(k));
        }
        // `resolvePlain`: only `cue` has a vocabulary
        if let Some(p) = resolve_value(&inner, &self.cue) {
            return (len, Some(("cue", p)));
        }
        let strip_unresolved = open != unit('(');
        if strip_unresolved && open != unit('{') { (len, None) } else { (0, None) }
    }

    fn run(&mut self, last: bool) -> (Vec<u16>, Vec<Tag>) {
        let mut text: Vec<u16> = Vec::new();
        let mut tags = Vec::new();
        let star = unit('*');
        let mut i = 0;
        while i < self.buf.len() {
            let ch = self.buf[i];
            let next = self.buf.get(i + 1).copied();
            if ch == star && next.is_none() && !last {
                break;
            }
            if ch == star && next == Some(star) {
                // markdown bold or italics marker, not a tag
                text.extend([star, star]);
                self.last_char = Some(star);
                self.skip_space = false;
                i += 2;
                continue;
            }
            if closer(ch).is_some() {
                let rest = &self.buf[i..];
                let (len, tag) = self.read_tag(rest, last);
                if len < 0 {
                    break;
                }
                if len > 0 {
                    let len = len as usize;
                    if let Some((key, value)) = tag {
                        tags.push(Tag { key, value, raw: from_units(&rest[..len]), at: self.visible_len + text.len() });
                    }
                    i += len;
                    // the space a removed tag leaves behind is collapsed
                    if self.last_char.is_none_or(|c| c == unit(' ')) {
                        self.skip_space = true;
                    }
                    continue;
                }
            }
            if self.skip_space && ch == unit(' ') {
                i += 1;
                continue;
            }
            self.skip_space = false;
            text.push(ch);
            self.last_char = Some(ch);
            i += 1;
        }
        self.buf.drain(..i);
        self.visible_len += text.len();
        (text, tags)
    }

    fn feed(&mut self, chunk: &[u16]) -> (Vec<u16>, Vec<Tag>) {
        self.buf.extend_from_slice(chunk);
        self.run(false)
    }

    fn end(&mut self) -> (Vec<u16>, Vec<Tag>) {
        let (mut text, tags) = self.run(true);
        let rest = std::mem::take(&mut self.buf);
        self.visible_len += rest.len();
        text.extend(rest);
        (text, tags)
    }
}

// director.js
/// A cue placed in the text: what to do, and where in the visible text (code units).
#[derive(Clone, Debug, PartialEq)]
pub struct Cue {
    pub kind: Kind,
    pub name: String,
    pub at: usize,
}

const COOLDOWN_MS: f64 = 2500.0;
const DECAY_MS: f64 = 12000.0;
const MOOD_FLOOR: f64 = 0.15;

/// `createDirector({ vocab, mode })` with no embedder. Its clock is `Date.now()`, read through
/// `now` exactly where the library reads it, as a replay counts the readings.
pub struct Director {
    vocab: Vocab,
    hybrid: bool,
    resolver: Resolver,
    inferrer: Inferrer,
    forms: Vec<String>,
    parser: TagParser,
    vis: Vec<u16>,
    sent_start: usize,
    reached_at: f64,
    queue: Vec<Cue>,
    mood_state: Option<(String, f64)>,
    posture_state: Option<String>,
    last_gesture: f64,
    tag_ats: Vec<usize>,
    /// The cues fired since the last `begin`: what the library hands its `fire` callback.
    pub fired: Vec<Cue>,
}

impl Director {
    pub fn new(vocab: Vocab, hybrid: bool) -> Director {
        let resolver = Resolver::new(&vocab);
        let inferrer = Inferrer::new(&vocab);
        let forms = vocab.surface_forms();
        let parser = TagParser::new(forms.clone());
        Director {
            vocab,
            hybrid,
            resolver,
            inferrer,
            forms,
            parser,
            vis: Vec::new(),
            sent_start: 0,
            reached_at: -1.0,
            queue: Vec::new(),
            mood_state: None,
            posture_state: None,
            last_gesture: f64::NEG_INFINITY,
            tag_ats: Vec::new(),
            fired: Vec::new(),
        }
    }

    pub fn vocab(&self) -> &Vocab {
        &self.vocab
    }

    /// `director.begin()`: a new reply (the mood, posture and gesture cooldown carry on).
    pub fn begin(&mut self) {
        self.tag_ats.clear();
        self.parser = TagParser::new(self.forms.clone());
        self.vis.clear();
        self.sent_start = 0;
        self.reached_at = -1.0;
        self.queue.clear();
        self.fired.clear();
    }

    fn mood_at(&self, t: f64) -> Option<(String, f64)> {
        let (name, since) = self.mood_state.as_ref()?;
        let w = math::exp(-(t - since) / DECAY_MS);
        (w >= MOOD_FLOOR).then(|| (name.clone(), w))
    }

    fn fire(&mut self, c: Cue, now: &mut dyn FnMut() -> f64) {
        let t = now();
        let suppressed = match c.kind {
            Kind::Mood => {
                let repeat = self.mood_at(t).is_some_and(|(n, _)| n == c.name);
                if !repeat {
                    self.mood_state = Some((c.name.clone(), t));
                }
                repeat
            }
            Kind::Gesture => {
                let cooling = t - self.last_gesture < COOLDOWN_MS;
                if !cooling {
                    self.last_gesture = t;
                }
                cooling
            }
            Kind::Posture => {
                let repeat = self.posture_state.as_deref() == Some(c.name.as_str());
                if !repeat {
                    self.posture_state = Some(c.name.clone());
                }
                repeat
            }
        };
        if !suppressed {
            self.fired.push(c);
        }
    }

    fn place(&mut self, c: Cue, now: &mut dyn FnMut() -> f64) {
        if c.at as f64 <= self.reached_at {
            self.fire(c, now);
        } else {
            self.queue.push(c);
        }
    }

    /// `partsOf`: a tag's acts, each with the kind it names, if any.
    fn parts_of(tag: &Tag) -> Vec<(Option<Kind>, String)> {
        let keyed = match tag.key {
            "mood" => Some(Kind::Mood),
            "gesture" => Some(Kind::Gesture),
            "posture" => Some(Kind::Posture),
            _ => None,
        };
        let body = if tag.key == "cue" {
            let open_close = regex!("^[[*({【「（](.*)[\\])}*】」）]$", "s");
            let raw = units(js_trim(&tag.raw));
            open_close.exec(&raw).and_then(|m| m.group(&raw, 1)).unwrap_or_else(|| tag.value.clone())
        } else {
            tag.value.clone()
        };
        let body = js_trim(&body);
        let prefixed = regex!("^(mood|gesture|posture|act)\\s*[:=]\\s*(.+)$", "i");
        regex!("[,;/]|\\band\\b", "")
            .split(body, None)
            .into_iter()
            .flatten()
            .map(|s| js_trim(&s).to_owned())
            .filter(|s| !s.is_empty())
            .map(|s| {
                let u = units(&s);
                if let Some(m) = prefixed.exec(&u) {
                    let k = to_lower(&m.group(&u, 1).unwrap_or_default());
                    let kind = match k.as_str() {
                        "mood" => Some(Kind::Mood),
                        "gesture" => Some(Kind::Gesture),
                        "posture" => Some(Kind::Posture),
                        _ => None,
                    };
                    return (kind, m.group(&u, 2).unwrap_or_default());
                }
                (keyed, s)
            })
            .collect()
    }

    fn cues_of_tags(&mut self, tags: &[Tag], now: &mut dyn FnMut() -> f64) -> Vec<Cue> {
        let mut out = Vec::new();
        for tag in tags {
            for (kind, text) in Self::parts_of(tag) {
                if let Some((k, name)) = self.resolver.resolve(&self.vocab, &text, kind) {
                    let c = Cue { kind: k, name, at: tag.at };
                    out.push(c.clone());
                    self.place(c, now);
                }
            }
        }
        out
    }

    /// `sentences`: in hybrid mode, an act found in the words of each finished sentence no tag
    /// is in.
    fn sentences(&mut self, last: bool, now: &mut dyn FnMut() -> f64) -> Vec<Cue> {
        if !self.hybrid {
            return Vec::new();
        }
        let re = regex!("[.?!\\n]+(?=\\s|$)", "g");
        let mut out = Vec::new();
        let mut last_index = self.sent_start;
        loop {
            let len = self.vis.len();
            let end = match re.exec_at(&self.vis, last_index) {
                Some(m) if m.end < len || last => m.end,
                _ if last && self.sent_start < len => len,
                _ => break,
            };
            let s = from_units(&self.vis[self.sent_start..end]);
            let start = self.sent_start + (jsstr::len(&s) - jsstr::len(jsstr::trim_start(&s)));
            let from = self.sent_start;
            let tagged = self.tag_ats.iter().any(|&a| a >= from && a <= end);
            self.sent_start = end;
            last_index = end;
            if !tagged
                && !js_trim(&s).is_empty()
                && let Some((kind, name)) = self.inferrer.keyword(&s)
            {
                let c = Cue { kind, name, at: start };
                out.push(c.clone());
                self.place(c, now);
            }
            if end >= len {
                break;
            }
        }
        out
    }

    fn take(
        &mut self,
        (text, tags): (Vec<u16>, Vec<Tag>),
        last: bool,
        now: &mut dyn FnMut() -> f64,
    ) -> (Vec<u16>, Vec<Cue>) {
        self.vis.extend_from_slice(&text);
        self.tag_ats.extend(tags.iter().map(|t| t.at));
        let mut cues = self.cues_of_tags(&tags, now);
        cues.extend(self.sentences(last, now));
        (text, cues)
    }

    /// `director.feed(chunk)`: the visible text it gave, and the cues placed in it.
    pub fn feed(&mut self, chunk: &[u16], now: &mut dyn FnMut() -> f64) -> (Vec<u16>, Vec<Cue>) {
        let r = self.parser.feed(chunk);
        self.take(r, false, now)
    }

    /// `director.finish()`.
    pub fn finish(&mut self, now: &mut dyn FnMut() -> f64) -> (Vec<u16>, Vec<Cue>) {
        let r = self.parser.end();
        self.take(r, true, now)
    }

    /// `director.reached(offset)`: the voice has got this far; the cues up to it fire.
    pub fn reached(&mut self, offset: f64, now: &mut dyn FnMut() -> f64) {
        self.reached_at = self.reached_at.max(offset);
        let mut due: Vec<Cue> = Vec::new();
        self.queue.retain(|c| {
            let is_due = c.at as f64 <= offset;
            if is_due {
                due.push(c.clone());
            }
            !is_due
        });
        due.sort_by_key(|c| c.at);
        for c in due {
            self.fire(c, now);
        }
    }

    /// `director.mood()`: the mood now and its weight, until it fades below the floor.
    pub fn mood(&self, now: &mut dyn FnMut() -> f64) -> Option<(String, f64)> {
        self.mood_at(now())
    }

    /// `director.posture()`.
    pub fn posture(&self) -> Option<&str> {
        self.posture_state.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(xs: &[&str]) -> Vec<String> {
        xs.iter().map(|x| (*x).to_owned()).collect()
    }

    #[test]
    fn tags_come_out_of_the_text_and_fire_when_reached() {
        let v = build_vocabulary(&s(&["happy", "sad"]), &s(&["wave"]), &[]);
        let mut d = Director::new(v, false);
        let mut t = 1000.0;
        let mut now = || {
            t += 1.0;
            t
        };
        let (text, cues) = d.feed(&units("[happy] Hello! *waves* there"), &mut now);
        let (rest, more) = d.finish(&mut now);
        let mut all = text;
        all.extend(rest);
        assert_eq!(from_units(&all), "Hello! there");
        let cues: Vec<_> = cues.into_iter().chain(more).map(|c| (c.kind, c.name, c.at)).collect();
        assert_eq!(cues, vec![(Kind::Mood, "happy".into(), 0), (Kind::Gesture, "wave".into(), 7)]);
        d.reached(0.0, &mut now);
        assert_eq!(d.fired.len(), 1);
        d.reached(7.0, &mut now);
        assert_eq!(d.fired.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["happy", "wave"]);
    }

    #[test]
    fn clips_bind_to_their_kinds() {
        let b = bind_acts(&s(&["happy"]), &s(&["Waving", "Sitting Idle", "Walk Forward", "HipHopDance"]));
        assert_eq!(b.gestures, ["wave", "jump"]); // "hop" is a jump word, and comes first
        assert_eq!(b.postures, ["sit"]);
        assert_eq!(b.clips("wave"), Some(vec!["Waving"]));
    }

    #[test]
    fn stems_as_the_library() {
        assert_eq!(stem("waving"), "wav");
        assert_eq!(stem("waves"), "wav");
        assert_eq!(stem("nodded"), "nod");
        assert_eq!(forms("nodding"), ["nodding", "nodd", "nodde", "nod"]);
    }
}
