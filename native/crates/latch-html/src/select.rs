//! `querySelectorAll` as Chrome runs it on a page `DOMParser` made: Servo's `selectors` crate
//! (Selectors Level 4's grammar and matching), told which pseudo-classes and pseudo-elements
//! Chrome accepts and what each matches in a page nothing has happened to ([`crate::state`]).
//!
//! Where Chrome's own rules differ from the crate's, Chrome's are kept here:
//!
//! - type and attribute names match an SVG or MathML element ASCII case-insensitively, as Blink
//!   compares them in an HTML document (`foreignobject` finds `foreignObject`);
//! - an attribute selector's `s` flag is not valid;
//! - `:-webkit-any()` takes compound selectors only and isn't forgiving;
//! - `:lang()` takes one identifier and matches by prefix.
//!
//! `:valid`, `:invalid`, `:in-range` and `:out-of-range` need the standard's constraint validation
//! (every input type's value parsing, `pattern` in the `v` flag); reading a selector with one
//! fails with a message saying so, rather than matching something Chrome wouldn't.

use std::cell::RefCell;
use std::fmt::{self, Write};

use cssparser::{ParseError, Parser as CssParser, ToCss, serialize_identifier};
use html5ever::interface::QuirksMode as HtmlQuirks;
use html5ever::{Namespace, ns};
use precomputed_hash::PrecomputedHash;
use selectors::attr::{
    AttrSelectorOperation, CaseSensitivity, NamespaceConstraint, ParsedAttrSelectorOperation, ParsedCaseSensitivity,
};
use selectors::bloom::BloomFilter;
use selectors::context::{
    MatchingContext, MatchingForInvalidation, MatchingMode, NeedsSelectorFlags, QuirksMode, SelectorCaches,
};
use selectors::matching::{ElementSelectorFlags, matches_selector_list};
use selectors::parser::{Component, ParseRelative, SelectorList, SelectorParseErrorKind};
use selectors::visitor::SelectorVisitor;
use selectors::{OpaqueElement, SelectorImpl};

use crate::dom::{Dom, Id};
use crate::state::{self, Dir};

/// The selector types: strings, with HTML's namespaces.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Html;

/// An identifier, attribute value or name in a selector.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Text(pub String);

impl From<&str> for Text {
    fn from(s: &str) -> Text {
        Text(s.to_owned())
    }
}

impl AsRef<str> for Text {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl ToCss for Text {
    fn to_css<W: Write>(&self, dest: &mut W) -> fmt::Result {
        serialize_identifier(&self.0, dest)
    }
}

impl PrecomputedHash for Text {
    /// FNV-1a; only the crate's Bloom filter uses it, and this module gives it none.
    fn precomputed_hash(&self) -> u32 {
        self.0.bytes().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
    }
}

impl SelectorImpl for Html {
    type ExtraMatchingData<'a> = ();
    type AttrValue = Text;
    type Identifier = Text;
    type LocalName = Text;
    type NamespaceUrl = Namespace;
    type NamespacePrefix = Text;
    type BorrowedNamespaceUrl = Namespace;
    type BorrowedLocalName = Text;
    type NonTSPseudoClass = PseudoClass;
    type PseudoElement = PseudoElement;
}

/// The pseudo-classes Chrome accepts that the crate leaves to its user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PseudoClass {
    /// One that never matches in a page nothing has happened to (`:hover`, `:focus`, `:target`,
    /// `:visited`, scrollbar parts, …), by name.
    Never(String),
    /// `:link`, `:any-link`, `:-webkit-any-link` (no link is visited).
    Link(String),
    Checked,
    Default,
    Indeterminate,
    Disabled,
    Enabled,
    Required,
    Optional,
    ReadOnly,
    ReadWrite,
    PlaceholderShown,
    Defined,
    Open,
    Lang(String),
    Dir(String),
    /// `:-webkit-any(compound, …)`.
    WebkitAny(SelectorList<Html>),
}

/// Pseudo-classes that never match in a parsed page.
const NEVER: [&str; 38] = [
    "active",
    "autofill",
    "current",
    "focus",
    "focus-visible",
    "focus-within",
    "fullscreen",
    "future",
    "hover",
    "modal",
    "past",
    "picture-in-picture",
    "popover-open",
    "target",
    "target-current",
    "user-invalid",
    "user-valid",
    "visited",
    "xr-overlay",
    "-webkit-autofill",
    "-webkit-drag",
    "-webkit-full-screen",
    "-webkit-full-page-media",
    "-webkit-full-screen-ancestor",
    "window-inactive",
    "horizontal",
    "vertical",
    "decrement",
    "increment",
    "start",
    "end",
    "double-button",
    "single-button",
    "no-button",
    "corner-present",
    "active-view-transition",
    "interest-source",
    "interest-target",
];

/// Pseudo-classes Chrome accepts whose matching isn't ported.
const UNSUPPORTED: [&str; 4] = ["valid", "invalid", "in-range", "out-of-range"];

impl selectors::parser::NonTSPseudoClass for PseudoClass {
    fn is_active_or_hover(&self) -> bool {
        matches!(self, PseudoClass::Never(n) if n == "active" || n == "hover")
    }

    fn is_user_action_state(&self) -> bool {
        matches!(self, PseudoClass::Never(n) if matches!(n.as_str(), "active" | "hover" | "focus"))
    }
}

impl ToCss for PseudoClass {
    fn to_css<W: Write>(&self, dest: &mut W) -> fmt::Result {
        let name = match self {
            PseudoClass::Never(n) | PseudoClass::Link(n) => n,
            PseudoClass::Checked => "checked",
            PseudoClass::Default => "default",
            PseudoClass::Indeterminate => "indeterminate",
            PseudoClass::Disabled => "disabled",
            PseudoClass::Enabled => "enabled",
            PseudoClass::Required => "required",
            PseudoClass::Optional => "optional",
            PseudoClass::ReadOnly => "read-only",
            PseudoClass::ReadWrite => "read-write",
            PseudoClass::PlaceholderShown => "placeholder-shown",
            PseudoClass::Defined => "defined",
            PseudoClass::Open => "open",
            PseudoClass::Lang(l) => return write!(dest, ":lang({l})"),
            PseudoClass::Dir(d) => return write!(dest, ":dir({d})"),
            PseudoClass::WebkitAny(list) => {
                dest.write_str(":-webkit-any(")?;
                list.to_css(dest)?;
                return dest.write_str(")");
            }
        };
        write!(dest, ":{name}")
    }
}

/// A pseudo-element Chrome accepts: it never matches an element, so only its name is kept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PseudoElement(String);

/// Pseudo-elements without arguments; any `-webkit-` one is accepted too.
const PSEUDO_ELEMENTS: [&str; 21] = [
    "before",
    "after",
    "marker",
    "placeholder",
    "selection",
    "first-line",
    "first-letter",
    "backdrop",
    "file-selector-button",
    "cue",
    "grammar-error",
    "spelling-error",
    "target-text",
    "search-text",
    "details-content",
    "column",
    "scroll-marker",
    "scroll-marker-group",
    "picker-icon",
    "checkmark",
    "view-transition",
];

/// Pseudo-elements with arguments.
const FUNCTIONAL_PSEUDO_ELEMENTS: [&str; 8] = [
    "cue",
    "scroll-button",
    "picker",
    "highlight",
    "view-transition-group",
    "view-transition-image-pair",
    "view-transition-old",
    "view-transition-new",
];

impl selectors::parser::PseudoElement for PseudoElement {}

impl ToCss for PseudoElement {
    fn to_css<W: Write>(&self, dest: &mut W) -> fmt::Result {
        write!(dest, "::{}", self.0)
    }
}

/// The parser's settings, and the first unsupported pseudo-class it met.
#[derive(Default)]
struct Parser {
    unsupported: RefCell<Option<String>>,
}

type Error = ParseError<SelectorParseErrorKind>;

fn invalid<T>() -> Result<T, Error> {
    Err(ParseError::custom(SelectorParseErrorKind::UnsupportedPseudoClassOrElement))
}

impl<'i> selectors::parser::Parser<'i> for Parser {
    type Impl = Html;
    type Error = SelectorParseErrorKind;

    fn parse_slotted(&self) -> bool {
        true
    }

    fn parse_part(&self) -> bool {
        true
    }

    fn parse_nth_child_of(&self) -> bool {
        true
    }

    fn parse_is_and_where(&self) -> bool {
        true
    }

    fn parse_has(&self) -> bool {
        true
    }

    fn parse_host(&self) -> bool {
        true
    }

    fn allow_forgiving_selectors(&self) -> bool {
        true
    }

    fn parse_non_ts_pseudo_class(&self, name: &str) -> Result<PseudoClass, Error> {
        let name = name.to_ascii_lowercase();
        Ok(match name.as_str() {
            "link" | "any-link" | "-webkit-any-link" => PseudoClass::Link(name),
            "checked" => PseudoClass::Checked,
            "default" => PseudoClass::Default,
            "indeterminate" => PseudoClass::Indeterminate,
            "disabled" => PseudoClass::Disabled,
            "enabled" => PseudoClass::Enabled,
            "required" => PseudoClass::Required,
            "optional" => PseudoClass::Optional,
            "read-only" => PseudoClass::ReadOnly,
            "read-write" => PseudoClass::ReadWrite,
            "placeholder-shown" => PseudoClass::PlaceholderShown,
            "defined" => PseudoClass::Defined,
            "open" => PseudoClass::Open,
            n if NEVER.contains(&n) => PseudoClass::Never(name),
            n if UNSUPPORTED.contains(&n) => {
                self.unsupported.borrow_mut().get_or_insert(name.clone());
                PseudoClass::Never(name)
            }
            _ => return invalid(),
        })
    }

    fn parse_non_ts_functional_pseudo_class(
        &self,
        name: &str,
        p: &mut CssParser<'i>,
        _after_part: bool,
    ) -> Result<PseudoClass, Error> {
        let name = name.to_ascii_lowercase();
        let pc = match name.as_str() {
            "lang" => PseudoClass::Lang(p.expect_ident()?.to_string()),
            "dir" => PseudoClass::Dir(p.expect_ident()?.to_ascii_lowercase()),
            "state" => {
                p.expect_ident()?;
                PseudoClass::Never(name)
            }
            "host-context" => {
                SelectorList::parse(self, p, ParseRelative::No)?;
                PseudoClass::Never(name)
            }
            "active-view-transition-type" => {
                p.parse_comma_separated(|p| p.expect_ident().map(|_| ()).map_err(Into::into))?;
                PseudoClass::Never(name)
            }
            "-webkit-any" => {
                let list = SelectorList::parse(self, p, ParseRelative::No)?;
                let compound = |s: &selectors::parser::Selector<Html>| {
                    !s.iter_raw_match_order().any(|c| matches!(c, Component::Combinator(_)))
                };
                if !list.slice().iter().all(compound) {
                    return invalid();
                }
                PseudoClass::WebkitAny(list)
            }
            _ => return invalid(),
        };
        p.expect_exhausted()?;
        Ok(pc)
    }

    fn parse_pseudo_element(&self, name: &str) -> Result<PseudoElement, Error> {
        let name = name.to_ascii_lowercase();
        if PSEUDO_ELEMENTS.contains(&name.as_str()) || (name.starts_with("-webkit-") && name.len() > 8) {
            return Ok(PseudoElement(name));
        }
        invalid()
    }

    fn parse_functional_pseudo_element(&self, name: &str, p: &mut CssParser<'i>) -> Result<PseudoElement, Error> {
        let name = name.to_ascii_lowercase();
        if !FUNCTIONAL_PSEUDO_ELEMENTS.contains(&name.as_str()) {
            return invalid();
        }
        // Their arguments only choose which part they'd be; none matches an element.
        while p.next_including_whitespace_and_comments().is_ok() {}
        Ok(PseudoElement(name))
    }
}

/// Finds an attribute selector with the `s` flag, which Chrome doesn't accept.
struct CaseFlag(bool);

impl SelectorVisitor for CaseFlag {
    type Impl = Html;

    fn visit_simple_selector(&mut self, c: &Component<Html>) -> bool {
        let s = ParsedCaseSensitivity::ExplicitCaseSensitive;
        self.0 |= match c {
            Component::AttributeInNoNamespace { case_sensitivity, .. } => *case_sensitivity == s,
            Component::AttributeOther(o) => {
                matches!(&o.operation, ParsedAttrSelectorOperation::WithValue { case_sensitivity, .. } if *case_sensitivity == s)
            }
            _ => false,
        };
        true
    }
}

/// Read a selector list as `querySelectorAll` does; an invalid one gets `selectHtml`'s message.
pub fn parse(selector: &str) -> Result<SelectorList<Html>, String> {
    let invalid = || format!("'{selector}' isn't a valid CSS selector");
    let parser = Parser::default();
    let mut p = CssParser::new(selector);
    let list = p.parse_entirely(|p| SelectorList::parse(&parser, p, ParseRelative::No)).map_err(|_| invalid())?;
    let mut flag = CaseFlag(false);
    for s in list.slice() {
        s.visit(&mut flag);
    }
    if flag.0 {
        return Err(invalid());
    }
    if let Some(name) = parser.unsupported.into_inner() {
        return Err(format!("':{name}' can't be matched outside the browser"));
    }
    Ok(list)
}

/// The elements of `dom` that `list` matches, in tree order.
pub fn select(dom: &Dom, list: &SelectorList<Html>) -> Vec<Id> {
    let mut caches = SelectorCaches::default();
    let quirks = match dom.quirks {
        HtmlQuirks::Quirks => QuirksMode::Quirks,
        HtmlQuirks::LimitedQuirks => QuirksMode::LimitedQuirks,
        HtmlQuirks::NoQuirks => QuirksMode::NoQuirks,
    };
    let mut cx = MatchingContext::new(
        MatchingMode::Normal,
        None,
        &mut caches,
        quirks,
        NeedsSelectorFlags::No,
        MatchingForInvalidation::No,
    );
    dom.elements().iter().copied().filter(|&id| matches_selector_list(list, El { dom, id }, &mut cx)).collect()
}

/// An element, as the crate matches it.
#[derive(Clone, Copy)]
struct El<'a> {
    dom: &'a Dom,
    id: Id,
}

impl fmt::Debug for El<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let e = self.dom.element(self.id).expect("an element");
        write!(f, "<{} #{}>", &*e.name.local, self.id)
    }
}

impl El<'_> {
    fn element(&self) -> &crate::dom::Element {
        self.dom.element(self.id).expect("an element")
    }

    fn html(&self) -> bool {
        self.element().name.ns == ns!(html)
    }

    fn at(&self, id: Option<Id>) -> Option<Self> {
        id.map(|id| El { dom: self.dom, id })
    }

    fn sibling(&self, next: bool) -> Option<Self> {
        let n = &self.dom.nodes;
        let mut at = if next { n[self.id].next } else { n[self.id].prev };
        while let Some(i) = at {
            if self.dom.element(i).is_some() {
                return self.at(Some(i));
            }
            at = if next { n[i].next } else { n[i].prev };
        }
        None
    }

    /// Blink's name comparison: exact on an HTML element (the crate passes the lowercased name),
    /// ASCII case-insensitive on others.
    fn name_is(&self, have: &str, want: &str) -> bool {
        if self.html() { have == want } else { have.eq_ignore_ascii_case(want) }
    }
}

impl selectors::Element for El<'_> {
    type Impl = Html;

    fn opaque(&self) -> OpaqueElement {
        OpaqueElement::new(&self.dom.nodes[self.id])
    }

    fn parent_element(&self) -> Option<Self> {
        self.at(self.dom.parent_element(self.id))
    }

    fn parent_node_is_shadow_root(&self) -> bool {
        false
    }

    fn containing_shadow_host(&self) -> Option<Self> {
        None
    }

    fn is_pseudo_element(&self) -> bool {
        false
    }

    fn prev_sibling_element(&self) -> Option<Self> {
        self.sibling(false)
    }

    fn next_sibling_element(&self) -> Option<Self> {
        self.sibling(true)
    }

    fn first_element_child(&self) -> Option<Self> {
        self.at(self.dom.element_children(self.id).next())
    }

    fn is_html_element_in_html_document(&self) -> bool {
        self.html()
    }

    fn has_local_name(&self, name: &Text) -> bool {
        self.name_is(&self.element().name.local, &name.0)
    }

    fn has_namespace(&self, ns: &Namespace) -> bool {
        self.element().name.ns == *ns
    }

    fn is_same_type(&self, other: &Self) -> bool {
        let (a, b) = (&self.element().name, &other.element().name);
        a.local == b.local && a.ns == b.ns
    }

    fn attr_matches(
        &self,
        ns: &NamespaceConstraint<&Namespace>,
        local_name: &Text,
        operation: &AttrSelectorOperation<&Text>,
    ) -> bool {
        self.element().attrs.iter().any(|a| {
            let in_ns = match ns {
                NamespaceConstraint::Any => true,
                NamespaceConstraint::Specific(n) => a.name.ns == **n,
            };
            in_ns && self.name_is(&a.name.local, &local_name.0) && operation.eval_str(&a.value)
        })
    }

    fn match_non_ts_pseudo_class(&self, pc: &PseudoClass, cx: &mut MatchingContext<Html>) -> bool {
        let (dom, id) = (self.dom, self.id);
        match pc {
            PseudoClass::Never(_) => false,
            PseudoClass::Link(_) => state::link(dom, id),
            PseudoClass::Checked => state::checked(dom, id),
            PseudoClass::Default => state::default(dom, id),
            PseudoClass::Indeterminate => state::indeterminate(dom, id),
            PseudoClass::Disabled => state::disabled(dom, id) == Some(true),
            PseudoClass::Enabled => state::disabled(dom, id) == Some(false),
            PseudoClass::Required => state::required(dom, id) == Some(true),
            PseudoClass::Optional => state::required(dom, id) == Some(false),
            PseudoClass::ReadOnly => self.html() && !state::read_write(dom, id),
            PseudoClass::ReadWrite => state::read_write(dom, id),
            PseudoClass::PlaceholderShown => state::placeholder_shown(dom, id),
            PseudoClass::Defined => state::defined(dom, id),
            PseudoClass::Open => state::open(dom, id),
            PseudoClass::Lang(range) => state::lang_matches(state::language(dom, id), range),
            PseudoClass::Dir(d) => match d.as_str() {
                "ltr" => state::direction(dom, id) == Dir::Ltr,
                "rtl" => state::direction(dom, id) == Dir::Rtl,
                _ => false,
            },
            PseudoClass::WebkitAny(list) => matches_selector_list(list, *self, cx),
        }
    }

    fn match_pseudo_element(&self, _pe: &PseudoElement, _cx: &mut MatchingContext<Html>) -> bool {
        false
    }

    fn apply_selector_flags(&self, _flags: ElementSelectorFlags) {}

    fn is_link(&self) -> bool {
        state::link(self.dom, self.id)
    }

    fn is_html_slot_element(&self) -> bool {
        self.dom.is_html(self.id, "slot")
    }

    fn has_id(&self, id: &Text, case_sensitivity: CaseSensitivity) -> bool {
        self.dom
            .attr(self.id, "id")
            .is_some_and(|v| !v.is_empty() && case_sensitivity.eq(v.as_bytes(), id.0.as_bytes()))
    }

    fn has_class(&self, name: &Text, case_sensitivity: CaseSensitivity) -> bool {
        self.dom.attr(self.id, "class").is_some_and(|v| {
            v.split(['\t', '\n', '\x0C', '\r', ' '])
                .any(|c| !c.is_empty() && case_sensitivity.eq(c.as_bytes(), name.0.as_bytes()))
        })
    }

    fn has_custom_state(&self, _name: &Text) -> bool {
        false
    }

    fn imported_part(&self, _name: &Text) -> Option<Text> {
        None
    }

    fn is_part(&self, _name: &Text) -> bool {
        false
    }

    fn is_empty(&self) -> bool {
        self.dom.children(self.id).all(|c| match self.dom.text_content_of_text(c) {
            Some(t) => t.is_empty(),
            None => self.dom.element(c).is_none(),
        })
    }

    fn is_root(&self) -> bool {
        state::root(self.dom, self.id)
    }

    fn add_element_unique_hashes(&self, _filter: &mut BloomFilter) -> bool {
        false
    }
}
