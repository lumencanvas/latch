//! A page as Chrome's `DOMParser` builds it (`parseFromString(html, 'text/html')`): html5ever's
//! tree builder, which is the HTML standard's, with the document's settings in Chrome:
//!
//! - scripting off, so `<noscript>` is read as markup;
//! - a template's contents kept out of the tree, as the DOM keeps them (selectors and
//!   `textContent` don't reach them);
//! - no form association by the parser: Chrome skips it in a document with no frame, so a control's
//!   form is its `form` attribute's or its nearest form ancestor ([`Dom::form_owner`]).

use std::borrow::Cow;
use std::cell::{Cell, OnceCell, RefCell};
use std::marker::PhantomData;

use html5ever::interface::{ElemName, ElementFlags, NodeOrText, QuirksMode, TreeSink};
use html5ever::tendril::{StrTendril, TendrilSink};
use html5ever::tree_builder::TreeBuilderOpts;
use html5ever::{Attribute, LocalName, Namespace, ParseOpts, QualName, ns, parse_document};

/// A node's index in [`Dom::nodes`].
pub type Id = usize;

/// The document node's id.
pub const DOCUMENT: Id = 0;

pub enum Data {
    Document,
    /// A template's contents: a fragment outside the tree.
    Fragment,
    /// A doctype, comment or processing instruction: in the tree, but never matched and no text.
    Other,
    Text(String),
    Element(Element),
}

pub struct Element {
    pub name: QualName,
    pub attrs: Vec<Attribute>,
    template: Option<Id>,
    annotation_xml_integration_point: bool,
}

pub struct Node {
    pub parent: Option<Id>,
    pub prev: Option<Id>,
    pub next: Option<Id>,
    pub first: Option<Id>,
    pub last: Option<Id>,
    pub data: Data,
}

pub struct Dom {
    pub nodes: Vec<Node>,
    pub quirks: QuirksMode,
    elements: OnceCell<Vec<Id>>,
    /// The page's `<meta http-equiv="content-language">` language (`state::language`).
    pub(crate) content_language: OnceCell<String>,
}

/// Read `html` as `DOMParser` does.
pub fn parse(html: &str) -> Dom {
    let opts = ParseOpts {
        tree_builder: TreeBuilderOpts { scripting_enabled: false, ..TreeBuilderOpts::default() },
        ..ParseOpts::default()
    };
    parse_document(Sink::new(), opts).one(StrTendril::from(html))
}

impl Dom {
    pub fn element(&self, id: Id) -> Option<&Element> {
        match &self.nodes[id].data {
            Data::Element(e) => Some(e),
            _ => None,
        }
    }

    /// The children of `id`, in order.
    pub fn children(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        std::iter::successors(self.nodes[id].first, |&c| self.nodes[c].next)
    }

    /// The element children of `id`, in order.
    pub fn element_children(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        self.children(id).filter(|&c| self.element(c).is_some())
    }

    /// The elements under `root`, in tree order (what `querySelectorAll` walks).
    pub fn descendant_elements(&self, root: Id) -> Vec<Id> {
        let mut out = Vec::new();
        let mut stack: Vec<Id> = self.children(root).collect();
        stack.reverse();
        while let Some(id) = stack.pop() {
            if self.element(id).is_some() {
                out.push(id);
            }
            let at = stack.len();
            stack.extend(self.children(id));
            stack[at..].reverse();
        }
        out
    }

    /// Every element in tree order.
    pub fn elements(&self) -> &[Id] {
        self.elements.get_or_init(|| self.descendant_elements(DOCUMENT))
    }

    /// A text node's text.
    pub fn text_content_of_text(&self, id: Id) -> Option<&str> {
        match &self.nodes[id].data {
            Data::Text(t) => Some(t),
            _ => None,
        }
    }

    /// The parent of `id` when it's an element.
    pub fn parent_element(&self, id: Id) -> Option<Id> {
        self.nodes[id].parent.filter(|&p| self.element(p).is_some())
    }

    /// `id` and its ancestor elements, nearest first.
    pub fn ancestors_or_self(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        std::iter::successors(Some(id), |&e| self.parent_element(e))
    }

    /// `textContent`: the text under `id`, in tree order.
    pub fn text_content(&self, id: Id) -> String {
        let mut out = String::new();
        self.for_each_text(id, &mut |t| out.push_str(t));
        out
    }

    fn for_each_text(&self, id: Id, f: &mut impl FnMut(&str)) {
        for c in self.children(id) {
            match &self.nodes[c].data {
                Data::Text(t) => f(t),
                Data::Element(_) => self.for_each_text(c, f),
                _ => {}
            }
        }
    }

    /// Whether `id` is an element in the HTML namespace.
    pub fn is_html_element(&self, id: Id) -> bool {
        self.element(id).is_some_and(|e| e.name.ns == ns!(html))
    }

    /// Whether `id` is an HTML element named `local`.
    pub fn is_html(&self, id: Id, local: &str) -> bool {
        self.element(id).is_some_and(|e| e.name.ns == ns!(html) && &*e.name.local == local)
    }

    /// Whether `id` is an HTML element with one of these names.
    pub fn is_html_any(&self, id: Id, locals: &[&str]) -> bool {
        self.element(id).is_some_and(|e| e.name.ns == ns!(html) && locals.contains(&&*e.name.local))
    }

    /// An attribute in no namespace, by its local name (HTML's own attributes).
    pub fn attr(&self, id: Id, local: &str) -> Option<&str> {
        let e = self.element(id)?;
        e.attrs.iter().find(|a| a.name.ns == ns!() && &*a.name.local == local).map(|a| &*a.value)
    }

    /// `getAttribute(name)`: the first attribute whose qualified name is `name`, lowercased first
    /// on an HTML element.
    pub fn get_attribute(&self, id: Id, name: &str) -> Option<&str> {
        let e = self.element(id)?;
        let name: Cow<str> =
            if e.name.ns == ns!(html) { Cow::Owned(name.to_ascii_lowercase()) } else { Cow::Borrowed(name) };
        e.attrs
            .iter()
            .find(|a| match &a.name.prefix {
                Some(p) => name.split_once(':').is_some_and(|(np, nl)| np == &**p && nl == &*a.name.local),
                None => *a.name.local == *name,
            })
            .map(|a| &*a.value)
    }

    /// The first element in tree order whose `id` is `value` (`getElementById`).
    pub fn element_by_id(&self, value: &str) -> Option<Id> {
        if value.is_empty() {
            return None;
        }
        self.elements().iter().copied().find(|&e| self.attr(e, "id") == Some(value))
    }

    /// A form control's form: its `form` attribute's form when it has one (none when that names
    /// no form), else its nearest form ancestor.
    pub fn form_owner(&self, id: Id) -> Option<Id> {
        if self.is_html_any(id, &["button", "fieldset", "input", "object", "output", "select", "textarea"])
            && let Some(f) = self.attr(id, "form")
        {
            return self.element_by_id(f).filter(|&e| self.is_html(e, "form"));
        }
        self.parent_element(id).into_iter().flat_map(|p| self.ancestors_or_self(p)).find(|&e| self.is_html(e, "form"))
    }
}

/// The tree builder's side: nodes in a `Vec`, linked by index.
struct Sink {
    nodes: RefCell<Vec<Node>>,
    quirks: Cell<QuirksMode>,
}

/// An element's name, as the tree builder asks for it.
#[derive(Debug)]
struct Name<'a> {
    ns: Namespace,
    local: LocalName,
    _of: PhantomData<&'a ()>,
}

impl ElemName for Name<'_> {
    fn ns(&self) -> &Namespace {
        &self.ns
    }

    fn local_name(&self) -> &LocalName {
        &self.local
    }
}

impl Sink {
    fn new() -> Sink {
        let sink = Sink { nodes: RefCell::new(Vec::new()), quirks: Cell::new(QuirksMode::NoQuirks) };
        sink.push(Data::Document);
        sink
    }

    fn push(&self, data: Data) -> Id {
        let mut nodes = self.nodes.borrow_mut();
        nodes.push(Node { parent: None, prev: None, next: None, first: None, last: None, data });
        nodes.len() - 1
    }

    fn detach(&self, id: Id) {
        let mut n = self.nodes.borrow_mut();
        let Some(parent) = n[id].parent.take() else { return };
        let (prev, next) = (n[id].prev.take(), n[id].next.take());
        match prev {
            Some(p) => n[p].next = next,
            None => n[parent].first = next,
        }
        match next {
            Some(x) => n[x].prev = prev,
            None => n[parent].last = prev,
        }
    }

    /// Put `child` (detached) under `parent`, before `before` or last.
    fn insert(&self, parent: Id, child: Id, before: Option<Id>) {
        self.detach(child);
        let mut n = self.nodes.borrow_mut();
        n[child].parent = Some(parent);
        let prev = match before {
            Some(b) => n[b].prev,
            None => n[parent].last,
        };
        n[child].prev = prev;
        n[child].next = before;
        match prev {
            Some(p) => n[p].next = Some(child),
            None => n[parent].first = Some(child),
        }
        match before {
            Some(b) => n[b].prev = Some(child),
            None => n[parent].last = Some(child),
        }
    }

    /// Add text under `parent` before `before` (or last), joining a text node already there.
    fn insert_text(&self, parent: Id, text: &str, before: Option<Id>) {
        let prev = {
            let n = self.nodes.borrow();
            match before {
                Some(b) => n[b].prev,
                None => n[parent].last,
            }
        };
        if let Some(p) = prev
            && let Data::Text(t) = &mut self.nodes.borrow_mut()[p].data
        {
            t.push_str(text);
            return;
        }
        let id = self.push(Data::Text(text.to_owned()));
        self.insert(parent, id, before);
    }
}

impl TreeSink for Sink {
    type Handle = Id;
    type Output = Dom;
    type ElemName<'a> = Name<'a>;

    fn finish(self) -> Dom {
        Dom {
            nodes: self.nodes.into_inner(),
            quirks: self.quirks.get(),
            elements: OnceCell::new(),
            content_language: OnceCell::new(),
        }
    }

    fn parse_error(&self, _msg: Cow<'static, str>) {}

    fn get_document(&self) -> Id {
        DOCUMENT
    }

    fn elem_name<'a>(&'a self, target: &'a Id) -> Name<'a> {
        let n = self.nodes.borrow();
        let Data::Element(e) = &n[*target].data else { panic!("the tree builder asked a non-element's name") };
        Name { ns: e.name.ns.clone(), local: e.name.local.clone(), _of: PhantomData }
    }

    fn create_element(&self, name: QualName, attrs: Vec<Attribute>, flags: ElementFlags) -> Id {
        let template = flags.template.then(|| self.push(Data::Fragment));
        self.push(Data::Element(Element {
            name,
            attrs,
            template,
            annotation_xml_integration_point: flags.mathml_annotation_xml_integration_point,
        }))
    }

    fn create_comment(&self, _text: StrTendril) -> Id {
        self.push(Data::Other)
    }

    fn create_pi(&self, _target: StrTendril, _data: StrTendril) -> Id {
        self.push(Data::Other)
    }

    fn append(&self, parent: &Id, child: NodeOrText<Id>) {
        match child {
            NodeOrText::AppendNode(c) => self.insert(*parent, c, None),
            NodeOrText::AppendText(t) => self.insert_text(*parent, &t, None),
        }
    }

    fn append_based_on_parent_node(&self, element: &Id, prev_element: &Id, child: NodeOrText<Id>) {
        if self.nodes.borrow()[*element].parent.is_some() {
            self.append_before_sibling(element, child);
        } else {
            self.append(prev_element, child);
        }
    }

    fn append_doctype_to_document(&self, _name: StrTendril, _public_id: StrTendril, _system_id: StrTendril) {
        let id = self.push(Data::Other);
        self.insert(DOCUMENT, id, None);
    }

    fn get_template_contents(&self, target: &Id) -> Id {
        match &self.nodes.borrow()[*target].data {
            Data::Element(Element { template: Some(t), .. }) => *t,
            _ => panic!("the tree builder asked a non-template's contents"),
        }
    }

    fn same_node(&self, x: &Id, y: &Id) -> bool {
        x == y
    }

    fn set_quirks_mode(&self, mode: QuirksMode) {
        self.quirks.set(mode);
    }

    fn append_before_sibling(&self, sibling: &Id, new_node: NodeOrText<Id>) {
        let Some(parent) = self.nodes.borrow()[*sibling].parent else { return };
        match new_node {
            NodeOrText::AppendNode(c) => self.insert(parent, c, Some(*sibling)),
            NodeOrText::AppendText(t) => self.insert_text(parent, &t, Some(*sibling)),
        }
    }

    fn add_attrs_if_missing(&self, target: &Id, attrs: Vec<Attribute>) {
        if let Data::Element(e) = &mut self.nodes.borrow_mut()[*target].data {
            for a in attrs {
                if !e.attrs.iter().any(|b| b.name == a.name) {
                    e.attrs.push(a);
                }
            }
        }
    }

    fn remove_from_parent(&self, target: &Id) {
        self.detach(*target);
    }

    fn reparent_children(&self, node: &Id, new_parent: &Id) {
        loop {
            let first = self.nodes.borrow()[*node].first;
            let Some(c) = first else { break };
            self.insert(*new_parent, c, None);
        }
    }

    fn is_mathml_annotation_xml_integration_point(&self, handle: &Id) -> bool {
        matches!(&self.nodes.borrow()[*handle].data, Data::Element(e) if e.annotation_xml_integration_point)
    }
}
