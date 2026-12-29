//! Agent (registry/ai/agent/node.ts): a model works on the flow the node sits in, toward a goal. The
//! node keeps what it must be told and when it may start; the run is the host's ([`AgentHost`]), which
//! has the flow, the tools that read and change it, and the person each change is asked of.
//!
//! What keeps a flow that edits itself safe holds here as in the app: one that came from a file is off
//! until a person enables it, and a goal that came in on a wire is shown to them first (`confirm`).
//! A host without a person to ask runs none.

use latch_core::host::{AgentAsk, AgentBrain, AgentNews};
use latch_core::net::{Net, Ticket};
use latch_core::registry::Ported;
use latch_core::trust::CODE_DISABLED_KEY;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, js_trim, to_js_string};

use super::engines::no_endpoint_message;

/// A run started by a wire (not the Run button) waits this long after the last run ended.
const WIRED_RUN_GAP_MS: f64 = 10_000.0;
const SWITCHED_OFF: &str =
    "Switched off: this Agent came from a file or from another agent. Read its Goal, and edit it to switch it on";
/// Run, where the host has no editor.
pub const NO_EDITOR: &str = "The Agent works in LATCH's editor: there is no one here to ask before it changes the flow";

pub struct Agent {
    /// The run under way.
    run: Option<Ticket>,
    /// When the last one ended (`performance.now()`).
    ended_at: f64,
    said: String,
    steps: Vec<Value>,
    status: String,
    /// The run finished since the last frame: Done pulses once.
    finished: bool,
}

impl Default for Agent {
    fn default() -> Self {
        Agent {
            run: None,
            ended_at: f64::NEG_INFINITY,
            said: String::new(),
            steps: Vec::new(),
            status: "Press Run".into(),
            finished: false,
        }
    }
}

impl Agent {
    fn stop(&mut self, net: Option<&mut dyn Net>) {
        let Some(run) = self.run.take() else { return };
        if let Some(agents) = net.and_then(|n| n.agent_host()) {
            agents.stop(run);
        }
        self.status = "Stopped".into();
    }

    fn take_news(&mut self, net: Option<&mut dyn Net>) {
        let Some(run) = self.run else { return };
        let Some(agents) = net.and_then(|n| n.agent_host()) else { return };
        for news in agents.news(run) {
            match news {
                AgentNews::Status(status) => self.status = status,
                AgentNews::Said(said) => self.said = said,
                AgentNews::Step(step) => self.steps.push(step),
                AgentNews::Ended { how, at } => {
                    self.run = None;
                    self.status = how;
                    self.ended_at = at;
                    self.finished = true;
                }
            }
        }
    }

    fn start(&mut self, ctx: &mut Ctx<'_>, goal: &str, confirm: bool) {
        self.said.clear();
        self.steps.clear();
        self.status = if confirm { "Waiting for you to allow this goal" } else { "Thinking…" }.into();
        let brain = if !matches!(ctx.control("engine"), Value::Str(s) if s == "endpoint") {
            AgentBrain::BuiltIn
        } else if ctx.connection_from("endpoint", Some("ai-endpoint")).is_some()
            && let Value::Str(id) = ctx.read("endpoint")
        {
            AgentBrain::Endpoint(id)
        } else {
            AgentBrain::Missing(no_endpoint_message(ctx))
        };
        let ask = AgentAsk {
            owner: ctx.node_id,
            goal,
            confirm,
            may_edit: matches!(ctx.control("may"), Value::Str(s) if s == "ask"),
            calls: js_round(ctx.num("calls", 6.0)).clamp(1.0, 20.0),
            brain,
        };
        match ctx.net().and_then(|n| n.agent_host()) {
            Some(agents) => self.run = Some(agents.start(&ask)),
            None => {
                self.status = NO_EDITOR.into();
                self.finished = true;
            }
        }
    }
}

impl Node for Agent {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        self.take_news(ctx.net());
        if ctx.controls.contains_key(CODE_DISABLED_KEY) {
            // Imported from a file (or given a goal by another agent): never run until a person enables it.
            self.stop(ctx.net());
            return Ok(outputs([
                ("say", Value::from("")),
                ("done", Value::Bool(false)),
                ("busy", Value::Bool(false)),
                ("steps", Value::array(Vec::new())),
                ("status", Value::from(SWITCHED_OFF)),
            ]));
        }

        if ctx.trig("stop") {
            self.stop(ctx.net());
        }
        // The button is the person's own act; a wire into Run (a loop from Done, a metronome) is not.
        let pressed = ctx.take_press("run");
        let wired = ctx.trig("run");
        if pressed || wired {
            let wired_goal = match ctx.input("goal") {
                Value::Str(s) => js_trim(s),
                _ => "",
            };
            let typed = match ctx.control("goal") {
                v if v.is_nullish() => String::new(),
                v => to_js_string(v),
            };
            let typed = js_trim(&typed);
            let goal = if wired_goal.is_empty() { typed } else { wired_goal };
            if self.run.is_some() {
                self.status = "Already working: Stop it first".into();
            } else if goal.is_empty() {
                self.status = "Write a Goal first".into();
            } else if !pressed && ctx.performance_now() - self.ended_at < WIRED_RUN_GAP_MS {
                self.status = "Waiting: a wired Run starts at most 10 s after the last run ended".into();
            } else {
                self.start(ctx, goal, !wired_goal.is_empty() && wired_goal != typed);
            }
        }

        Ok(outputs([
            ("say", Value::from(js_trim(&self.said))),
            ("done", Value::Bool(std::mem::take(&mut self.finished))),
            ("busy", Value::Bool(self.run.is_some())),
            ("steps", Value::array(self.steps.clone())),
            ("status", Value::from(self.status.as_str())),
        ]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.stop(Some(net));
        *self = Agent::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Agent>("agent")];
