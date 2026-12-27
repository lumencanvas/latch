//! Character Chat (registry/characters/character-chat: node.ts and logic.ts): a conversation with
//! a persona from a Character Card (V1 to V3, JSON, PNG or CHARX), read by his `character` crate,
//! the Rust the app's wasm core is built from. The card's persona and lorebook make the system
//! prompt; replies run on the LLM node's engines ([`super::engines`]).
//!
//! Remember is the host's ([`MemoryHost`]): a page keeps each character's memory in IndexedDB. Where
//! there is none (natively, so far), the node says so and chats without it.

use super::engines::{ChatRequest, Engine, engine_of, engine_state, start_on_engine};
use super::lore::{self, Entry, active_lore, fill_macros};
use super::runs::{ChatRuns, GenState, Status};
use super::webllm::WebLlm;
use latch_core::host::MemoryHost;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::jsstr::{from_units, len, relative_index, units};
use latch_value::number::{js_max, js_min, js_trim, number_to_string, to_number};
use latch_value::regexp::RegExp;
use latch_value::{Map, Value};

/// How much of the conversation is sent, at most: the newest turns that fit.
const HISTORY_CHARS: f64 = 8000.0;
/// How much lorebook text comes in when the book sets no token budget.
const LORE_CHARS: f64 = 2000.0;
/// How many turns back the lorebook looks for its keys when the book doesn't say.
const LORE_DEPTH: f64 = 4.0;
/// The largest card file read.
const MAX_CARD_BYTES: usize = 20 * 1024 * 1024;
/// Times a too-long request is sent again with half the history sent, before only the last
/// message goes.
const MAX_SHORTEN: u32 = 3;
/// The main instruction; a card's own system prompt replaces it, and can include it as
/// {{original}}.
const DEFAULT_MAIN: &str = "Write {{char}}'s next reply in a chat with {{user}}. Stay in character.";
/// Characters per token, on the low side for English (about 4), so an estimate errs toward less
/// history.
const CHARS_PER_TOKEN: f64 = 3.5;
/// Tokens a chat template adds around the messages.
const TEMPLATE_TOKENS: f64 = 64.0;
/// Shown while Remember can't keep or recall.
const MEMORY_BUSY: &str =
    "Remember is paused: this character's memory is open in another tab. Close it there, then send again.";
/// Remember on, where the host keeps no memories.
pub const NO_MEMORY: &str = "Remember isn't available natively yet: the character chats without it";

/// `looksLikeUrl`: `/^(https?:|blob:|data:|\/)/`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `tooLong(error)`: an engine's "the input doesn't fit".
fn too_long(error: &str) -> bool {
    RegExp::new(
        "input is too (large|long)|prompt is too long|too many tokens|context (length|window)|maximum context|available context",
        "i",
    )
    .expect("a valid pattern")
    .test(error)
}

/// `CardText`.
struct CardText {
    name: String,
    description: String,
    personality: String,
    scenario: String,
    first_mes: String,
    mes_example: String,
    system_prompt: String,
    post_history_instructions: String,
}

struct Book {
    entries: Vec<Entry>,
    scan_depth: Value,
    token_budget: Value,
}

struct Card {
    text: CardText,
    book: Option<Book>,
}

/// `str(v)`: a string, else `''`.
fn str_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::Str(s)) => s.clone(),
        _ => String::new(),
    }
}

/// `strs(v)`: the strings of an array, else none.
fn strs(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(a)) => {
            a.iter().filter_map(|x| if let Value::Str(s) = x { Some(s.clone()) } else { None }).collect()
        }
        _ => Vec::new(),
    }
}

fn card_text(data: &Map) -> CardText {
    let f = |k: &str| str_of(data.get(k));
    let name = js_trim(&f("name")).to_owned();
    CardText {
        name: if name.is_empty() { "Character".into() } else { name },
        description: f("description"),
        personality: f("personality"),
        scenario: f("scenario"),
        first_mes: f("first_mes"),
        mes_example: f("mes_example"),
        system_prompt: f("system_prompt"),
        post_history_instructions: f("post_history_instructions"),
    }
}

/// `cleanBook(book)`: only text keys and content, as the library's matcher needs them.
fn clean_book(book: Option<&Value>) -> Option<Book> {
    let Some(Value::Object(book)) = book else { return None };
    let Some(Value::Array(entries)) = book.get("entries") else { return None };
    let entries = entries
        .iter()
        .filter_map(|e| {
            // `e && typeof e === 'object'`: an array is one too, with none of an entry's fields.
            let rest = match e {
                Value::Object(m) => (**m).clone(),
                Value::Array(_) | Value::Bytes(_) | Value::F32(_) => Map::new(),
                _ => return None,
            };
            Some(Entry {
                keys: strs(rest.get("keys")),
                secondary_keys: strs(rest.get("secondary_keys")),
                content: str_of(rest.get("content")),
                rest,
            })
        })
        .collect();
    let field = |k: &str| book.get(k).cloned().unwrap_or(Value::Undefined);
    Some(Book { entries, scan_depth: field("scan_depth"), token_budget: field("token_budget") })
}

/// `systemPrompt(card, { lore, greeting, actions })`, macros left for the caller.
fn system_prompt(card: &CardText, lore: &[String], greeting: &str, actions: &str) -> String {
    let own = js_trim(&card.system_prompt);
    let mut parts = vec![if own.is_empty() {
        DEFAULT_MAIN.to_owned()
    } else {
        RegExp::new(r"\{\{\s*original\s*\}\}", "gi").expect("a valid pattern").replace(own, DEFAULT_MAIN)
    }];
    let t = |s: &str| js_trim(s).to_owned();
    if !t(&card.description).is_empty() {
        parts.push(t(&card.description));
    }
    if !t(&card.personality).is_empty() {
        parts.push(format!("{{{{char}}}}'s personality: {}", t(&card.personality)));
    }
    if !t(&card.scenario).is_empty() {
        parts.push(format!("Scenario: {}", t(&card.scenario)));
    }
    let lore: Vec<String> = lore.iter().map(|l| t(l)).filter(|l| !l.is_empty()).collect();
    if !lore.is_empty() {
        parts.push(lore.join("\n"));
    }
    let examples = t(&RegExp::new("<START>", "gi").expect("a valid pattern").replace(&card.mes_example, ""));
    if !examples.is_empty() {
        parts.push(format!("How {{{{char}}}} talks:\n{examples}"));
    }
    // Some chat templates won't start with the character's turn, so its opening line is told here.
    if !t(greeting).is_empty() {
        parts.push(format!("{{{{char}}}} opened the conversation with: {}", t(greeting)));
    }
    if !t(&card.post_history_instructions).is_empty() {
        parts.push(t(&card.post_history_instructions));
    }
    if !t(actions).is_empty() {
        parts.push(t(actions));
    }
    parts.join("\n\n")
}

#[derive(Clone, Copy, PartialEq)]
enum Role {
    User,
    Assistant,
}

impl Role {
    fn name(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Assistant => "assistant",
        }
    }
}

#[derive(Clone)]
struct Turn {
    role: Role,
    content: String,
    /// What was sent for it, when that differs: with what the character remembered under it.
    sent: Option<String>,
}

impl Turn {
    fn new(role: Role, content: String) -> Turn {
        Turn { role, content, sent: None }
    }

    /// `sent ?? content`.
    fn as_sent(&self) -> &str {
        self.sent.as_deref().unwrap_or(&self.content)
    }
}

/// `turnsToSend(history, budget)`: the newest turns that fit in `budget` characters (the last
/// always goes), starting with the person's, with same-side turns joined.
fn turns_to_send(history: &[Turn], budget: f64) -> Vec<Turn> {
    let mut kept: Vec<Turn> = Vec::new();
    let mut used = 0.0;
    for t in history.iter().rev() {
        let n = len(t.as_sent()) as f64;
        if !kept.is_empty() && used + n > budget {
            break;
        }
        kept.insert(0, Turn::new(t.role, t.as_sent().to_owned()));
        used += n;
    }
    while kept.first().is_some_and(|t| t.role != Role::User) {
        kept.remove(0);
    }
    let mut out: Vec<Turn> = Vec::new();
    for t in kept {
        match out.last_mut() {
            Some(last) if last.role == t.role => last.content = format!("{}\n\n{}", last.content, t.content),
            _ => out.push(t),
        }
    }
    out
}

/// `estimateTokens(text)`: tokens in it, on the high side.
fn estimate_tokens(text: &str) -> f64 {
    let all = len(text) as f64;
    let other = units(text).iter().filter(|u| **u > 127).count() as f64;
    ((all - other) / CHARS_PER_TOKEN + other).ceil()
}

/// `historyRoom(context, system, maxTokens)`: the characters of the conversation that fit in a model
/// of `context` tokens after the system prompt and room for the reply.
fn history_room(context: f64, system: &str, max_tokens: f64) -> f64 {
    let tokens = context - max_tokens - estimate_tokens(system) - TEMPLATE_TOKENS;
    js_max(0.0, js_min(HISTORY_CHARS, (tokens * CHARS_PER_TOKEN).floor()))
}

/// `loreScanText(history, depth)`: the last turns, the new message among them.
fn lore_scan_text(history: &[Turn], depth: f64) -> String {
    // `history.slice(-Math.max(1, depth))`.
    let m = if depth.is_nan() { f64::NAN } else { depth.max(1.0) };
    let from = relative_index(-m, history.len());
    history[from..].iter().map(|t| t.content.as_str()).collect::<Vec<_>>().join("\n")
}

/// `cleanReply(text, name, user)`: without the name in front and a turn written for the person.
fn clean_reply(text: &str, name: &str, user: &str) -> String {
    let mut t = text.to_owned();
    let name = js_trim(name);
    if !name.is_empty() {
        t = RegExp::new(&format!(r"^\s*{}\s*:\s*", lore::escape(name)), "i").expect("an escaped name").replace(&t, "");
    }
    let mut them: Vec<String> = Vec::new();
    for s in [js_trim(user), "User"] {
        let e = lore::escape(s);
        if !s.is_empty() && !them.contains(&e) {
            them.push(e);
        }
    }
    let u = units(&t);
    let re = RegExp::new(&format!(r"\n\s*(?:{})\s*:", them.join("|")), "i").expect("escaped names");
    let cut = re.exec(&u).map_or(u.len(), |m| m.start);
    js_trim(&from_units(&u[..cut])).to_owned()
}

/// `fetch(url)`: no init.
fn request(url: String) -> Request {
    Request { url, method: Value::Undefined, headers: Value::Undefined, body: None, timeout: Value::Undefined }
}

/// A card load in flight (`load`), with the name it fills the greeting with.
enum Load {
    /// `await assetStorageManager.getAssetUrl(source)`.
    Asking(Ticket),
    /// `await fetch(url)`, then the bytes read.
    Fetching(Ticket),
}

/// The request being answered, to send again with less history.
struct Ask {
    system: String,
    max_tokens: f64,
    temperature: f64,
    model: String,
}

#[derive(Default)]
pub struct CharacterChat {
    started: bool,
    source: String,
    load: Option<(Load, String)>,
    loading: bool,
    error: String,
    card: Option<Card>,
    /// The name the greeting and prompt were filled with.
    user: String,
    greeting: String,
    history: Vec<Turn>,
    /// A reply is being written for the last turn.
    pending: bool,
    reply: String,
    announce: bool,
    run_error: String,
    /// How much of the conversation is sent: halved when the model says it's too long.
    budget: f64,
    request: Option<Ask>,
    shortened: u32,
    /// What the last send carried: its turns' characters, and those before the last message.
    sent: (f64, f64),
    /// A generation this run started on this GPU, as the starting executor reads it: its WebGPU
    /// check comes back only after the executor returns.
    started_now: Option<GenState>,
    /// The node's id, for letting go of what it holds.
    node: String,
    /// The host has this character's memory open for the node.
    holding: bool,
    /// What the person said for the reply being written.
    said: String,
    /// What it remembers for the request is being looked up; the request goes once that's here.
    recalling: Option<Ticket>,
    recall_landed: bool,
    recalled: Vec<String>,
}

/// The host's memories, where it keeps any.
fn memories<'c>(ctx: &'c mut Ctx<'_>) -> Option<&'c mut dyn MemoryHost> {
    ctx.net()?.memory_host()
}

impl CharacterChat {
    /// `restart(st, user)`: the greeting, filled with today's names, is the reply again.
    fn restart(&mut self, ctx: &mut Ctx<'_>, user: &str) {
        self.history.clear();
        self.pending = false;
        self.request = None;
        self.drop_recall(ctx);
        self.recalled.clear();
        self.run_error.clear();
        self.user = user.to_owned();
        self.greeting = match &self.card {
            Some(c) => js_trim(&fill_macros(&c.text.first_mes, &c.text.name, user)).to_owned(),
            None => String::new(),
        };
        self.reply = self.greeting.clone();
        self.announce = !self.greeting.is_empty();
    }

    /// A recall under way isn't waited for any more.
    fn drop_recall(&mut self, ctx: &mut Ctx<'_>) {
        self.recall_landed = false;
        if let Some(ticket) = self.recalling.take()
            && let Some(m) = memories(ctx)
        {
            m.unrecall(ticket);
        }
    }

    /// What the character remembers, if that's here by now: it goes under the message, and the request
    /// can go.
    fn land_recall(&mut self, ctx: &mut Ctx<'_>) {
        let Some(ticket) = self.recalling else { return };
        let Some(answer) = memories(ctx).and_then(|m| m.recalled(ticket)) else { return };
        self.recalling = None;
        self.recall_landed = true;
        let Some(r) = answer else { return };
        if let Some(turn) = self.history.last_mut() {
            turn.sent = Some(r.sent);
        }
        self.recalled = r.lines;
        if let Some(request) = &mut self.request {
            request.system = format!("{}\n\n{}", request.system, r.note);
        }
    }

    /// This character's memory, per node and card, open while Remember is on and the node is in a flow.
    /// Whether Remember is wanted.
    fn hold_memory(&mut self, ctx: &mut Ctx<'_>) -> bool {
        let forget = ctx.trig("forget");
        let remember = matches!(ctx.control("remember"), Value::Bool(true));
        let place = ctx.place();
        let of = self.card.as_ref().map(|c| c.text.name.as_str()).zip(place);
        let node = ctx.node_id;
        if let Some(m) = memories(ctx) {
            if forget && let Some((character, place)) = of {
                m.forget(node, place, character);
            }
            match of.filter(|_| remember) {
                Some((character, place)) => {
                    m.hold(node, place, character);
                    self.holding = true;
                }
                None if self.holding => {
                    m.let_go(node);
                    self.holding = false;
                }
                None => {}
            }
        }
        if forget {
            self.recalled.clear();
        }
        remember && of.is_some()
    }

    /// The load's next steps, as its awaits would have taken it before the frame: an asset's
    /// fetch already answered goes on at once, as its `await`s run one after another.
    fn pump(&mut self, ctx: &mut Ctx<'_>) {
        let Some((mut step, user)) = self.load.take() else { return };
        let Some(net) = ctx.net() else {
            self.load = Some((step, user));
            return;
        };
        if let Load::Asking(t) = step {
            match net.asset_answer(t) {
                None => {
                    self.load = Some((Load::Asking(t), user));
                    return;
                }
                Some(Some(url)) if !url.is_empty() => step = Load::Fetching(net.fetch(request(url))),
                Some(_) => {
                    self.loaded(ctx, Err("the file isn't in this browser's library".into()), &user);
                    return;
                }
            }
        }
        let result: Result<Vec<u8>, String> = match step {
            Load::Asking(_) => unreachable!("answered above"),
            Load::Fetching(t) => match net.fetched(t) {
                None => {
                    self.load = Some((Load::Fetching(t), user));
                    return;
                }
                Some(Fetched::Response { status, body, .. }) => {
                    if !(200.0..=299.0).contains(&status) {
                        Err(format!("HTTP {}", number_to_string(status)))
                    } else if body.len() > MAX_CARD_BYTES {
                        Err(format!(
                            "it is over {} MB, more than the {} MB a card can be",
                            body.len() / 1048576,
                            MAX_CARD_BYTES / 1048576
                        ))
                    } else {
                        Ok(body)
                    }
                }
                Some(Fetched::Failed(e)) => Err(e),
                // No timeout is given.
                Some(Fetched::TimedOut) => Err("timed out".into()),
            },
        };
        self.loaded(ctx, result, &user);
    }

    /// The card's bytes, or why there are none: the card, read, or the error it shows.
    fn loaded(&mut self, ctx: &mut Ctx<'_>, result: Result<Vec<u8>, String>, user: &str) {
        let card = result.and_then(|bytes| {
            // `core.upgrade(core.read(bytes).card)`.
            let json = hackbuild_character::ops::upgrade(&bytes)?;
            latch_value::json::parse(&String::from_utf8_lossy(&json))
        });
        self.loading = false;
        match card {
            Ok(card) => {
                let data = match &card {
                    Value::Object(c) => match c.get("data") {
                        Some(Value::Object(d)) => (**d).clone(),
                        _ => Map::new(),
                    },
                    _ => Map::new(),
                };
                self.card = Some(Card { text: card_text(&data), book: clean_book(data.get("character_book")) });
                self.restart(ctx, user);
            }
            Err(e) => self.error = format!("Couldn't read the character card: {e}"),
        }
    }

    fn stop_run(ctx: &mut Ctx<'_>) {
        let node = ctx.node_id;
        let (service, net, _) = ctx.shared_net::<WebLlm>();
        service.interrupt(node, net);
        let (runs, net, _) = ctx.shared_net::<ChatRuns>();
        if let Some(net) = net {
            runs.stop(node, net);
        }
    }

    fn state(&self, ctx: &mut Ctx<'_>, engine: Engine) -> GenState {
        match engine {
            Engine::Gpu if self.started_now.is_some() => self.started_now.clone().unwrap(),
            Engine::Gpu => {
                let node = ctx.node_id;
                let (service, net, _) = ctx.shared_net::<WebLlm>();
                service.state(node, net)
            }
            _ => engine_state(ctx, engine),
        }
    }

    /// `ask(budget)`: the conversation for the request in hand, as much as the budget allows.
    fn ask(&mut self, ctx: &mut Ctx<'_>, engine: Engine, budget: Option<f64>) {
        let Some(r) = &self.request else { return };
        let Some(last) = self.history.last().filter(|t| t.role == Role::User) else { return };
        // On this GPU the context is known: the card and room for the reply come first.
        let context = match engine {
            Engine::Gpu => ctx.net().and_then(|n| n.gpu_llm_context(&r.model)),
            _ => None,
        };
        let room = context.map_or(HISTORY_CHARS, |c| history_room(c, &r.system, r.max_tokens));
        let turns = turns_to_send(&self.history, js_min(budget.unwrap_or(self.budget), room));
        let chars: f64 = turns.iter().map(|t| len(&t.content) as f64).sum();
        self.sent = (chars, chars - len(last.as_sent()) as f64);
        let message = |role: &str, content: &str| {
            let mut m = Map::new();
            m.insert("role".into(), Value::from(role));
            m.insert("content".into(), Value::from(content));
            Value::object(m)
        };
        let mut messages = vec![message("system", &r.system)];
        messages.extend(turns.iter().map(|t| message(t.role.name(), &t.content)));
        if engine == Engine::Gpu {
            let mut request = Map::new();
            request.insert("model".into(), Value::from(r.model.as_str()));
            request.insert("prompt".into(), Value::from(last.content.as_str()));
            request.insert("messages".into(), Value::array(messages));
            request.insert("maxTokens".into(), Value::Num(r.max_tokens));
            request.insert("temperature".into(), Value::Num(r.temperature));
            let node = ctx.node_id;
            let (service, net, _) = ctx.shared_net::<WebLlm>();
            self.started_now = Some(service.start(node, net, &Value::object(request)));
            self.pending = true;
            return;
        }
        let req = ChatRequest {
            prompt: last.content.clone(),
            system: None,
            max_tokens: r.max_tokens,
            temperature: Value::Num(r.temperature),
            schema: None,
            image: Value::Undefined,
            messages: Some(messages),
        };
        match start_on_engine(ctx, engine, req) {
            Some(why) => {
                self.history.pop();
                self.run_error = why;
            }
            None => self.pending = true,
        }
    }

    /// `settle()`: the reply being written ends, kept in the conversation. Whether Done fires.
    fn settle(&mut self, ctx: &mut Ctx<'_>, engine: Engine) -> bool {
        if !self.pending {
            return false;
        }
        let s = self.state(ctx, engine);
        match s.status {
            Status::Done => {
                let text = match &self.card {
                    Some(c) => clean_reply(&s.text, &c.text.name, &self.user),
                    None => js_trim(&s.text).to_owned(),
                };
                self.pending = false;
                self.shortened = 0;
                if !text.is_empty() {
                    self.history.push(Turn::new(Role::Assistant, text.clone()));
                    if self.holding && !self.said.is_empty() {
                        let node = ctx.node_id;
                        if let Some(m) = memories(ctx) {
                            m.keep(node, &self.said, &text);
                        }
                    }
                    self.reply = text;
                    return true;
                }
            }
            Status::Error | Status::Unsupported => {
                self.pending = false;
                let why = s.error.unwrap_or_else(|| "The reply failed".into());
                // The conversation doesn't fit the model: sent again with half of what went, a
                // few times, then only the last message.
                if self.request.is_some() && too_long(&why) && self.sent.1 > 0.0 {
                    self.shortened += 1;
                    if self.shortened <= MAX_SHORTEN {
                        self.budget = (self.sent.0 / 2.0).floor();
                        self.ask(ctx, engine, None);
                    } else {
                        self.ask(ctx, engine, Some(0.0));
                    }
                } else {
                    self.shortened = 0;
                    self.run_error = if too_long(&why) {
                        format!(
                            "{why} The character's card with only your last message is too long for this model: shorten the card, its lorebook or your message, lower Max Tokens, or use an engine with a longer context."
                        )
                    } else {
                        why
                    };
                }
            }
            _ => {}
        }
        false
    }
}

impl Node for CharacterChat {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let engine = engine_of(ctx);
        self.started_now = None;
        let user = match js_trim(&ctx.str("user", "User")) {
            "" => "User".to_owned(),
            u => u.to_owned(),
        };
        let asset = match ctx.control("file") {
            Value::Str(s) => s.clone(),
            _ => String::new(),
        };
        let source = match js_trim(&ctx.str("url", "")) {
            "" => asset,
            u => u.to_owned(),
        };
        if !self.started {
            self.started = true;
            self.node = ctx.node_id.to_owned();
            self.user = user.clone();
            self.budget = HISTORY_CHARS;
        }
        self.pump(ctx);
        self.land_recall(ctx);
        if source != self.source {
            Self::stop_run(ctx);
            self.source = source.clone();
            self.card = None;
            self.load = None;
            self.loading = false;
            self.error.clear();
            self.budget = HISTORY_CHARS;
            self.restart(ctx, &user);
            if !source.is_empty() {
                self.loading = true;
                if let Some(net) = ctx.net() {
                    let step = if looks_like_url(&source) {
                        Load::Fetching(net.fetch(request(source.clone())))
                    } else {
                        Load::Asking(net.asset_ask(&source))
                    };
                    self.load = Some((step, user.clone()));
                }
            }
        }

        let remember = self.hold_memory(ctx);

        let mut done = std::mem::take(&mut self.announce);
        if ctx.trig("reset") {
            Self::stop_run(ctx);
            self.restart(ctx, &user);
            done = std::mem::take(&mut self.announce);
        }
        if ctx.trig("stop") {
            Self::stop_run(ctx);
            self.drop_recall(ctx);
        }
        done |= self.settle(ctx, engine);

        if ctx.trig("send") {
            let message = js_trim(&ctx.str("message", "")).to_owned();
            if self.card.is_none() {
                self.run_error =
                    if self.loading { "The card is still loading" } else { "Choose a character card" }.into();
            } else if !message.is_empty() {
                if self.pending {
                    Self::stop_run(ctx);
                    done |= self.settle(ctx, engine);
                }
                self.drop_recall(ctx);
                self.history.push(Turn::new(Role::User, message.clone()));
                let card = self.card.as_ref().expect("checked above");
                let (depth, budget) = match &card.book {
                    Some(b) => (
                        if b.scan_depth.is_nullish() { LORE_DEPTH } else { to_number(&b.scan_depth) },
                        if b.token_budget.truthy() { to_number(&b.token_budget) * 4.0 } else { LORE_CHARS },
                    ),
                    None => (LORE_DEPTH, LORE_CHARS),
                };
                let lore: Vec<String> = match &card.book {
                    Some(b) => active_lore(&b.entries, &lore_scan_text(&self.history, depth), budget)
                        .into_iter()
                        .map(|e| e.content.clone())
                        .collect(),
                    None => Vec::new(),
                };
                let actions = ctx.str("actions", "");
                let system = fill_macros(
                    &system_prompt(&card.text, &lore, &self.greeting, &actions),
                    &card.text.name,
                    &self.user,
                );
                self.request = Some(Ask {
                    system,
                    max_tokens: ctx.num("maxTokens", 256.0).floor(),
                    temperature: ctx.num("temperature", 0.8),
                    model: ctx.str("model", ""),
                });
                self.shortened = 0;
                self.run_error.clear();
                self.said = message;
                // What it remembers goes under the message, and the request goes once it's found.
                let said: Vec<String> =
                    self.history.iter().filter(|t| t.role == Role::User).map(|t| t.content.clone()).collect();
                let node = ctx.node_id;
                self.recalling = memories(ctx).and_then(|m| m.recall(node, &said));
                if self.recalling.is_none() {
                    self.ask(ctx, engine, None);
                }
            }
        }
        if std::mem::take(&mut self.recall_landed) {
            self.ask(ctx, engine, None);
        }

        let s = self.state(ctx, engine);
        let writing =
            self.recalling.is_some() || (self.pending && matches!(s.status, Status::Loading | Status::Generating));
        let name = self.card.as_ref().map(|c| c.text.name.clone()).unwrap_or_default();
        let text = if self.pending { clean_reply(&s.text, &name, &self.user) } else { self.reply.clone() };
        let turn = |role: &str, content: &str| {
            let mut m = Map::new();
            m.insert("role".into(), Value::from(role));
            m.insert("content".into(), Value::from(content));
            Value::object(m)
        };
        let mut history = Vec::new();
        if !self.greeting.is_empty() {
            history.push(turn("assistant", &self.greeting));
        }
        history.extend(self.history.iter().map(|t| turn(t.role.name(), &t.content)));
        let error = [&self.error, &self.run_error].into_iter().find(|e| !e.is_empty()).map(|e| Value::from(e.as_str()));
        let error = error.unwrap_or_else(|| {
            let node = ctx.node_id;
            let why = match memories(ctx) {
                None => Some(NO_MEMORY).filter(|_| remember),
                Some(m) => Some(MEMORY_BUSY).filter(|_| self.holding && m.busy(node)),
            };
            why.map_or(Value::Null, Value::from)
        });
        Ok(outputs([
            ("reply", Value::from(self.reply.as_str())),
            ("text", Value::Str(text)),
            ("name", Value::Str(name)),
            ("generating", Value::Bool(writing)),
            ("done", Value::Num(if done { 1.0 } else { 0.0 })),
            ("history", Value::array(history)),
            ("recalled", Value::array(self.recalled.iter().map(|l| Value::from(l.as_str())).collect())),
            ("_error", error),
        ]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        net.gpu_llm_interrupt(&self.node);
        if let Some(m) = net.memory_host() {
            if let Some(ticket) = self.recalling {
                m.unrecall(ticket);
            }
            m.let_go(&self.node);
        }
        *self = CharacterChat::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CharacterChat>("character-chat")];

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(role: Role, content: &str) -> Turn {
        Turn::new(role, content.into())
    }

    #[test]
    fn sends_the_newest_turns_that_fit_from_the_person_with_sides_joined() {
        let h = [
            turn(Role::Assistant, "hi"),
            turn(Role::User, "one"),
            turn(Role::User, "two"),
            turn(Role::Assistant, "three"),
        ];
        let t = turns_to_send(&h, 100.0);
        assert_eq!(t.len(), 2);
        assert_eq!(t[0].content, "one\n\ntwo");
        assert_eq!(turns_to_send(&h, 0.0).len(), 0);
    }

    #[test]
    fn cleans_a_reply_of_its_name_and_a_turn_for_the_person() {
        assert_eq!(clean_reply("Boxy: Hi [wave]\nAnn: hello", "Boxy", "Ann"), "Hi [wave]");
        assert_eq!(clean_reply(" hello\nuser: x", "", ""), "hello");
    }

    #[test]
    fn a_cards_own_prompt_can_include_the_main_one() {
        let card = CardText {
            name: "B".into(),
            description: String::new(),
            personality: String::new(),
            scenario: String::new(),
            first_mes: String::new(),
            mes_example: "<START>\nB: hi".into(),
            system_prompt: "{{ original }} Be kind.".into(),
            post_history_instructions: String::new(),
        };
        assert_eq!(
            system_prompt(&card, &[], "", ""),
            format!("{DEFAULT_MAIN} Be kind.\n\nHow {{{{char}}}} talks:\nB: hi")
        );
    }
}
