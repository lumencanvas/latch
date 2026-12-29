//! Agent nodes' runs, scripted (tests/helpers/fakeAgents.ts): a start and a stop are logged, and a run's
//! news is what the recording says came.

use super::net::RecordedNet;
use latch_core::host::{AgentAsk, AgentBrain, AgentHost, AgentNews};
use latch_core::net::Ticket;
use latch_value::tagged::decode;
use latch_value::{Map, Value};
use serde_json::Value as J;

#[derive(Default)]
pub struct ReplayAgents {
    /// Each run's news not taken yet; `None`: it was stopped.
    runs: Vec<Option<Vec<AgentNews>>>,
}

impl ReplayAgents {
    /// The event `{ agent: n, news }`.
    pub fn news_of(&mut self, n: usize, news: &J) {
        let text = |k: &str| news[k].as_str().map(str::to_owned);
        let news = if let Some(status) = text("status") {
            AgentNews::Status(status)
        } else if let Some(said) = text("said") {
            AgentNews::Said(said)
        } else if let Some(how) = text("ended") {
            AgentNews::Ended { how, at: news["at"].as_f64().expect("when it ended") }
        } else {
            AgentNews::Step(decode(&news["step"]).expect("a step"))
        };
        if let Some(run) = self.runs.get_mut(n).unwrap_or_else(|| panic!("no agent run {n}")) {
            run.push(news);
        }
    }

    /// A run's number, and the call as it's logged.
    fn started(&mut self, ask: &AgentAsk<'_>) -> (Ticket, Value) {
        let n = self.runs.len();
        self.runs.push(Some(Vec::new()));
        let of = |k: &str, v: &str| Value::object(Map::from_iter([(k.to_owned(), Value::from(v))]));
        let brain = match ask.brain {
            AgentBrain::BuiltIn => Value::from("chrome"),
            AgentBrain::Endpoint(id) => of("endpoint", id),
            AgentBrain::Missing(why) => of("missing", why),
        };
        let asked = Map::from_iter(
            [
                ("owner", Value::from(ask.owner)),
                ("goal", Value::from(ask.goal)),
                ("confirm", Value::Bool(ask.confirm)),
                ("mayEdit", Value::Bool(ask.may_edit)),
                ("calls", Value::Num(ask.calls)),
                ("brain", brain),
            ]
            .map(|(k, v)| (k.to_owned(), v)),
        );
        (n as Ticket, Value::array(vec!["agentStart".into(), Value::object(asked), Value::Num(n as f64)]))
    }
}

impl AgentHost for RecordedNet {
    fn start(&mut self, ask: &AgentAsk<'_>) -> Ticket {
        let (run, call) = self.agents.started(ask);
        self.calls.push(call);
        run
    }

    fn news(&mut self, run: Ticket) -> Vec<AgentNews> {
        self.agents.runs[run as usize].as_mut().map(std::mem::take).unwrap_or_default()
    }

    fn stop(&mut self, run: Ticket) {
        self.agents.runs[run as usize] = None;
        self.calls.push(Value::array(vec!["agentStop".into(), Value::Num(run as f64)]));
    }
}
