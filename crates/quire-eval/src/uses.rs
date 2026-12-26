//! Which places in an expression are one of your variables, or one of your functions, for
//! renaming it everywhere it is used.
//!
//! A name in an expression is not always the variable of that name defined above: it can be a
//! function's parameter, the index of a sum, or a variable a program gives a value of its own
//! before reading it. [`reading`] follows the expression as it is worked out and tells them
//! apart. Where a program may read the variable above and then changes it (`L := L + 1` in a
//! loop), the two are one variable, and all its places count.

use std::collections::HashSet;

use quire_ast::Expr;

/// A name to look for: a variable, or a function by its number of arguments (`f(x)` and
/// `f(x, y)` are two functions, and neither is the variable `f`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Name {
    Variable(String),
    Function(String, usize),
}

impl Name {
    pub fn text(&self) -> &str {
        match self {
            Name::Variable(n) | Name::Function(n, _) => n,
        }
    }

    /// The same kind of thing under another name.
    pub fn renamed(&self, to: &str) -> Name {
        match self {
            Name::Variable(_) => Name::Variable(to.to_string()),
            Name::Function(_, arity) => Name::Function(to.to_string(), *arity),
        }
    }
}

/// How an expression treats a name. Places are counted among the plain names of its text, in
/// order, as `quire_ast::identifiers` lists them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Reading {
    /// The places that are not bound by a construct of the expression itself.
    pub places: Vec<usize>,
    /// Whether the value from outside may be read.
    pub outside: bool,
    /// Whether the expression gives the name a value.
    pub written: bool,
    /// Whether it always does, before it ends.
    pub replaced: bool,
    /// The names the expression binds or assigns itself.
    pub own: HashSet<String>,
}

/// How a line treats a name: `lhs := rhs` has two sides, any other line only a `body`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub body: Reading,
    /// What the line defines whole: `L` in `L := …`, `f` in `f(x) := …`.
    pub defines: Option<Name>,
    /// The body belongs to a function, so what it assigns stays inside it.
    pub function: bool,
}

/// What a line defines whole; `None` for an element (`v[i] := …`) and any other line.
pub fn definition(e: &Expr) -> Option<Name> {
    let Expr::Define { lhs, .. } = e else { return None };
    match lhs.as_ref() {
        Expr::Ident(n) => Some(Name::Variable(n.clone())),
        Expr::Call(n, params) => Some(Name::Function(n.clone(), params.len())),
        _ => None,
    }
}

/// How line `e` treats `name`; `bound` are names given a value around it (a plot's variable).
pub fn line(e: &Expr, name: &Name, bound: &[String]) -> Line {
    let mut w = Walk { name, next: 0, bound: 0, assigned: false, out: Reading::default() };
    w.out.own.extend(bound.iter().cloned());
    let variable = matches!(name, Name::Variable(_));
    w.bound += usize::from(variable && bound.iter().any(|b| b == name.text()));
    let defines = definition(e);
    let mut function = false;
    match (e, &defines) {
        (Expr::Define { lhs, rhs, .. }, Some(d)) => {
            // the name itself is the place 0, which the caller knows
            w.next = 1;
            if let (Expr::Call(_, params), Name::Function(..)) = (lhs.as_ref(), d) {
                function = true;
                for p in params {
                    w.binder(p);
                }
                let own = params.iter().any(|p| matches!(p, Expr::Ident(n) if n == name.text()));
                w.bound += usize::from(variable && own);
            }
            w.visit(rhs);
        }
        _ => w.visit(e),
    }
    w.out.replaced = w.assigned;
    Line { body: w.out, defines, function }
}

struct Walk<'a> {
    name: &'a Name,
    /// The place of the next plain name.
    next: usize,
    /// How many constructs around bind the name.
    bound: usize,
    /// Whether the name has certainly been given a value by now.
    assigned: bool,
    out: Reading,
}

impl Walk<'_> {
    fn is_variable(&self, n: &str) -> bool {
        matches!(self.name, Name::Variable(v) if v == n)
    }

    fn place(&mut self) -> usize {
        self.next += 1;
        self.next - 1
    }

    fn read(&mut self, n: &str) {
        let at = self.place();
        if self.is_variable(n) && self.bound == 0 {
            self.out.places.push(at);
            self.out.outside |= !self.assigned;
        }
    }

    /// The variable a construct binds, where it is written.
    fn binder(&mut self, e: &Expr) {
        match e {
            Expr::Ident(n) => {
                self.place();
                self.out.own.insert(n.clone());
            }
            Expr::Matrix(rows) => rows.iter().flatten().for_each(|c| self.binder(c)),
            other => self.visit(other),
        }
    }

    /// The left of an assignment. What it assigns has its value only after the right side.
    fn target(&mut self, e: &Expr) -> bool {
        match e {
            Expr::Ident(n) => {
                let at = self.place();
                self.out.own.insert(n.clone());
                if !self.is_variable(n) || self.bound > 0 {
                    return false;
                }
                self.out.places.push(at);
                self.out.written = true;
                true
            }
            Expr::Matrix(rows) => rows.iter().flatten().fold(false, |hit, c| self.target(c) | hit),
            Expr::Index(base, index) => {
                // the other elements are kept, so this reads the variable too
                if let Expr::Ident(n) = base.as_ref() {
                    self.out.own.insert(n.clone());
                    self.out.written |= self.is_variable(n) && self.bound == 0;
                }
                self.visit(base);
                index.iter().for_each(|i| self.visit(i));
                false
            }
            other => {
                self.visit(other);
                false
            }
        }
    }

    /// `parts` where one may not be reached: what they assign isn't certain afterwards.
    fn maybe(&mut self, parts: &[Expr]) {
        let before = self.assigned;
        parts.iter().for_each(|p| self.visit(p));
        self.assigned = before;
    }

    fn visit(&mut self, e: &Expr) {
        match e {
            Expr::Ident(n) => self.read(n),
            Expr::Num(_) | Expr::Unit(_) | Expr::Const(_) | Expr::Str(_) | Expr::Placeholder => {}
            Expr::Paren(x) | Expr::Unary(_, x) | Expr::Factorial(x) => self.visit(x),
            Expr::Binary(op, a, b) => {
                self.visit(a);
                if matches!(op, quire_ast::BinaryOp::And | quire_ast::BinaryOp::Or) {
                    self.maybe(std::slice::from_ref(b));
                } else {
                    self.visit(b);
                }
            }
            Expr::Range(a, b) => {
                self.visit(a);
                self.visit(b);
            }
            Expr::Compare(x, rest) => {
                self.visit(x);
                rest.iter().for_each(|(_, y)| self.visit(y));
            }
            Expr::Index(x, xs) => {
                self.visit(x);
                xs.iter().for_each(|x| self.visit(x));
            }
            Expr::Matrix(rows) => rows.iter().flatten().for_each(|x| self.visit(x)),
            Expr::Define { lhs, rhs, .. } => {
                let assigns = self.target(lhs);
                self.visit(rhs);
                self.assigned |= assigns;
            }
            Expr::Call(name, args) => self.call(name, args),
        }
    }

    fn call(&mut self, name: &str, args: &[Expr]) {
        let at = self.place();
        if matches!(self.name, Name::Function(f, arity) if f == name && *arity == args.len()) {
            self.out.places.push(at);
            self.out.outside = true;
        }
        match (name, args) {
            ("if", [cond, yes, rest @ ..]) if rest.len() <= 1 => {
                self.visit(cond);
                let before = self.assigned;
                self.visit(yes);
                let after_yes = std::mem::replace(&mut self.assigned, before);
                rest.iter().for_each(|no| self.visit(no));
                self.assigned = before || (after_yes && self.assigned && !rest.is_empty());
            }
            ("for", [var, items, body]) => {
                let assigns = self.target(var);
                self.visit(items);
                self.assigned |= assigns;
                self.maybe(std::slice::from_ref(body));
            }
            ("for", [init, rest @ ..]) if rest.len() == 3 => {
                self.visit(init);
                self.maybe(rest);
            }
            ("while", [_, _]) => self.maybe(args),
            // the variable is bound in what is summed; its limits are read outside
            ("sum" | "prod" | "product" | "int" | "root" | "solve", [of, var, limits @ ..])
                if limits.len() == 2 || (matches!(name, "root" | "solve") && limits.len() == 1) =>
            {
                let mut unknowns = HashSet::new();
                names_in(var, &mut unknowns);
                let own = matches!(self.name, Name::Variable(v) if unknowns.contains(v));
                self.bound += usize::from(own);
                self.visit(of);
                self.binder(var);
                self.bound -= usize::from(own);
                limits.iter().for_each(|l| self.visit(l));
            }
            // these take a function by its name alone: `linfit(X, Y, F)`
            ("rkfixed" | "Rkadapt", [y0, t0, t1, n, f]) => {
                [y0, t0, t1, n].into_iter().for_each(|x| self.visit(x));
                self.function(f, 2);
            }
            ("linfit", [x, y, f]) => {
                self.visit(x);
                self.visit(y);
                self.function(f, 1);
            }
            // `minimize(f, x, y)`: an expression, or a function of the unknowns
            (name, [f, unknowns @ ..]) if crate::solveblock::is_optimum(name) => {
                self.function(f, unknowns.len());
                unknowns.iter().for_each(|x| self.visit(x));
            }
            _ => args.iter().for_each(|a| self.visit(a)),
        }
    }

    /// An argument that names a function of `params` parameters.
    fn function(&mut self, e: &Expr, params: usize) {
        let Expr::Ident(n) = e else { return self.visit(e) };
        let at = self.place();
        if matches!(self.name, Name::Function(f, arity) if f == n && *arity == params) {
            self.out.places.push(at);
            self.out.outside = true;
        }
    }
}

fn names_in(e: &Expr, out: &mut HashSet<String>) {
    match e {
        Expr::Ident(n) => {
            out.insert(n.clone());
        }
        Expr::Matrix(rows) => rows.iter().flatten().for_each(|c| names_in(c, out)),
        _ => {}
    }
}

/// `text` (a constraint of a solve block) with its lone `=` as a comparison of the same
/// length, so that places found in the one are places in the other.
pub fn constraint_shape(text: &str) -> String {
    crate::solveblock::with_equation_sign(text, "<")
}

#[cfg(test)]
mod tests {
    use super::*;
    use quire_ast::parse;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    /// `src` with each place of `L` marked, and whether the value above is read and replaced.
    fn marked(src: &str) -> Result<(String, bool, bool), Box<dyn std::error::Error>> {
        let l = line(&parse(src)?, &Name::Variable("L".into()), &[]);
        let names = quire_ast::identifiers(src).ok_or("no names")?;
        let mut out = src.to_string();
        for &p in l.body.places.iter().rev() {
            let at = names.get(p).ok_or("no such place")?.1.clone();
            assert_eq!(&src[at.clone()], "L", "{src}");
            out.insert(at.start, '‹');
        }
        Ok((out, l.body.outside, l.body.replaced))
    }

    #[test]
    fn a_name_is_the_variable_unless_the_expression_binds_it() -> TestResult {
        for (src, places, outside, replaced) in [
            ("L^2 + L.vao*L", "‹L^2 + L.vao*‹L", true, false),
            ("\"L\" + 2 'L", "\"L\" + 2 'L", false, false),
            ("M := q*L^2/8", "M := q*‹L^2/8", true, false),
            ("L := L + 1", "L := ‹L + 1", true, false),
            ("f(x) := x*L", "f(x) := x*‹L", true, false),
            ("f(L) := 2 L", "f(L) := 2 L", false, false),
            ("L(L)", "L(‹L)", true, false),
            ("sum(L^2, L, 1, 3)", "sum(L^2, L, 1, 3)", false, false),
            ("int(x*L, x, 0, L)", "int(x*‹L, x, 0, ‹L)", true, false),
            ("solve(L - 2, L, 0, 9)", "solve(L - 2, L, 0, 9)", false, false),
            // these start from the value it has
            ("solve(L^2 - 2, L)", "solve(‹L^2 - 2, ‹L)", true, false),
            ("diff(L^2, L)", "diff(‹L^2, ‹L)", true, false),
            // a value of its own, then a change of the one above
            ("block(L := 2, L + 1)", "block(‹L := 2, ‹L + 1)", false, true),
            ("for(i, 1..3, L := L + i)", "for(i, 1..3, ‹L := ‹L + i)", true, false),
            ("block(if(a, L := 2, 0), L)", "block(if(a, ‹L := 2, 0), ‹L)", true, false),
            ("block(if(a, L := 2, L := 3), L)", "block(if(a, ‹L := 2, ‹L := 3), ‹L)", false, true),
            ("L[2] := 4", "‹L[2] := 4", true, false),
            ("[L; m] := find(L, m)", "[‹L; m] := find(‹L, m)", true, true),
        ] {
            assert_eq!(marked(src)?, (places.to_string(), outside, replaced), "{src}");
        }
        Ok(())
    }

    #[test]
    fn a_function_is_known_by_its_arguments() -> TestResult {
        for (src, places) in [
            ("f(1) + f(1, 2) + f", vec![0]),
            // the function's own name and its parameter are the places 0 and 1
            ("f(x) := f(x - 1)", vec![2]),
            ("linfit(f, y, f)", vec![3]),
            ("y := minimize(f, y)", vec![2]),
            ("minimize(f(y), y)", vec![1]),
            ("minimize(f, x, y)", vec![]),
        ] {
            let l = line(&parse(src)?, &Name::Function("f".into(), 1), &[]);
            assert_eq!(l.body.places, places, "{src}");
        }
        Ok(())
    }
}
