//! Djot → HTML for text regions. Documents are untrusted input, so raw HTML
//! passthrough is dropped and only http(s)/mailto/fragment links survive.

use std::borrow::Cow;

use jotdown::{AttributeKind, Attributes, Container, Event};

/// What every Djot parse of a text region goes through first: legacy colours get their quotes
/// ([`quote_colors_at`]) and an escape right after a closing backtick is made to hold
/// ([`protect_escapes`]).
pub(crate) fn quote_colors(src: &str) -> Cow<'_, str> {
    prepare(src, &mut Vec::new())
}

/// [`quote_colors`], noting where each added byte landed in the result, so that offsets
/// into it can be mapped back to the source.
fn prepare<'a>(src: &'a str, added: &mut Vec<usize>) -> Cow<'a, str> {
    let quoted = quote_colors_at(src, added);
    let at: Vec<(usize, &str)> = escapes_after_verbatim(&quoted).into_iter().map(|p| (p, "{}")).collect();
    let escaped = insert_all(quoted, &at, added);
    // right after inline math or code, a backtick would lengthen its closing fence: an empty
    // attribute list ends it first
    let fields: Vec<(usize, &str)> = fields_in_djot(&escaped)
        .into_iter()
        .flat_map(|(from, to)| {
            let open = if escaped[..from].ends_with('`') { "{}`" } else { "`" };
            [(from, open), (to, FIELD_CLOSE)]
        })
        .collect();
    insert_all(escaped, &fields, added)
}

/// `text` with `inserts` (at byte offsets into it, in order) put in, noting in `added` where
/// each inserted byte landed; the offsets noted earlier move right past what went in before them.
fn insert_all<'a>(text: Cow<'a, str>, inserts: &[(usize, &str)], added: &mut Vec<usize>) -> Cow<'a, str> {
    if inserts.is_empty() {
        return text;
    }
    let mut out = String::with_capacity(text.len() + inserts.iter().map(|(_, s)| s.len()).sum::<usize>());
    let mut from = 0;
    let earlier = added.len();
    for &(p, s) in inserts {
        let Some(head) = text.get(from..p) else { continue };
        out.push_str(head);
        added.extend(out.len()..out.len() + s.len());
        out.push_str(s);
        from = p;
    }
    out.push_str(text.get(from..).unwrap_or_default());
    let shift = |q: &mut usize| {
        *q += inserts.iter().take_while(|(p, _)| *p <= *q).map(|(_, s)| s.len()).sum::<usize>();
    };
    added[..earlier].iter_mut().for_each(shift);
    added.sort_unstable();
    Cow::Owned(out)
}

/// What closes a result field once it is protected: the field becomes a raw inline of this
/// format (`` `{= M_Ed}`{=qfield} ``), so Djot reads none of its characters as markup.
const FIELD_CLOSE: &str = "`{=qfield}";
pub(crate) const FIELD_FORMAT: &str = "qfield";

/// Result fields (`{= M}`, `{= M in kN*m}`) in plain text, as byte ranges: `{=`, then anything
/// but braces, backticks, backslashes and line breaks, then `}`. Not an escaped brace (`\{=`)
/// nor Djot's highlight (`{=text=}`); in Djot, a raw inline's format (`` `x`{=html} ``) is
/// left out by [`fields_in_djot`]. `app/src/fields.ts` (`fieldSpans`) reads them alike.
pub fn field_spans(s: &str) -> Vec<(usize, usize)> {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(off) = s.get(i..).and_then(|r| r.find("{=")) {
        let start = i + off;
        i = start + 2;
        let backslashes = bytes[..start].iter().rev().take_while(|&&b| b == b'\\').count();
        if backslashes % 2 == 1 {
            continue;
        }
        let rest = &s[start + 2..];
        let Some(stop) = rest.find(['{', '}', '`', '\\', '\n', '\r']) else { continue };
        if !rest[stop..].starts_with('}') {
            continue;
        }
        let inner = rest[..stop].trim();
        if inner.is_empty() || inner.ends_with('=') {
            continue;
        }
        let end = start + 2 + stop + 1;
        out.push((start, end));
        i = end;
    }
    out
}

/// [`field_spans`] in Djot: those outside code, math and raw content.
pub(crate) fn fields_in_djot(src: &str) -> Vec<(usize, usize)> {
    let spans = field_spans(src);
    if spans.is_empty() {
        return spans;
    }
    let mut verbatim: Vec<(usize, usize)> = Vec::new();
    let mut open: Option<usize> = None;
    for (e, range) in jotdown::Parser::new(src).into_offset_iter() {
        match e {
            Event::Start(
                Container::Verbatim
                | Container::Math { .. }
                | Container::RawInline { .. }
                | Container::CodeBlock { .. }
                | Container::RawBlock { .. },
                _,
            ) => open = open.or(Some(range.start)),
            Event::End(
                Container::Verbatim
                | Container::Math { .. }
                | Container::RawInline { .. }
                | Container::CodeBlock { .. }
                | Container::RawBlock { .. },
            ) => {
                if let Some(from) = open.take() {
                    verbatim.push((from, range.end));
                }
            }
            _ => {}
        }
    }
    spans.into_iter().filter(|&(a, b)| !verbatim.iter().any(|&(x, y)| a < y && x < b)).collect()
}

/// A result field (`{= M}`, `{= M in kN*m}`): the value the variable has at the end of the
/// document, shown as its own result shows it, or in the unit given.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResultField {
    /// The field as typed, braces included.
    pub source: String,
    /// The variable's name; `None` when the field isn't a name with an optional unit.
    pub name: Option<String>,
    pub unit: Option<String>,
}

impl ResultField {
    /// A field from its text as typed (`{= M in kN*m}`).
    pub fn read(source: &str) -> Self {
        let inner = source.trim_start_matches("{=").trim_end_matches('}').trim();
        let mut words = inner.splitn(2, char::is_whitespace);
        let name = words.next().unwrap_or_default().to_string();
        let rest = words.next().unwrap_or_default().trim_start();
        let (name, unit) = if rest.is_empty() {
            (Some(name), None)
        } else {
            match rest.strip_prefix("in").filter(|u| u.starts_with(char::is_whitespace)) {
                Some(u) if !u.trim().is_empty() => (Some(name), Some(u.trim().to_string())),
                _ => (None, None),
            }
        };
        let name = name.filter(|n| matches!(quire_ast::parse(n), Ok(quire_ast::Expr::Ident(_))));
        ResultField { source: source.to_string(), name, unit }
    }
}

/// The result fields of a text region, in reading order: they are evaluated at the end of the
/// document as `<region id>:v<n>`.
pub fn result_fields(src: &str) -> Vec<ResultField> {
    let mut out = Vec::new();
    let mut current: Option<String> = None;
    for e in jotdown::Parser::new(&quote_colors(src)) {
        match e {
            Event::Start(Container::RawInline { format }, _) if format == FIELD_FORMAT => {
                current = Some(String::new())
            }
            Event::End(Container::RawInline { format }) if format == FIELD_FORMAT => {
                out.extend(current.take().map(|s| ResultField::read(&s)))
            }
            Event::Str(s) => {
                if let Some(c) = current.as_mut() {
                    c.push_str(&s);
                }
            }
            _ => {}
        }
    }
    out
}

/// Where a `\` escape directly follows the closing backtick of inline math or a code span.
///
/// jotdown 0.10 reads such an escape as plain text: after the closing backtick it peeks at the
/// next token (for a `{=format}` suffix) while its lexer still treats the input as verbatim,
/// where a backslash is not an escape. The punctuation it escapes is then taken as markup, so
/// `` $`x`\*$`y`\* `` gives emphasis between the two formulas instead of two asterisks.
/// An empty attribute list after the backtick (`` `x`{}\* ``) makes it lex the escape properly
/// and renders the same. Not reported upstream yet; drop this once a jotdown release fixes it.
fn escapes_after_verbatim(src: &str) -> Vec<usize> {
    if !src.contains("`\\") {
        return Vec::new();
    }
    let bytes = src.as_bytes();
    jotdown::Parser::new(src)
        .into_offset_iter()
        .filter(|(e, _)| matches!(e, Event::End(Container::Verbatim | Container::Math { .. })))
        .map(|(_, range)| range.end)
        .filter(|&end| {
            bytes.get(end) == Some(&b'\\')
                && bytes.get(end + 1).is_some_and(|c| c.is_ascii_whitespace() || c.is_ascii_punctuation())
        })
        .collect()
}

/// Earlier versions wrote text colours unquoted (`[x]{color=#c00}`), which Djot does not
/// accept as an attribute value; quote them so those documents keep their colours.
fn quote_colors_at<'a>(src: &'a str, added: &mut Vec<usize>) -> Cow<'a, str> {
    if !src.contains("color=#") {
        return Cow::Borrowed(src);
    }
    let mut out = String::with_capacity(src.len() + 8);
    let mut rest = src;
    while let Some(i) = rest.find("color=#") {
        // `i + 6` is the '#', an ASCII byte, so this split is always on a character boundary
        let Some((head, value)) = rest.split_at_checked(i + 6) else { break };
        let bytes = value.as_bytes();
        let hex = bytes.iter().skip(1).take_while(|b| b.is_ascii_hexdigit()).count();
        let ends = matches!(bytes.get(1 + hex), Some(b' ' | b'}'));
        out.push_str(head);
        match value.split_at_checked(1 + hex) {
            Some((color, tail)) if (3..=8).contains(&hex) && ends => {
                added.push(out.len());
                out.push('"');
                out.push_str(color);
                added.push(out.len());
                out.push('"');
                rest = tail;
            }
            _ => rest = value,
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Djot copies any `{key=value}` onto the element, so a document could add `style`, `id` or an
/// event handler. Only what the editor and the SMath importer write is kept: classes (`.center`,
/// `.underline`) and the `color`, `size` and `font` that `applyDjotAttributes` turns into styles.
fn safe_attrs(attrs: Attributes<'_>) -> Attributes<'_> {
    attrs
        .into_iter()
        .filter(|(k, _)| match k {
            AttributeKind::Class => true,
            AttributeKind::Pair { key } => matches!(key.as_ref(), "color" | "size" | "font"),
            AttributeKind::Id | AttributeKind::Comment => false,
        })
        .collect()
}

fn safe_link(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with('#')
}

/// Whether a link may be rendered as written. An email autolink (`<name@example.com>`) holds just the
/// address, and the renderer adds `mailto:` itself.
fn link_allowed(url: &str, ty: jotdown::LinkType) -> bool {
    matches!(ty, jotdown::LinkType::Email) || safe_link(url)
}

/// Inline math in a text region (`` $`expr` ``), in reading order. These are live:
/// they are evaluated with the worksheet as `<region id>:m<n>`.
pub fn inline_math(src: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current: Option<String> = None;
    for e in jotdown::Parser::new(&quote_colors(src)) {
        match e {
            Event::Start(Container::Math { .. }, _) => current = Some(String::new()),
            Event::End(Container::Math { .. }) => out.extend(current.take()),
            Event::Str(s) => {
                if let Some(c) = current.as_mut() {
                    c.push_str(&s);
                }
            }
            _ => {}
        }
    }
    out
}

/// Where each inline math of `src` is written, as byte ranges with its text as [`inline_math`]
/// gives it, in the same order; `None` for one whose source doesn't hold it exactly as it reads.
pub(crate) fn inline_math_spans(src: &str) -> Vec<Option<(std::ops::Range<usize>, String)>> {
    let mut added = Vec::new();
    let prepared = prepare(src, &mut added);
    let original = |at: usize| at - added.partition_point(|&q| q < at);
    let mut out = Vec::new();
    let mut open: Option<(usize, String)> = None;
    for (e, range) in jotdown::Parser::new(&prepared).into_offset_iter() {
        match e {
            Event::Start(Container::Math { .. }, _) => open = Some((range.end, String::new())),
            Event::End(Container::Math { .. }) => {
                if let Some((from, text)) = open.take() {
                    let at = original(from)..original(range.start);
                    out.push((src.get(at.clone()) == Some(text.as_str())).then_some((at, text)));
                }
            }
            Event::Str(s) => {
                if let Some((_, text)) = open.as_mut() {
                    text.push_str(&s);
                }
            }
            _ => {}
        }
    }
    out
}

/// `src` with the inline math that `f` rewrites replaced: `f` gets each one's index and text
/// (as [`inline_math`] gives them) and returns its new text, or `None` to keep it as written.
/// Everything else is kept byte for byte.
pub fn rewrite_inline_math(src: &str, mut f: impl FnMut(usize, &str) -> Option<String>) -> String {
    let mut out = String::with_capacity(src.len());
    let mut at = 0;
    for (i, span) in inline_math_spans(src).into_iter().enumerate() {
        let Some((written, text)) = span else { continue };
        if let Some(new) = f(i, &text) {
            out.push_str(src.get(at..written.start).unwrap_or_default());
            out.push_str(&new);
            at = written.end;
        }
    }
    out.push_str(src.get(at..).unwrap_or_default());
    out
}

pub fn render_djot(src: &str) -> String {
    render(src, None)
}

/// HTML for the rich-text editor (`app/src/richtext.ts`). Each top-level block comes in a
/// `<div data-djot="…">` that holds its exact source, blank lines after it included, so the
/// editor writes untouched blocks back byte for byte. Blocks the editor cannot represent
/// (tables, code, footnotes, attributes it does not know…) are also marked `data-keep`: the
/// editor shows them as rendered and keeps their source. Inline math keeps its source as
/// `<span class="qmath" data-expr="…">` so the editor can show and edit it.
pub fn render_djot_editable(src: &str) -> String {
    let src = without_nul(src);
    let mut added = Vec::new();
    let prepared = prepare(&src, &mut added);
    // an offset into `prepared`, in `src`: without the quotes added to legacy colours
    let original = |at: usize| at - added.partition_point(|&q| q < at);
    let blocks = top_level_blocks(&prepared);
    let mut neutral = Neutralize::new(true, false);
    let mut html = String::with_capacity(prepared.len() * 2);
    for (i, block) in blocks.iter().enumerate() {
        let from = if i == 0 { 0 } else { original(block.start) };
        let to = blocks.get(i + 1).map_or(src.len(), |next| original(next.start));
        html.push_str("<div data-djot=\"");
        push_attr(&mut html, src.get(from..to).unwrap_or_default());
        html.push_str(if editable(&block.events) { "\">" } else { "\" data-keep=\"\">" });
        let events = block.events.iter().cloned().filter_map(|e| neutral.apply(e));
        html.push_str(&jotdown::html::render_to_string(events));
        html.push_str("</div>\n");
    }
    let exprs = inline_math(&src);
    let html = replace_sentinels(&html, "", &[], &[]);
    let mut out = String::with_capacity(html.len());
    let mut rest = html.as_str();
    let marker = "<span class=\"qmath\" data-math=\":m";
    while let Some((head, after)) = rest.split_once(marker) {
        out.push_str(head);
        let end = after.find('"').unwrap_or(0);
        let n: usize = after.get(..end).and_then(|d| d.parse().ok()).unwrap_or(0);
        out.push_str("<span class=\"qmath\" data-expr=\"");
        push_attr(&mut out, exprs.get(n).map(String::as_str).unwrap_or_default());
        out.push('"');
        rest = after.get(end + 1..).unwrap_or_default();
    }
    out.push_str(rest);
    out
}

/// Escape text for a double-quoted HTML attribute. Carriage returns become references, since
/// an HTML parser would otherwise turn `\r\n` into `\n` and the source would change.
fn push_attr(out: &mut String, text: &str) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#13;"),
            c => out.push(c),
        }
    }
}

/// A top-level block of a Djot document, and where its source starts.
struct Block<'s> {
    start: usize,
    events: Vec<Event<'s>>,
}

/// The top-level blocks of a document. Sections are not blocks: a heading carries the section
/// it opens (which holds its attributes), and the rest of that section follows as blocks.
fn top_level_blocks(src: &str) -> Vec<Block<'_>> {
    let mut blocks = Vec::new();
    let mut section = None;
    let mut current: Option<Block<'_>> = None;
    let mut depth = 0usize;
    for (e, range) in jotdown::Parser::new(src).into_offset_iter() {
        if depth == 0 {
            match &e {
                Event::Start(Container::Document, _)
                | Event::End(Container::Document | Container::Section { .. })
                | Event::Blankline => continue,
                Event::Start(Container::Section { .. }, _) => {
                    section = Some((e, range.start));
                    continue;
                }
                _ => {}
            }
        }
        let block = current.get_or_insert_with(|| match (&e, section.take()) {
            (Event::Start(Container::Heading { .. }, _), Some((open, start))) => {
                Block { start, events: vec![open] }
            }
            _ => Block { start: range.start, events: Vec::new() },
        });
        match &e {
            Event::Start(..) => depth += 1,
            Event::End(..) => depth = depth.saturating_sub(1),
            _ => {}
        }
        block.events.push(e);
        if depth == 0
            && let Some(mut done) = current.take()
        {
            // the section ends further down the document; here it closes around the heading
            if let Some(Event::Start(open @ Container::Section { .. }, _)) = done.events.first() {
                let close = Event::End(open.clone());
                done.events.push(close);
            }
            blocks.push(done);
        }
    }
    blocks
}

/// Whether the rich-text editor can represent a block exactly. It writes back what it holds,
/// so a block it would change must be kept as written instead.
fn editable(events: &[Event]) -> bool {
    let mut events = events.iter().peekable();
    while let Some(e) = events.next() {
        let ok = match e {
            // a cross-reference is an empty link; one with text would lose it
            Event::Start(Container::Link(url, _), _) if url.starts_with("#ref:") => {
                container_editable(e) && matches!(events.peek(), Some(Event::End(_)))
            }
            Event::Start(..) => container_editable(e),
            Event::FootnoteReference(_) | Event::ThematicBreak(_) | Event::Attributes(_) => false,
            _ => true,
        };
        if !ok {
            return false;
        }
    }
    true
}

fn container_editable(e: &Event) -> bool {
    use jotdown::{LinkType, ListKind, OrderedListNumbering, OrderedListStyle, SpanLinkType};
    let Event::Start(container, attrs) = e else { return false };
    match container {
        Container::Section { .. } => {
            attrs_within(attrs, &["title", "center", "right", "justify"], &["size", "font"])
        }
        Container::Paragraph => attrs_within(attrs, &["center", "right", "justify"], &["size", "font"]),
        Container::Span => attrs_within(attrs, &["underline", "strike"], &["color", "size", "font"]),
        Container::Link(url, kind) => {
            let classes: &[&str] = if url.starts_with("#ref:") { &["num", "page", "title"] } else { &[] };
            matches!(
                kind,
                LinkType::AutoLink | LinkType::Span(SpanLinkType::Inline | SpanLinkType::Reference)
            ) && safe_link(url)
                && attrs_within(attrs, classes, &[])
        }
        Container::List { kind: ListKind::Unordered(_), .. }
        | Container::List {
            kind:
                ListKind::Ordered {
                    numbering: OrderedListNumbering::Decimal,
                    style: OrderedListStyle::Period,
                    ..
                },
            ..
        } => attrs.is_empty(),
        Container::Math { display } => !display && attrs.is_empty(),
        // a result field: the editor holds it as the text typed
        Container::RawInline { format } => *format == FIELD_FORMAT,
        Container::Heading { .. }
        | Container::ListItem
        | Container::Blockquote
        | Container::Strong
        | Container::Emphasis
        | Container::Delete
        | Container::Insert
        | Container::Mark
        | Container::Superscript
        | Container::Subscript
        | Container::Verbatim => attrs.is_empty(),
        _ => false,
    }
}

/// Attributes made only of these classes and of these keys, with values the editor reads.
fn attrs_within(attrs: &jotdown::Attributes, classes: &[&str], keys: &[&str]) -> bool {
    attrs.iter().all(|(kind, value)| {
        let value = value.to_string();
        match kind {
            jotdown::AttributeKind::Class => value.split_whitespace().all(|c| classes.contains(&c)),
            jotdown::AttributeKind::Pair { key } if keys.contains(&key.as_ref()) => match key.as_ref() {
                "size" => {
                    value.bytes().all(|b| b.is_ascii_digit() || b == b'.') && value.parse::<f64>().is_ok()
                }
                "color" => {
                    let hex = value.strip_prefix('#').unwrap_or_default();
                    (3..=8).contains(&hex.len()) && hex.bytes().all(|b| b.is_ascii_hexdigit())
                }
                _ => !value.contains('"'),
            },
            _ => false,
        }
    })
}

/// Like [`render_djot`], but inline math becomes `<span class="qmath" data-math="<id>:m<n>">`
/// placeholders that the editor fills with the evaluated, typeset expression. One that asks for
/// its result (`` $`A =` ``, `` $`f(x) →` ``) says so (`data-show="value"` or `"symbolic"`), so
/// that it is drawn with its `= □` when it has none, as the editor draws it.
pub fn render_djot_with_math(src: &str, region_id: &str) -> String {
    render(src, Some(region_id))
}

fn without_nul(src: &str) -> Cow<'_, str> {
    if src.contains('\u{0}') { Cow::Owned(src.replace('\u{0}', "")) } else { Cow::Borrowed(src) }
}

fn render(src: &str, math_prefix: Option<&str>) -> String {
    let src = without_nul(src);
    let shows: Vec<Option<&str>> = match math_prefix {
        Some(_) => inline_math(&src).iter().map(|m| crate::inline_show(m)).collect(),
        None => Vec::new(),
    };
    let fields = match math_prefix {
        Some(_) => result_fields(&src),
        None => Vec::new(),
    };
    let src = quote_colors(&src);
    let mut neutral = Neutralize::new(math_prefix.is_some(), math_prefix.is_some());
    let events = jotdown::Parser::new(&src).filter_map(|e| neutral.apply(e));
    let html = jotdown::html::render_to_string(events);
    match math_prefix {
        Some(id) => replace_sentinels(&html, id, &shows, &fields),
        None => html,
    }
}

/// Makes untrusted events safe to render: raw HTML is dropped, unsafe links lead nowhere and
/// only formatting attributes survive ([`safe_attrs`]). The editor's `data-djot` source keeps
/// a block's attributes as written, so filtering what is rendered loses nothing on save.
/// With `math`, inline math becomes numbered sentinels that [`replace_sentinels`] swaps for
/// placeholders; with `fields`, result fields do too (else they are their text as typed).
struct Neutralize {
    math: bool,
    fields: bool,
    raw_depth: usize,
    in_math: bool,
    math_index: usize,
    in_field: bool,
    field_index: usize,
}

impl Neutralize {
    fn new(math: bool, fields: bool) -> Self {
        Neutralize {
            math,
            fields,
            raw_depth: 0,
            in_math: false,
            math_index: 0,
            in_field: false,
            field_index: 0,
        }
    }

    fn apply<'s>(&mut self, e: Event<'s>) -> Option<Event<'s>> {
        match &e {
            Event::Start(Container::RawInline { format }, _)
                if *format == FIELD_FORMAT && self.raw_depth == 0 =>
            {
                self.in_field = true;
                if self.fields {
                    let sentinel = format!("\u{0}f{}\u{0}", self.field_index);
                    self.field_index += 1;
                    return Some(Event::Str(sentinel.into()));
                }
                return None;
            }
            Event::End(Container::RawInline { format }) if *format == FIELD_FORMAT && self.in_field => {
                self.in_field = false;
                return None;
            }
            Event::Str(_) if self.in_field => return if self.fields { None } else { Some(e) },
            Event::Start(Container::RawBlock { .. } | Container::RawInline { .. }, _) => {
                self.raw_depth += 1;
                return None;
            }
            Event::End(Container::RawBlock { .. } | Container::RawInline { .. }) => {
                self.raw_depth = self.raw_depth.saturating_sub(1);
                return None;
            }
            _ if self.raw_depth > 0 => return None,
            Event::Start(Container::Math { .. }, _) if self.math => {
                // a sentinel survives HTML escaping; it is swapped for the placeholder later
                self.in_math = true;
                let sentinel = format!("\u{0}{}\u{0}", self.math_index);
                self.math_index += 1;
                return Some(Event::Str(sentinel.into()));
            }
            Event::End(Container::Math { .. }) if self.math => {
                self.in_math = false;
                return None;
            }
            Event::Str(_) if self.in_math => return None,
            Event::Start(Container::Link(url, ty), attrs) if !link_allowed(url, *ty) => {
                return Some(Event::Start(Container::Link("#".into(), *ty), safe_attrs(attrs.clone())));
            }
            Event::End(Container::Link(url, ty)) if !link_allowed(url, *ty) => {
                return Some(Event::End(Container::Link("#".into(), *ty)));
            }
            _ => {}
        }
        Some(match e {
            Event::Start(c, attrs) => Event::Start(c, safe_attrs(attrs)),
            e => e,
        })
    }
}

fn replace_sentinels(html: &str, id: &str, shows: &[Option<&str>], fields: &[ResultField]) -> String {
    let mut out = String::with_capacity(html.len());
    let mut parts = html.split('\u{0}');
    out.push_str(parts.next().unwrap_or_default());
    while let (Some(n), Some(rest)) = (parts.next(), parts.next()) {
        // a result field: the page fills in its value; its source is kept for an error
        if let Some(k) = n.strip_prefix('f') {
            let source =
                k.parse::<usize>().ok().and_then(|i| fields.get(i)).map_or("", |f| f.source.as_str());
            out.push_str(&format!("<span class=\"qfield\" data-field=\"{id}:v{k}\" data-src=\""));
            push_attr(&mut out, source);
            out.push_str("\"></span>");
            out.push_str(rest);
            continue;
        }
        let show = n.parse::<usize>().ok().and_then(|i| shows.get(i).copied().flatten());
        let show = show.map(|s| format!(" data-show=\"{s}\"")).unwrap_or_default();
        out.push_str(&format!("<span class=\"qmath\" data-math=\"{id}:m{n}\"{show}></span>"));
        out.push_str(rest);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{render_djot, render_djot_editable};

    /// Shared with `app/src/richtext.test.ts`: Djot, the editor HTML for it, and what the
    /// editor writes when it rewrites those blocks (the same Djot, for blocks it keeps).
    #[derive(serde::Deserialize)]
    struct Case {
        djot: String,
        html: String,
        written: String,
    }

    #[test]
    fn editor_cases_render_as_the_app_expects() -> serde_json::Result<()> {
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../app/src/richtext.cases.json"))?;
        assert!(cases.len() > 40);
        for c in cases {
            assert_eq!(render_djot_editable(&c.djot), c.html, "{:?}", c.djot);
            // what the editor writes reads the same as what it was given (a soft line break
            // becomes a space)
            let words = |s: &str| render_djot(s).split_whitespace().collect::<Vec<_>>().join(" ");
            assert_eq!(words(&c.written), words(&c.djot), "{:?} → {:?}", c.djot, c.written);
            if c.html.matches("data-keep").count() == c.html.matches("<div data-djot").count() {
                assert_eq!(c.written, c.djot.trim_end(), "kept blocks are written as they were");
            }
        }
        Ok(())
    }

    #[test]
    fn editor_blocks_hold_their_exact_source() {
        let src = "{.title}\n# Report\r\n\r\nText [x]{color=#c00} with a [link](https://a.b).\n\n\n\
                   | a | b |\n|---|---|\n\n- one\n- two\n\n> quote\n\n``` rust\ncode\n```\n";
        let html = render_djot_editable(src);
        let doc = sources(&html);
        assert_eq!(doc.concat(), src);
        assert_eq!(doc.len(), 6, "{doc:?}");
        // the legacy unquoted colour is shown quoted but kept as written
        assert!(html.contains(r##"<span color="#c00">x</span>"##), "{html}");
        assert_eq!(html.matches("data-keep").count(), 2, "the table and the code: {html}");
    }

    /// The `data-djot` sources in editor HTML, unescaped.
    fn sources(html: &str) -> Vec<String> {
        html.split("<div data-djot=\"")
            .skip(1)
            .filter_map(|s| s.split_once('"'))
            .map(|(src, _)| {
                src.replace("&#13;", "\r")
                    .replace("&quot;", "\"")
                    .replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&amp;", "&")
            })
            .collect()
    }

    #[test]
    fn formatting() {
        assert_eq!(render_djot("*bold* and _it_"), "<p><strong>bold</strong> and <em>it</em></p>\n");
        assert!(render_djot("[Carga:]{.underline} x").contains("<span class=\"underline\">Carga:</span>"));
        assert!(render_djot("{.center}\nTítulo").contains("<p class=\"center\">Título</p>"));
        assert_eq!(
            render_djot("# Assumptions"),
            "<section id=\"Assumptions\">\n<h1>Assumptions</h1>\n</section>\n"
        );
    }

    #[test]
    fn colours_quoted_or_not() {
        let want = "<p><span color=\"#c00\" size=\"9\">red</span></p>\n";
        assert_eq!(render_djot("[red]{color=\"#c00\" size=9}"), want);
        assert_eq!(render_djot("[red]{color=#c00 size=9}"), want);
        assert!(render_djot("[u]{.underline color=#1a2b3c}").contains("color=\"#1a2b3c\""));
        assert_eq!(render_djot("a color=#zz b"), "<p>a color=#zz b</p>\n");
    }

    #[test]
    fn cross_references_are_empty_fragment_links() {
        assert_eq!(render_djot("See [](#ref:b12b)."), "<p>See <a href=\"#ref:b12b\"></a>.</p>\n");
        assert_eq!(
            render_djot("on [](#ref:t1){.page}"),
            "<p>on <a href=\"#ref:t1\" class=\"page\"></a></p>\n"
        );
    }

    #[test]
    fn email_autolinks_become_mailto_links_and_other_schemes_stay_neutral() {
        assert_eq!(
            render_djot("Write <name@example.com>."),
            "<p>Write <a href=\"mailto:name@example.com\">name@example.com</a>.</p>\n"
        );
        let l = render_djot("<javascript:alert(1)> and [x](data:text/html,y)");
        assert!(!l.contains("href=\"javascript") && !l.contains("href=\"data"), "{l}");
        assert_eq!(l.matches("href=\"#\"").count(), 2, "{l}");
    }

    #[test]
    fn inline_math_becomes_live_placeholders() {
        let src = "*$`C := 5.1 'm`  X $`L := 2 'm =`*";
        assert_eq!(super::inline_math(src), ["C := 5.1 'm", "L := 2 'm ="]);
        let h = super::render_djot_with_math(src, "abc");
        assert!(h.contains(r#"<span class="qmath" data-math="abc:m0"></span>  X <span class="qmath" data-math="abc:m1" data-show="value"></span>"#), "{h}");
        let s = super::render_djot_with_math("$`f(x) ->` and $`a == b` and $`x := 1 =`", "t");
        assert!(s.contains(r#"data-math="t:m0" data-show="symbolic""#), "{s}");
        assert!(s.contains(r#"data-math="t:m1"></span>"#), "{s}");
        assert!(s.contains(r#"data-math="t:m2" data-show="value""#), "{s}");
    }

    #[test]
    fn inline_math_is_rewritten_in_place() {
        let src = "*$`x := 2 T`* [red]{color=#c00} $`y := 3 T =` $`z`\n";
        let out = super::rewrite_inline_math(src, |i, m| (i != 2).then(|| m.replace(" T", " 'T")));
        assert_eq!(out, "*$`x := 2 'T`* [red]{color=#c00} $`y := 3 'T =` $`z`\n");
        assert_eq!(super::rewrite_inline_math(src, |_, _| None), src);
    }

    #[test]
    fn editable_html_keeps_inline_math_source() {
        let h = super::render_djot_editable("Area $`A := 2 m*3 m =` ok");
        assert!(h.contains(r#"<span class="qmath" data-expr="A := 2 m*3 m ="></span>"#), "{h}");
    }

    #[test]
    fn untrusted_content_is_neutralized() {
        let h = render_djot(
            "`<script>alert(1)</script>`{=html} ok\n\n```=html\n<img src=x onerror=alert(1)>\n```\n",
        );
        assert!(!h.contains("script") && !h.contains("onerror"), "{h}");
        assert!(h.contains("ok"));
        let l = render_djot("[x](javascript:alert(1))");
        assert!(!l.contains("javascript"), "{l}");
        assert!(render_djot("<b>hi</b>").contains("&lt;b&gt;"));
    }

    #[test]
    fn only_formatting_attributes_reach_the_html() {
        let src = "[x]{onmouseover=\"alert(1)\" style=\"position:fixed\" #login .u color=\"#c00\"}\n\n\
                   {onclick=\"alert(1)\" .center size=12 font=\"Arial\"}\npara\n\n\
                   [y](javascript:void0){onfocus=\"alert(1)\" .page}\n";
        let h = render_djot(src);
        assert!(h.contains(r##"<span class="u" color="#c00">x</span>"##), "{h}");
        assert!(h.contains(r#"<p class="center" size="12" font="Arial">para</p>"#), "{h}");
        assert!(h.contains(r##"<a href="#" class="page">y</a>"##), "{h}");
        // the editor's render too; its data-djot source keeps them, escaped, for saving
        let editable = super::render_djot_editable(src);
        for html in [&h, &editable] {
            for bad in ["onmouseover=\"", "style=\"", "id=\"login\"", "onclick=\"", "onfocus=\""] {
                assert!(!html.contains(bad), "{bad} in {html}");
            }
        }
        assert!(editable.contains(r##"<span class="u" color="#c00">x</span>"##), "{editable}");
        assert_eq!(sources(&editable).concat(), src, "the source survives untouched");
    }

    #[test]
    fn result_fields_are_found_as_typed() {
        let spans =
            |s: &str| super::field_spans(s).into_iter().map(|(a, b)| s[a..b].to_string()).collect::<Vec<_>>();
        assert_eq!(spans("M = {= M_Ed} or {=M in kN*m}."), ["{= M_Ed}", "{=M in kN*m}"]);
        // Djot's highlight, an escaped brace, an unclosed or empty one: not fields
        assert!(spans("{=marked=} \\{= M} {= M {= } {=}").is_empty());
        assert_eq!(
            spans("{={= α} \\\\{= β}"),
            ["{= α}", "{= β}"],
            "an escaped backslash escapes nothing else"
        );
        // in Djot, nor a raw inline's format, nor anything in code or math
        assert!(super::fields_in_djot("`x`{=html} `{= M}` $`{= M}`\n\n```\n{= M}\n```\n").is_empty());
        assert_eq!(super::fields_in_djot("$`x`{= M}"), [(4, 9)]);
        let read = super::ResultField::read;
        assert_eq!(read("{= M_Ed}").name.as_deref(), Some("M_Ed"));
        let f = read("{=  M   in  kN*m }");
        assert_eq!((f.name.as_deref(), f.unit.as_deref()), (Some("M"), Some("kN*m")));
        for bad in ["{= M+1}", "{= M in}", "{= M kN}", "{= 2}", "{= f(x)}"] {
            assert_eq!(read(bad).name, None, "{bad}");
        }
    }

    #[test]
    fn result_fields_round_trip_through_the_editor_unchanged() {
        let src = "{.center}\nSummary: *{= M_Ed}* and {= V_Ed in kN} [red]{color=#c00} _x_\\*\n\n`{= code}` $`a := 1`{= a}\\*\n";
        let html = render_djot_editable(src);
        assert_eq!(sources(&html).concat(), src, "the source survives untouched");
        assert!(!html.contains("data-keep"), "blocks with fields stay editable: {html}");
        // the editor shows each field as typed, plain text it writes back as it reads
        assert!(html.contains("<strong>{= M_Ed}</strong> and {= V_Ed in kN} "), "{html}");
        assert!(html.contains("<em>x</em>*"), "{html}");
        assert!(html.contains("<code>{= code}</code>"), "{html}");
        // `{= a}` right after inline math, then an escape
        assert!(html.contains(r#"data-expr="a := 1"></span>{= a}*"#), "{html}");
        let live = super::render_djot_with_math(src, "t");
        assert!(
            live.contains(
                r#"<strong><span class="qfield" data-field="t:v0" data-src="{= M_Ed}"></span></strong>"#
            ),
            "{live}"
        );
        assert!(live.contains(r#"data-field="t:v1" data-src="{= V_Ed in kN}""#), "{live}");
        assert!(live.contains(r#"data-field="t:v2" data-src="{= a}"></span>*"#), "{live}");
        assert!(!live.contains("t:v3"), "{live}");
        let fields = super::result_fields(src);
        assert_eq!(
            fields.iter().map(|f| f.source.as_str()).collect::<Vec<_>>(),
            ["{= M_Ed}", "{= V_Ed in kN}", "{= a}"]
        );
        // inline math is numbered as before
        assert_eq!(super::inline_math(src), ["a := 1"]);
        assert_eq!(render_djot("a {= M_Ed} b"), "<p>a {= M_Ed} b</p>\n");
    }

    /// jotdown 0.10 reads `\*` right after a closing backtick as emphasis (see
    /// `escapes_after_verbatim`); text keeps the literal character, as everywhere else.
    #[test]
    fn an_escape_after_inline_math_or_code_is_the_literal_character() {
        let cases = [
            ("$`x`\\*$`y`\\*", "<p>MATH*MATH*</p>\n"),
            ("$`x`\\_$`y`\\_", "<p>MATH_MATH_</p>\n"),
            ("`a`\\*b`c`\\*", "<p><code>a</code>*b<code>c</code>*</p>\n"),
            ("`a`\\_b`c`\\_", "<p><code>a</code>_b<code>c</code>_</p>\n"),
            ("$`x`\\*", "<p>MATH*</p>\n"),
            ("$`x`\\* and more *text*", "<p>MATH* and more <strong>text</strong></p>\n"),
            ("$`x`\\*$`y`\\*\n\nnext _para_", "<p>MATH*MATH*</p>\n<p>next <em>para</em></p>\n"),
            // a real emphasis around them still works
            ("*a $`x`\\* b*", "<p><strong>a MATH* b</strong></p>\n"),
            // already protected, or no escape at all: untouched
            ("`a`{}\\*b`c`{}\\*", "<p><code>a</code>*b<code>c</code>*</p>\n"),
            ("`a`\\x `b`", "<p><code>a</code>\\x <code>b</code></p>\n"),
        ];
        for (src, want) in cases {
            let plain = render_djot(src)
                .replace(r#"<span class="math inline">\(x\)</span>"#, "MATH")
                .replace(r#"<span class="math inline">\(y\)</span>"#, "MATH");
            assert_eq!(plain, want, "{src:?}");
            let mut live = super::render_djot_with_math(src, "r");
            while let Some(i) = live.find("<span class=\"qmath\"") {
                let end = i + live[i..].find("</span>").unwrap_or(0) + "</span>".len();
                live.replace_range(i..end, "MATH");
            }
            assert_eq!(live, want, "with math: {src:?}");
            // the editor sees the same text, and keeps the source as written
            let editable = render_djot_editable(src);
            assert!(!editable.contains("<strong>") || want.contains("<strong>"), "{editable}");
            assert!(!editable.contains("<em>") || want.contains("<em>"), "{editable}");
            assert_eq!(sources(&editable).concat(), src, "the source survives untouched");
        }
    }
}
