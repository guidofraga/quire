# 08 — Quire Linear Math Syntax

> The normative definition of the text stored in a document's `expr` fields ([02 — File format](02-file-format.md) §4.2). §4.3 there is the quick summary; this page is the full definition.
> Code: [`crates/quire-ast`](../crates/quire-ast) (`lexer.rs`, `parser.rs`, `printer.rs`, `ast.rs`) reads and writes the syntax; [`crates/quire-eval`](../crates/quire-eval) gives it meaning. Where this page and the code disagree, the code is wrong or this page is out of date: both are fixed together.
> This page is MIT OR Apache-2.0 ([schema/LICENSE-MIT](../schema/LICENSE-MIT), [schema/LICENSE-APACHE](../schema/LICENSE-APACHE)), like the file-format spec and the schema and unlike the rest of Quire, so any program may read and write the math in `.quire` files.
> Every example in a `quire-expr` block below is checked by `crates/quire-ast/tests/spec_examples.rs`: it must parse, and printing it and parsing the result again must give the same tree. Every line of a `quire-expr-invalid` block must fail to parse.

## 1. Scope

An expression is one line of math: a definition (`A.net := b*h - A.hole`), a formula to work out (`M/W`), a comparison to check (`σ ≤ f.y`) or a program (`for(i, 1..n, …)`). The same syntax is used wherever the file format says "linear syntax":

- a `math` region's `expr` (§4.2), and a solve block's `given`, `find` and `guesses` lines (§4.10);
- the expressions of a plot's series (§4.7) and a choice's `options` (§4.12);
- the values of the document's custom units (top-level `units`, §3), such as `"tf": "1000 'kgf"`;
- inline math in text (§4.4), with one addition (§12.2);
- the values in `results.json` and `reference.json` (§6).

A conforming reader parses the text by §3 and §4 and gives it the meaning in §6 to §10. A conforming writer writes text that parses to the tree it means (§11).

## 2. Notation

The grammar in §4 is ISO 14977 EBNF: `,` is concatenation, `|` alternatives, `[ … ]` optional, `{ … }` zero or more, `"…"` a token as spelled in §3.7. Terminals in capitals (`NUMBER`, `NAME`, …) are the tokens of §3.

In `quire-expr` blocks each line is one example, except that an example continues on the next line while a bracket it opened is still open. That is how a multi-line matrix is written.

## 3. Lexical structure

The text is a sequence of Unicode scalar values. The lexer reads it from left to right and always takes the longest token that starts at the current character. "Letter" below means a character with the Unicode `Alphabetic` property; "digit" in a name means a character of general category Nd, Nl or No (Unicode `Numeric`); "digit" in a number means only the ASCII digits `0`–`9`.

### 3.1 Whitespace and line breaks

Any character with the Unicode `White_Space` property separates tokens and is otherwise ignored. That includes line feeds: a long matrix may span several lines. Whitespace is never required between tokens, except where two tokens would otherwise read as one (`2 e5` is a number and a name; `2e5` is one number). There are no comments.

### 3.2 Numbers

```
NUMBER = digits , [ "." , [ digits ] ] , [ exponent ]
       | "." , digits , [ exponent ] ;
digits   = ascii-digit , { ascii-digit } ;
exponent = ( "e" | "E" ) , [ "+" | "-" ] , digits ;
```

- A `.` is part of a number only when it is not followed by a second `.`: `1..10` is the range from 1 to 10, `1.5..2` from 1.5 to 2.
- An exponent is part of the number only when at least one digit follows the `e` (and its sign). Otherwise the number ends before the `e`: `2e` is the number 2 followed by the name `e`, read as 2·e.
- A number is **kept exactly as typed**: `5.0`, `1.`, `.5`, `1E-3` and `007` are stored and printed as written, never normalised (§5 rule 7 of the file format). Its value is the nearest IEEE 754 double. A numeral whose value overflows to infinity (`1e400`) is an error when it is worked out, not when it is parsed.
- There is no sign in a number: `-2` is unary minus applied to `2`. There are no hexadecimal, binary or digit-grouped numerals.

### 3.3 Names

```
NAME       = name-start , { name-char | "." , name-char } ;
name-start = letter | "_" | "∞" | "…" | "°" ;
name-char  = letter | digit | "_" | "′" | "″" | "‴" ;
```

- A name is a variable, a function, a unit or a constant; which one is decided when it is worked out (§8), not by the lexer.
- A `.` followed by a name character continues the name. This is the **literal subscript**: `A.net` is drawn A with subscript net, `L.f.2m` has two levels. A `.` not followed by a name character is not part of the name, and is then an error (`A.` alone).
- The primes `′` (U+2032), `″` (U+2033) and `‴` (U+2034) are name characters (`σ′`, `f″`, `τ′.xy`). They cannot start a name. The ASCII apostrophe is not a prime: it starts a quoted unit (§3.5). That is the stored text; the editors write the prime for an apostrophe typed or pasted right after a name, unless a character that can start a unit's name follows (a unit character that is not a digit). So `V':` gives `V′ :=` and `V''` gives `V″`, while `V'm` stays V in metres. A name and a marked unit in front of `:=` can only be meant as a name, so `f'c:` gives `f′.c :=`, and `f'c` typed later gives `f′.c` where the document defines that.
- `°` starts a name, so a temperature or an angle is written as it is printed: `20 °C`, `30°`.
- `∞` and `…` are names of their own: `∞` is the constant infinity; `…` is SMath's ellipsis, as in a matrix written `[a, …; …, b]`.
- Digits include all Unicode `Numeric` characters, so `x²` and `x₁` are names, not `x^2` or an index.
- Names are case-sensitive.

### 3.4 Keywords

The names `and`, `or` and `not`, written as a whole name, are the logical operators. They can't be used as variable names. A longer name that contains them (`android`, `x.and`) is an ordinary name.

### 3.5 Quoted units

```
UNIT      = "'" , unit-char , { unit-char | "." , unit-char } ;
unit-char = letter | digit | "_" | "°" | "%" | "‰" | "¤" ;
```

An apostrophe directly followed by a unit name always means the unit of that name (§9): `'kN`, `'m`, `'Δ°C`, `'%`, `'g.e`, `'lb.m`. The token's value is the name without the apostrophe. A run of unit characters is one name, so `'%m` is the unit `%m` (an unknown unit, reported as such), and `'m2` is the unit `m2`. Operators are not unit characters: `'m^2` is the unit `m` to the power 2, and `5 'm % 3` is a remainder. An apostrophe followed by anything else, whitespace included, is an error: `V' := 5 kN` is not valid stored text, `V′ := 5 kN` is (§3.3).

### 3.6 Marked constants

```
CONSTANT = "#" , name-start , { name-char | "." , name-char } ;
```

`#` directly followed by a name means the built-in constant of that name (§9.3), whatever variables are defined: `#G`, `#k.B`, `#g`. The token's value is the name without `#`. `#` followed by anything that can't start a name is an error. A name that is not a built-in constant parses, and is an error when it is worked out.

### 3.7 Strings

```
STRING = '"' , { string-char | escape } , '"' ;
escape = "\" , ( '"' | "\" | "/" | "b" | "f" | "n" | "r" | "t" | "u" , hex , hex , hex , hex ) ;
```

A string is any characters between double quotes, with JSON's escapes. A string-char is any character but `"` and `\`, line breaks included. `\u` takes exactly four hexadecimal digits naming a Unicode scalar value; a surrogate (`\ud83d`) is an error, so a character outside the Basic Multilingual Plane is written as itself. Any other escape, or a string not closed, is an error.

### 3.8 Operators and punctuation

Each token has one canonical spelling, which the printer writes, and may have aliases that read the same. Aliases are never written by Quire.

| Canonical | Aliases | Meaning |
|---|---|---|
| `:=` | `≔` | definition |
| `≡` | `::=` | global definition |
| `==` | | equal (comparison) |
| `≠` | `!=` | not equal |
| `<` | | less than |
| `≤` | `<=` | less than or equal |
| `>` | | greater than |
| `≥` | `>=` | greater than or equal |
| `and` `or` `not` | | logic (§3.4) |
| `..` | | range |
| `+` | | addition, unary plus |
| `-` | `−` (U+2212) | subtraction, unary minus |
| `±` | | plus-minus, binary and unary |
| `*` | `·` (U+00B7), `⋅` (U+22C5), `×` (U+00D7) | multiplication |
| `/` | `÷` | division |
| `%` | | remainder |
| `^` | | power |
| `!` | | factorial (postfix) |
| `(` `)` | | grouping, call arguments |
| `[` `]` | | matrix, index |
| `,` | | separates arguments, indices and the cells of a matrix row |
| `;` | | separates the rows of a matrix |
| `?` | | empty slot |

The lexer tries the longest spelling first, so `!=` is always `≠`: `n!=3` reads `n ≠ 3`, not `n! = 3`. `::=` is read before `:=`, and `..` before a number's `.`.

Not tokens, so errors wherever they appear outside a string: a lone `=` (the message says to use `:=` to define or `==` to compare), a lone `:`, a lone `.`, `→`, `->`, `&&`, `||`, `√`, `@`, `$`, `{`, `}`, and any other character not covered above. A trailing `=`, `→` or `->` is not part of a stored expression: whether a math region shows its result is stored in `show` (§4.2 of the file format). Inline math in text is the exception (§12.2).

## 4. Grammar

### 4.1 Expressions

```
expression     = definition ;
definition     = or-expr , [ ( ":=" | "≡" ) , definition ] ;
or-expr        = and-expr , { "or" , and-expr } ;
and-expr       = not-expr , { "and" , not-expr } ;
not-expr       = "not" , not-expr
               | comparison ;
comparison     = range-expr , { compare-op , range-expr } ;
compare-op     = "==" | "≠" | "<" | "≤" | ">" | "≥" ;
range-expr     = additive , [ ".." , additive ] ;
additive       = multiplicative , { ( "+" | "-" | "±" ) , multiplicative } ;
multiplicative = unary , { ( "*" | "/" | "%" ) , unary } ;
unary          = ( "-" | "+" | "±" ) , unary
               | power ;
power          = postfix , [ "^" , exponent ] ;
exponent       = unary ;                                  (* in exponent mode, §4.4 *)
postfix        = primary , { "!" | "[" , [ list ] , "]" } ;
list           = expression , { "," , expression } ;
```

```
primary        = NUMBER , [ unit-term ]                   (* §4.3 *)
               | NAME , "(" , [ list ] , ")"              (* a call *)
               | NAME , [ quoted-term ]
               | CONSTANT , [ quoted-term ]
               | UNIT
               | STRING
               | "(" , expression , ")" , [ quoted-term ]
               | matrix , [ matrix-unit ]
               | "?" ;
matrix         = "[" , row , { ";" , row } , "]" ;
row            = expression , { "," , expression } ;
```

```
unit-term      = unit-base , [ "^" , exponent ] ;          (* the exponent takes no unit *)
unit-base      = NAME , "(" , [ list ] , ")" , { postfix-op }
               | NAME , "[" , [ list ] , "]" , { postfix-op }
               | UNIT | CONSTANT | NAME ;
postfix-op     = "!" | "[" , [ list ] , "]" ;
quoted-term    = UNIT , [ "^" , exponent ] ;
matrix-unit    = ( UNIT | NAME ) , [ "^" , exponent ] ;  (* NAME not followed by "(" or "[" *)
```

Rules the EBNF doesn't show:

1. **The whole text is one expression.** Anything left over after it is an error (`unexpected …`). An empty text is an error.
2. **Greedy choice.** Where a primary may take a `unit-term`, `quoted-term` or `matrix-unit`, it takes it whenever the next token can start one, except in exponent mode (§4.4). A `NAME` directly followed by `(` is always a call, also with whitespace between (`f (x)`).
3. **`not` only where the grammar allows it.** `a and not b` is valid; `a + not b`, `a < not b` and `-not a` are errors. Write `not (a < b)` or `not a < b`, which mean the same.
4. **Comparisons chain; ranges don't.** `a < b ≤ c` is one comparison with three operands. `a..b..c` is an error, and so is a range after a comparison (`a < b..c..d`).
5. **Matrices are rectangular and not empty.** Every row must have as many cells as the first (`[1, 2; 3]` is an error); `[]` is an error. A trailing `,` or `;` is an error.
6. **An index may be empty** (`v[]`); it parses, and is an error when worked out. A call may have no arguments (`f()`).
7. **The left side of `:=` and `≡` is any `or-expr` in the grammar.** What may be defined is checked when the line is worked out (§6.1): `a + b := 3` parses but is an error.
8. **Depth limit.** A tree deeper than 200 levels, a leaf counting 1, is refused with an error (`MAX_DEPTH` in `parser.rs`). A chain counts too: `a + b + c` is `(a + b) + c`, so a sum of more than 200 terms is too deep. Writers must split such expressions into several definitions.

```quire-expr
x := 2
A.net := b*h - A.hole
g ≡ 9.81 'm/'s^2
g ::= 9.81 'm/'s^2
a := b := c + 1
f(x, y) := x^2 + y
v[i, j] := v[i - 1, j]*2
[a; b] := find(a, b)
a or b and not c
not not a
a and not b or c
not a < b
a < c < b
a ≤ b < c
x ≥ 0 and x ≤ L
a ≠ b
a > b
n != 3
a <= b
a >= b
s == "OK"
1..10
-1..1
a..-b
0 'mm..10 'mm
a..b < c..d ≤ e
a + b - c ± d
-x + y
±a
a*b/c % d
a*-b
-a^b
2^-1
a^b^c
2^-3*4
f*-g^h!
n!
3!^2
a!!
v[i]
M[i, j]
a[1][2]
[1, 2, 3][2]
v[]
f()
sin(x)
f (x)
int(sin(x)/x, x, 0, π)
for(j := 1, j ≤ cols(A), j := j + 1, p[j] := -q[m - j + 1])
if(C < L, "OK", "FALHA")
"a \"quoted\" word"
"tab\there, é, \u00e9"
x ≡ ?
q*(L - ?)/?
(a + b)*c
x - (y - z)
```

### 4.2 Matrices and vectors

A matrix is written row by row: `,` between the cells of a row, `;` between rows. A column vector is one cell per row, `[1; 2; 3]`; a row vector one row, `[1, 2, 3]`. Cells are full expressions. A matrix may span lines, and the canonical form of one with more than 6 cells does (§11).

```quire-expr
M := [1, 2; 3, 4]
[1; 2; 3]
[1, 2, 3]
[a, …; …, b]
[
  1, 2, 3;
  4, 5, 6;
  7, 8, 9
]
[x^2, sin(x);
 2 m, "text"]
```

### 4.3 A value and its unit (implicit multiplication)

Quire has no general implicit multiplication: `x y`, `2(3)` and `sin x` are errors. A value takes the term written right after it, which multiplies it, in these cases only:

| Value | Followed by | Examples |
|---|---|---|
| a number | a quoted unit, a name or a constant, as a `unit-term` | `5.1 'm`, `2 m`, `9.81 m/s^2`, `2 x`, `2 #G`, `25.5 m^2`, `2 sin(x)`, `3 v[i]` |
| a name, a marked constant, or parentheses | a quoted unit, as a `quoted-term` | `T '°C`, `#g 'kg`, `(-20) '°C`, `b 'm^2` |
| a matrix | a quoted unit, or a name that is not called or indexed | `[0; 1; 2] s`, `[1, 2] kN/m`, `[10; 20] '°C` |
| a power | the unit its exponent would have taken (§4.4) | `10^-4 m^3`, `x^2 m` |

The pair is one node, `Binary(Juxt, value, term)`, printed with a single space between them. It is part of the primary, so it binds tighter than unary minus, `*`, `/` and every looser operator: `1/2 m` is 1/(2 m), and `-5 'm` is −(5 m). It binds looser than `^` on both sides: `2 m^2` is 2·(m²), and `x^2 m` is (x²)·m.

Only one term follows a value: `5 m s` and `2 'm 's` are errors; write `5 m*s`. A term is a single unit, constant or name, with at most a call or index on a name and one `^` after it: `2 sin(x)^2` is 2·(sin(x)²).

A postfix `!` or `[…]` written after a value and its term applies to the pair (`2 x!` is (2 x)!), except when the term is a name directly followed by a call or an index, which the term takes (`2 v[1]!` is 2·(v[1]!)). §11.3 notes how this prints.

```quire-expr
L := 5.1 'm
L := 2 m
g := 9.81 m/s^2
M := 64 kgf*m
25.5 'm^2
5 'm^-2
2 x
2x
2 #G
2 #G^2
2 sin(x)
2 sin(x)^2
y := 2 sin(x)*3 'mm
3 v[i]
2 v[1]!
T := x '°C
T '°C + #G
(-20) '°C
-t '°F
#k.B 'K
A := b 'm^2
t := [0; 1; 2] s
F := [1, 2] kN/m
1 + [1, 2] m
1/2 m
10/5 'm
-5 'm
20 °C
30°
9.81 'g.e
15 '%
3 'Δ°C
4 'lb.m*'ft
5 'm % 3
v := (100 km)/h
x := 2*T
```

### 4.4 Exponents

The exponent after `^` is a `unary`: it may start with a sign (`2^-1`) and may itself be a power (`a^b^c` is a^(bᶜ)). It ends at the first binary operator: `2^3*4` is (2³)·4. Brackets inside it are parsed normally.

In **exponent mode**, that is inside an exponent but not inside any brackets of it, no value takes a unit. When a value there would have taken one (by §4.3), the unit is left for the outermost power that is not itself in an exponent, and multiplies that whole power:

- `10^-4 m^3` is 10⁻⁴·m³, not 10^(−4 m³); `10^2 m` is 100 m;
- `2^3^2 m` is 2^(3²)·m, 512 m;
- after an exponent in parentheses, a plain name that is not called or indexed is such a unit too: `10^(-4) m^3` is 10⁻⁴·m³;
- inside brackets in an exponent, values take units again: in `e^(-t/(2 s))` the `2 s` is a quantity, and so is `2 'm` in `2^v[2 'm]`;
- to put a unit in an exponent, bracket it: `10^(2 m/m)`.

The exponent of a `unit-term` takes no unit and passes none on: `5 m^2 s` is an error.

```quire-expr
10^-4 m^3
W := 2.5*10^-4 m^3
10^2 m
10^(-4) m^3
10^-4 'm^3
10^-0.5 m
2^3^2 m
x^y 'm
e^(-t/(2 s))
2^v[2 'm]
10^(2 m/m)
ε := 10^(-5)
1 m/10^2 s
-10^2 'm
(10^2 m)^2
#g^2
```

## 5. Precedence and associativity

Loosest first. An operator's operands bind at its own level or tighter.

| Level | Operators | Kind | Associativity |
|---|---|---|---|
| 1 | `:=` `≡` | definition | right: `a := b := c` is `a := (b := c)` |
| 2 | `or` | logic | left |
| 3 | `and` | logic | left |
| 4 | `not` | prefix | applies to a comparison or tighter: `not a < b` is `not (a < b)` |
| 5 | `==` `≠` `<` `≤` `>` `≥` | comparison | chain: `a < b ≤ c` is `a < b and b ≤ c`, each operand worked out once |
| 6 | `..` | range | none: `a..b..c` is an error |
| 7 | `+` `-` `±` | additive | left: `a - b - c` is `(a - b) - c` |
| 8 | `*` `/` `%` | multiplicative | left; the right operand may start with a sign: `a*-b` |
| 9 | `-` `+` `±` | prefix | `-a^b` is `-(a^b)`; `-a*b` is `(-a)*b` |
| 10 | `^` | power | right: `a^b^c` is `a^(b^c)`; the exponent may start with a sign |
| 11 | `!` `[…]` | postfix | `a!^2` is `(a!)^2`; `-a!` is `-(a!)` |
| 12 | value with its unit (§4.3), call, parentheses, matrix, leaf | primary | |

A value with its unit sits between levels 9 and 10 when printed (§11): it binds tighter than unary minus and `*`, looser than `^`.

## 6. Meaning of the operators

This section says what each construct means, so the syntax can be read without the engine. The engine is `crates/quire-eval/src/interp.rs` and `ops.rs`.

### 6.1 Definitions

`lhs := rhs` works out `rhs` and gives the result to `lhs`; the line's value is that result. `lhs ≡ rhs` is a **global definition**: all of them in a document are worked out first, in reading order, before every other region (`Worksheet::run` in `worksheet.rs`), so a `≡` name is defined everywhere.

As a region's whole expression, the left side may be (`Worksheet::define` in `worksheet.rs`):

- a name: `x := 2`;
- a function: a name called with names, `f(x, y) := x^2 + y`. The body is worked out at each call. Functions are told apart by name and number of parameters, so `f(x)` and `f(x, y)` are two functions, and a function of yours hides a built-in function with the same name and number of arguments;
- an element: a name indexed by one or two indices, `v[i] := 3`, `M[i, j] := 0`. The matrix grows, filled with 0, as needed. When an index is a vector the definition is made for each of its elements;
- in a solve block's find line only, a column of names: `[a; b] := find(a, b)` (§4.10 of the file format).

Anything else on the left is an error when the line is worked out. Inside a program (`block`, `for`, `while`, `if`), `:=` is a local assignment to a name or an element, and its value is the value assigned.

### 6.2 Arithmetic

`+` `-` `*` `/` `^` work on numbers with units; an exponent must be a plain number. Matrix operands follow `arith` in `ops.rs`. A plain zero (exactly 0, no unit) fits any units in a sum or difference: `1 m + 0` is 1 m and `0 - 1 m` is −1 m. The same holds wherever values must share a dimension: the elements of a matrix (`[0; 2 m]`), the limits of an integral, and functions such as `max`, `hypot`, `norm`, `stdev` and `median`. Any other plain number added to a quantity is still an error. A negative base with a fractional exponent is real when the exponent is a ratio p/q with q odd and at most 12 (`(-8)^(1/3)` is −2, `(-8)^(2/3)` is 4, as `root(-8, 3)` is −2); `(-8)^(1/2)` and `sqrt(-4)` stay errors, since Quire has no complex numbers. A sum, product or power too large for a number (about 1.8·10³⁰⁸) is an error, never ∞; this holds for `det`, `norm`, `dot` and the like as well. A function whose value is undefined for its arguments (`median([-inf; inf])`) is an error too, never NaN. `%` is the remainder with the sign of the left operand (`-7 % 3` is −1); both operands must have the same dimension, and its result keeps the left operand's unit. `!` is the factorial of a whole number from 0 to 170. Unary `+` returns its operand. `±`, unary or binary, parses but is an error when worked out ("gives two results; this is not supported yet").

### 6.3 Comparisons and logic

A comparison is 1 when it holds and 0 when it doesn't. Numbers must have the same dimension, except that a plain zero (exactly 0, no unit) compares with a number of any dimension: `if(F > 0, …)` works for a force F. Another plain number against a quantity is an error. Two numbers are equal when they differ by at most 10⁻¹² of the larger magnitude, and `<`, `>` hold only when the operands are not equal by that rule. Strings compare with `==` and `≠` only; matrices with `==` and `≠` element by element. `and` and `or` treat any non-zero number as true, give 1 or 0, and work out their right operand only when needed. `not` gives 1 for 0 and 0 otherwise.

### 6.4 Ranges

`a..b` is the column vector a, a+1, …, b (or counting down when b < a). With units, it steps by one of the unit written on its ends: `0 'mm..10 'mm` is 0, 1, …, 10 mm. With no unit written there (`a..b` for two lengths), or two different units, it is an error that asks for `range(start, end, step)`.

### 6.5 Indices, calls, strings, empty slots

`v[i]` is element i of a vector, `M[i, j]` the element in row i, column j; indices start at 1. `f(…)` calls a function of the document (§6.1) or a built-in function (§10). A string is a value of its own. `?` is an empty slot, the editor's placeholder for something not typed yet; working it out is always an error ("the expression is incomplete").

## 7. Results and display

The syntax holds the formula only. Whether a math region shows its value (`=`) or works it out symbolically (`→`) is the region's `show` field, and the unit and number format of a result are its `display` (§4.2 of the file format). A result written to `results.json` is itself an expression in this syntax (`"25.5 'm^2"`).

## 8. Name resolution

One name can mean a variable, a constant and a unit (`g`: your variable, standard gravity, the gram). Each occurrence of a plain `NAME` is resolved when it is worked out, as follows (`Interp::lookup` and `Interp::eval_unit_position` in `interp.rs`):

1. **A name with a value at that point is that value**, always: a variable defined above (regions are read top to bottom, after the `≡` definitions, §6.1), a function's parameter, a variable a construct binds (`i` in `sum(e, i, 1, n)`, `x` in `int(f, x, a, b)`), or one assigned inside a program. This holds right after a number too: with `m := 25 kg`, `10 m` is 250 kg.
2. **In a marked document** (`settings.units.marked`, §4.3 of the file format) a plain name is never a unit or a constant. Only `π`, `pi`, `e` and `∞` resolve without a definition; any other name with no value is a symbol, a formula that `→` can work with and that `=` reports as not defined.
3. **In unit position** a unit comes before a constant: `2 g` is two grams, `100 km/h` is 100 kilometres an hour.
4. **Anywhere else** a constant comes before a unit: `m*g` uses standard gravity, `c*1 s` is a distance. With neither, the name is not defined, an error.

**Unit position** is:

- the term after a value (§4.3), the right operand of `Juxt`;
- the right operand of `/` when its left operand is quantity-like: a value with its unit, a quoted unit, or a `*` or `/` whose left operand is quantity-like (`100 km/h`, `'kN*'m/s`);
- within those, the base of a power whose base is a name (`9.81 m/s^2`), and the inside of parentheses.

A **quoted unit** `'u` is always the unit `u` (§9.2), whatever is defined; an unknown name is an error. A **marked constant** `#c` is always the constant `c` (§9.3); a name that isn't one is an error. A name that is called, `f(…)`, is a function (§6.1, §10), never a variable, unit or constant.

**Temperatures.** A unit with an offset (`°C`, `°F`) multiplying a plain number or a matrix of plain numbers, by juxtaposition or by `*`, makes an absolute temperature: `20 '°C` is 293.15 K, `[10; 20] '°C` likewise, and `-5 '°C` is five degrees below zero on that scale (268.15 K), not minus 278.15 K. Anywhere else such a unit stands for the size of its degree (`'W/('m*'°C)`). A temperature difference is written in `'K` (or `'Δ°C`).

**Stored text has no variable in a unit's place.** The rules above give a plain name in unit position to your variable first. Documents written before that rule read a unit name in unit position as the unit, even under a variable of that name. So that a stored expression means one thing to every version, writers keep to §5 rule 8 of the file format, and readers upgrade old documents when they open them (`upgrade` in `crates/quire-eval/src/names.rs`):

- on save, a value multiplied by your variable whose name is also a unit is written with `*`: `2*T` rather than `2 T` (`2 T` → `2*T`, `100 km/h` → `(100 km)/h`), and a unit that this takes out of unit position is quoted (`2 T/s` → `2*T/'s`). A stored `2 T` is therefore always the unit;
- on open, a unit name in unit position that names a variable defined above is quoted (`2T` with `T := 300` above opens as `2 'T`), so the document computes as it did. Nothing is written until the document is saved.

Both work on the text alone, from the names that the regions above define.

## 9. Units and constants

### 9.1 The unit table

Built-in units are defined in `crates/quire-units/src/db.rs` (`DEFS`), with the SI prefixes in the same file (`PREFIXES`). Each entry has:

- one or more names (a symbol and its aliases), such as `kgf` or `°C` and `degC`;
- a factor to the SI coherent unit and a dimension, as exponents of length, mass, time, current, temperature, amount and luminous intensity;
- an offset, for temperature scales;
- whether it takes SI prefixes;
- whether it is **quoted only**: a few units, such as SMath's `'e`, `'c` and `'%`, are read only when written quoted, so that a plain `e` stays Euler's number.

A document may add units in its top-level `units` object: each key is a unit name and each value an expression in this syntax that gives its size, worked out with no variables defined (`"tf": "1000 'kgf"`).

`crates/quire-eval/tests/smath_units.rs` lists every unit name that SMath writes and how Quire reads it.

Some names deserve care:

- **`rpm`** is 2π radians a minute, as in other calculation tools: `3000 rpm` is 314.16 rad/s. An angle has no dimension, so in hertz the same value reads 314.16 Hz, not 50 Hz; divide by 2π (`3000 rpm/(2*π)`) for cycles per second. Before Quire 0.14 `rpm` was 1/60 Hz; opening a document an older Quire saved that uses it says so once, until it is saved again.
- **`t`** and **`tonne`** are 1000 kg. `'ton` is the US short ton (2000 lb, 907.18 kg) and is written quoted only; **`tonUK`** is the long ton (2240 lb, 1016.05 kg). **`tonf`** is a force, the short ton-force.
- **`gal`** (or `galUS`) is the US gallon, **`galUK`** the imperial one (4.54609 L). **`therm`** is 10⁵ BTU (EC), **`thermUS`** the US therm; **`quad`** is 10¹⁵ BTU; **`tonref`** is a ton of refrigeration, 12 000 BTU/h; **`ftlbf`** (or `lbfft`) is a foot pound-force. `BTU`, `Btu` and `btu` are the same unit.
- **`mmH2O`**, **`cmH2O`** and **`inH2O`** are columns of water at 4 °C (NIST SP 811); **`gr`** (or `grain`) is the grain, 64.79891 mg; **`St`** (stokes) takes prefixes, so `cSt` works; **`turn`** is another name for `rev`.

### 9.2 Resolving a unit name

A unit name, from a quoted unit or from a plain name that §8 reads as a unit, is looked up in this order (`UnitRegistry::lookup`); the first match wins:

1. a unit the document defines;
2. a built-in unit with exactly that name;
3. a prefix followed by a built-in unit that takes prefixes. The prefixes are tried in the order `da`, `Q`, `R`, `Y`, `Z`, `E`, `P`, `T`, `G`, `M`, `k`, `h`, `d`, `c`, `m`, `μ`, `µ`, `u`, `n`, `p`, `f`, `a`, `z`, `y`, `r`, `q`, so `dam` is the decametre. A defined name wins over a prefixed reading: `min` is the minute, not a milli-inch.

For a plain name (`UnitRegistry::lookup_bare`) the same applies, except that a quoted-only built-in unit is skipped unless the document defines a unit of that name. A unit name that matches nothing is "unknown unit" when quoted, and "not defined" when plain.

### 9.3 Constants

Built-in constants are listed in `crates/quire-eval/src/constants.rs`, with SI values (CODATA 2018):

| Name | Constant |
|---|---|
| `π`, `pi` | pi |
| `e` | Euler's number |
| `∞`, `inf`, `infinity` | infinity (the ASCII spellings are only the constant when no variable of that name is defined; in `→` they are ∞ unless a function's parameter has that name) |
| `g` | standard gravity, 9.80665 m/s² |
| `c` | speed of light in vacuum |
| `G` | gravitational constant |
| `h` | Planck constant |
| `ħ` | reduced Planck constant |
| `k.B` | Boltzmann constant |
| `N.A` | Avogadro constant |
| `R` | molar gas constant |
| `q.e` | elementary charge |
| `m.e` | electron mass |
| `m.p` | proton mass |
| `ε.0` | vacuum permittivity |
| `μ.0` | vacuum permeability |
| `σ.SB` | Stefan–Boltzmann constant |
| `ρ.w` | density of water at 4 °C |
| `p.atm` | standard atmosphere |

A plain name is the constant where §8 says so. `#name` is always the constant.

## 10. Built-in functions

A call `name(arguments)` first looks for a function of the document with that name and number of arguments (§6.1). Failing that, it is one of the built-in functions below (`Interp::lazy` and `Interp::call_builtin` in `interp.rs`; `builtins.rs`, `linalg.rs`, `stats.rs`, `special.rs`, `solvers.rs`, `data.rs`, `plot.rs` and `symbolic/` in `crates/quire-eval/src`). Names are case-sensitive: `Round` and `round` are different functions. A name that is none of these is an error ("not a known function", with the closest name when there is one). `quire functions` prints the list, which is `functions.rs` there; a test keeps it and these tables the same.

**Arguments** gives the counts the code accepts; "n ≥ 1" means any number of arguments, with matrices flattened into their elements. Functions marked † control how their own arguments are worked out: their first argument is an expression, not a value, and a name argument is bound by the call.

Elementary and trigonometric (a dimensionless number; angles in radians):

| Name | Arguments | Meaning |
|---|---|---|
| `sqrt` | 1 | square root; keeps units (`sqrt(4 m^2)` is 2 m) |
| `root` | 2: `root(x, n)` | n-th root; an odd root of a negative number is negative. With 4 arguments, see Solving |
| `abs` | 1 | absolute value; length of a vector; determinant of a matrix |
| `exp`, `ln` | 1 | exponential, natural logarithm |
| `log10`, `lg` | 1 | base-10 logarithm |
| `log` | 1 or 2: `log(x[, base])` | logarithm, base 10 by default |
| `sin` `cos` `tan` `cot` `sec` `csc` | 1 | trigonometric functions. At multiples of 90° (π/2, π, 3π/2, `90 'deg`…) the result is exact: `cos(90 'deg)` is 0, not 6.1·10⁻¹⁷; `tan` there (and `cot`, `sec`, `csc` where they divide by zero) is an error that names the angle, "tan is infinite at 90°" |
| `asin` `acos` `atan` `acot` `asec` `acsc` | 1 | their inverses |
| `sinh` `cosh` `tanh` `coth` `sech` `csch` | 1 | hyperbolic functions |
| `asinh` `acosh` `atanh` `acoth` | 1 | their inverses |
| `atan2` | 2: `atan2(y, x)` | angle of the point (x, y); y and x in the same dimension |
| `Gamma`, `erf`, `erfc` | 1 | gamma function, error function, complementary error function (1 − erf, accurate where that is tiny) |
| `lgamma`, `gammaln` | 1 | ln\|Γ(x)\|, which stays finite long after `Gamma` overflows |
| `cbrt` | 1 | real cube root, of a negative number too; keeps units (`cbrt(8 m^3)` is 2 m) |
| `hypot` | n ≥ 2 | √(a² + b² + …) without overflow; units must agree |
| `log2` | 1 | base-2 logarithm |
| `sinc` | 1 | sin(x)/x, 1 at 0 |
| `besselJ`, `besselY` | 2: `(n, x)` | Bessel functions of the first and second kind, whole order n; `besselY` needs x > 0; \|x\| up to 10⁶ |
| `besselI`, `besselK` | 2: `(n, x)` | modified Bessel functions, whole order n; `besselK` needs x > 0; `besselI` up to x = 713 |
| `nCr`, `combin` | 2: `(n, k)` | the ways to choose k of n |
| `nPr`, `permut` | 2: `(n, k)` | the ways to line up k of n |
| `gcd`, `lcm` | n ≥ 2 | greatest common divisor, least common multiple of whole numbers |
| `Re`, `Im`, `arg` | 1 | real part, imaginary part (0), argument (π for a negative number, else 0); numbers are real |

Rounding, sign, extremes:

| Name | Arguments | Meaning |
|---|---|---|
| `floor`, `ceil`, `trunc` | 1 | round down, up, toward zero (dimensionless) |
| `round` | 1 or 2: `round(x[, decimals])` | round to a number of decimals (−308 to 308); keeps units. Halves go away from zero, judged on the number as written, so `round(0.125, 2)` is 0.13, `round(1.005, 2)` is 1.01 and `round(2.675, 2)` is 2.68. A result shown to a number of decimals is rounded by the same rule |
| `Ceil`, `Floor`, `Round`, `Trunc` | 2: `(x, step)` | round x up, down, to the nearest, toward zero, to a multiple of step |
| `sign` | 1 | −1, 0 or 1 |
| `mod` | 2 | remainder, as `%`: it takes the sign of the first argument, so `mod(-30, 360)` is −30. For a result between 0 and 360, write `mod(mod(x, 360) + 360, 360)` |
| `max`, `min` | n ≥ 1 | largest, smallest; units must agree, except that a plain 0 takes the units of the others (`max(0, -F)`) |
| `clamp` | 3: `(x, lo, hi)` | x kept between lo and hi; a plain 0 limit fits any units |

Vectors and matrices:

| Name | Arguments | Meaning |
|---|---|---|
| `sum` | 1 | sum of all elements. With 4 arguments, see Sums |
| `mean` | n ≥ 1 | arithmetic mean (a running mean takes over when the sum would overflow) |
| `mode` | n ≥ 1 | the value that occurs most often (the first, when several tie); an error when none repeats |
| `prod` | 1 | product of all elements. With 4 arguments, see below |
| `cumsum` | 1 | running sums of a vector, in its shape |
| `linspace` | 3: `(a, b, n)` | n evenly spaced values from a to b, as a column |
| `sort` | 1 | a vector sorted ascending, as a column |
| `reverse` | 1 | rows in reverse order (a row vector's elements) |
| `csort`, `rsort` | 2: `(M, k)` | rows sorted by column k; columns sorted by row k |
| `norm` | 1 | Euclidean norm of a vector (scaled, so `norm([3e200; 4e200])` is 5·10²⁰⁰) |
| `norm1`, `normi`, `norme` | 1 | column-sum, row-sum and Euclidean norm of a matrix |
| `dot`, `cross` | 2 | dot product; cross product of 3-vectors |
| `rows`, `cols`, `length` | 1 | number of rows, columns, elements |
| `el` | 2 or 3: `(M, i[, j])` | element, as `M[i, j]` |
| `col`, `row` | 2: `(M, k)` | column k, row k |
| `submatrix` | 5: `(M, r1, r2, c1, c2)` | rows r1 to r2 and columns c1 to c2 |
| `transpose` | 1 | transpose |
| `det`, `tr`, `rank` | 1 | determinant, trace, rank (a pivot counts as zero below 16·n·ε times the largest entry) |
| `inverse` | 1 | inverse of a square matrix; an error when its condition number (rows and columns scaled to a largest entry of 1) is beyond 10¹², since the digits would be lost: "the matrix is nearly singular (condition number ≈ 3.6*10^15)". `lsolve` and `A^-1` give the same error |
| `invert` | 1 | inverse of a matrix, or 1/x of a number |
| `minor`, `vminor` | 3: `(M, i, j)` | minor |
| `alg`, `cofactor` | 3: `(M, i, j)` | cofactor, (−1)^(i+j) times the minor |
| `identity` | 1 | n×n identity matrix |
| `matrix` | 2: `(rows, cols)` | matrix of zeros |
| `diag` | 1 | square matrix with a vector on its diagonal |
| `mat` | n ≥ 3: `(cells…, rows, cols)` | matrix from its cells, row by row |
| `stack`, `augment` | n ≥ 1 | join blocks top to bottom, side by side |
| `findrows` | 3: `(M, x, k)` | the rows whose column k is x |
| `lsolve` | 2: `(A, b)` | solution of the linear system A·x = b |
| `polyroots` | 1 | the **real** roots of the polynomial with coefficients v[1] + v[2]·x + …, a repeated root as many times as it repeats (`(x−1)³` gives 1, 1, 1). Complex roots are left out without a note, since Quire has no complex numbers: `polyroots([-1; 0; 0; 0; 0; 0; 1])` (x⁶ − 1) gives −1 and 1. A polynomial with no real root is an error |
| `range` | 2 or 3: `(start, end[, step])` | as `start..end`, with a step |
| `sys` | n ≥ 3: `(cells…, rows, cols)` | SMath's system of equations: its cells as a matrix |

Statistics, fitting and interpolation:

| Name | Arguments | Meaning |
|---|---|---|
| `median` | n ≥ 1 | median |
| `var`, `var.p`, `stdev`, `stdev.p` | n ≥ 1 | population variance, standard deviation |
| `Var`, `var.s`, `Stdev`, `stdev.s` | n ≥ 2 values | sample variance, standard deviation |
| `percentile` | 2: `(v, p)` | percentile, p from 0 to 1, interpolated |
| `slope`, `intercept`, `line` | 2: `(vx, vy)` | least-squares line: slope, intercept, both as `[intercept; slope]` |
| `corr` | 2: `(vx, vy)` | correlation coefficient |
| `polyfit` | 3: `(vx, vy, degree)` | least-squares polynomial coefficients |
| `linfit` † | 3: `(vx, vy, F)` | coefficients of a least-squares fit by the functions in F |
| `linterp` | 3: `(vx, vy, x)` | linear interpolation, extended past the ends |
| `cspline`, `pspline`, `lspline` | 2: `(vx, vy)` | spline coefficients: not-a-knot, parabolic and natural ends |
| `interp` | 4: `(vs, vx, vy, x)` | a spline from `cspline`, `pspline` or `lspline` at x |
| `cinterp` | 3: `(vx, vy, x)` | `interp(cspline(vx, vy), vx, vy, x)` |

Sums, calculus and solving:

| Name | Arguments | Meaning |
|---|---|---|
| `sum` † | 4: `(e, i, a, b)` | sum of e for whole i from a to b |
| `prod`, `product` † | 4: `(e, i, a, b)` | product |
| `int` † | 4: `(f, x, a, b)` | definite integral, by adaptive Gauss–Kronrod quadrature (§10.1). With 2 arguments, symbolic only |
| `diff` † | 2 or 3: `(f, x[, n])` | n-th derivative with respect to x, at x's value |
| `lim`, `limit` † | 3: `(f, x, a)` | limit; symbolic only |
| `root`, `solve` † | 4: `(f, x, a, b)` | a root of f (or an equation) with x between a and b |
| `solve` † | 2 or 3: `(f, x[, x0])` | a root near x's value or x0; with a vector of unknowns, a system of equations |
| `find`, `Find`, `minerr`, `Minerr` | n ≥ 1 names | a solve block's last line only (§4.10 of the file format) |
| `minimize`, `Minimize`, `minimise`, `maximize`, `Maximize`, `maximise` | an expression or function, then n ≥ 1 names | a solve block's last line only |
| `rkfixed`, `Rkadapt` † | 5: `(y0, t0, t1, n, D)` | ODE solution in n steps: fixed-step Runge–Kutta, adaptive |

Programs:

| Name | Arguments | Meaning |
|---|---|---|
| `if` † | 2 or 3: `(c, a[, b])` | a when c is true, else b (0 without b) |
| `block` † | n ≥ 0 | each argument in turn; the value is the last (0 if none) |
| `for` † | 3: `(i, list, body)` | body for each element i of list |
| `for` † | 4: `(init, cond, step, body)` | loop in the style of C |
| `while` † | 2: `(cond, body)` | body while cond is true |
| `IsDefined` † | 1 | 1 when the name has a value here, else 0 |
| `error` | 1 | stops with the given message |
| `eval` | 1 | its argument's value |

Strings, units and data:

| Name | Arguments | Meaning |
|---|---|---|
| `num2str`, `str2num` | 1 | number to text, text to number |
| `concat` | n ≥ 0 strings | strings joined |
| `strlen` | 1 | number of characters |
| `IsString` | 1 | 1 for a string, else 0 |
| `UnitsOf` | 1 | the units of a number |
| `importData`, `importData.`*anything* | 1 to 3: `(file[, sheet[, range]])` | cells of a spreadsheet carried in the document |

Symbolic only, on a line that shows `→` (`symbolic/mod.rs`): `expand(e)`, `simplify(e)`, `factor(e)`, `subs(e, x, v)` and `substitute(e, x, v)`, `series(f, x, x0, n)` and `taylor(f, x, x0, n)`, `lim(f, x, a)` and `limit(f, x, a)`, `int(f, x)` and `int(f, x, a, b)`, `diff(f, x[, n])`, and `solve(equation, x)` or `solve([equations], [unknowns])`. A function of the document is expanded into the formula; any other call stays as written.

### 10.1 Integrals and the symbolic rules

**Numeric `int(f, x, a, b)`** (`=`) splits the range into 64 equal panels, applies a 15-point Gauss–Kronrod rule to each and halves the panel with the largest error estimate until the total error is within the larger of 10⁻¹⁰ of the result and 10⁻¹² of ∫|f|. The end points are never sampled, so an integrable singularity there (`int(1/sqrt(x), x, 0, 1)` = 2, `int(ln(x), x, 0, 1)` = −1) is fine. Either limit may be `∞`/`inf` (or `-∞`): the range is mapped onto a finite one, and an infinite limit takes the units of the other. Reversed limits give the negative; a plain `0` limit takes the other limit's units. An integral that does not converge (`int(1/x, x, 0, 1)`, or one that oscillates faster than the panels can follow) is an error, "the integral did not converge; it may diverge or oscillate too fast". A singularity at an end that is not 0 (`int(1/sqrt(1-x), x, 0, 1)`) can only be approached to within rounding of `x`, so those results are good to about 10⁻⁶, not 10⁻¹⁰. A peak narrower than a 64th of the range can be missed.

**Symbolic definite integrals** (`→`) put the limits into the antiderivative only where that is valid. For limits that are numbers, the integrand is checked on the range first: a pole inside it or at an end (a zero of a denominator, `tan` at π/2) where the integral does not converge is an error that names it ("the integral diverges: 1/x^2 has a pole at x = 0"); an even root or logarithm of a negative number is an error ("the integrand is not real…"); an integrable singularity inside the range, or an antiderivative that would show the logarithm of a negative number (`int(1/x, x, -2, -1)`), gives the number from the numeric rule instead of a formula. The poles of a rational integrand are found from the roots of its denominator; for any other integrand they are looked for by sampling, so the formula's value is also compared with the numeric rule, and one that can't be confirmed is an error that says so rather than a number that may be wrong. A result that is a logarithm of a negative number or a non-real power is never shown. With names for limits (`int(1/x, x, 1, a)`) there is nothing to check and the usual formula is given.

**Names in `→` are taken as positive, and `solve` returns every real solution.** In symbolic mode a name is a symbol that stands for a positive real number, as a length or a stiffness is, so simplification may use that: `sqrt(x^2) →` and `(x^2)^(1/2) →` are `x`. This is a rule about simplifying only: `solve` is solving, not simplifying, and gives all the real solutions of the equation whatever the sign of the unknown (`solve(x^2 == 4, x) →` is `[-2; 2]`, `solve(x^2 == a^2, x) →` is `[-a; a]`).

**Limits** are two-sided. When the limit from the left differs from the limit from the right (`lim(abs(x)/x, x, 0)`, `lim(1/x, x, 0)`) there is no limit and the result is an error saying so; `sign(0)` is never left in a result. **Division by zero** in `→` (`1/0`, `0^-1`, a denominator that simplifies to 0) is an error, as it is for `=`, never `NaN`. `inf` and `infinity` mean ∞ in `→` as they do for `=` (§9.3).

Recognised and refused, each with a message that says what to write instead (`special::unsupported`): `random`, `eigenvals`, `numden`, `wfile`, `rfile`, `dfile`, `ImportData`, `last`, `lookup`, `SetUnits`.

Formulas in table cells (`=SUM(B2:B4)`) are a different, spreadsheet language (`crates/quire-eval/src/sheet`), not this syntax.

## 11. Canonical form

`crates/quire-ast/src/printer.rs` writes a tree in canonical form. Quire stores a formula typed as text as it was typed; it writes the canonical form for formulas edited in 2D (`app/src/mathLinear.ts` is a port of the printer), for formulas it rewrites (§8, and §5 rule 8 of the file format), and for results. The SMath importer writes the same form (`crates/quire-smath/src/math.rs`). Writers that make their own text should write this form, so their documents diff cleanly against Quire's.

### 11.1 Spelling

- Numbers, names, quoted units (`'m`) and marked constants (`#G`) exactly as in the tree; numbers as typed.
- Every operator in its canonical spelling (§3.8): `≡`, `≠`, `≤`, `≥`, `*`, `-`, `/`, `:=`. No alias is written.
- Strings with JSON's escapes: `\"`, `\\`, `\n`, `\r`, `\t`, `\b`, `\f`, `\u00XX` for other control characters below U+0020; every other character as itself, `/` included.

### 11.2 Spacing

| Construct | Written |
|---|---|
| `:=` `≡` | one space each side: `x := 2` |
| `or` `and` | one space each side |
| `not` | `not ` before its operand |
| comparisons | one space each side: `a ≤ b` |
| `+` `-` `±` `%` | one space each side: `a + b`, `a % b` |
| `*` `/` | no spaces: `q*L^2/8` |
| unary `-` `+` `±` | no space: `-x` |
| `^` `..` `!` | no spaces: `x^2`, `1..10`, `n!` |
| value and its unit | one space: `5.1 'm`, `2 x`, `10^-4 m^3` |
| calls, indices | `f(a, b)`, `v[i, j]`: `, ` between arguments |
| matrices of up to 6 cells | `[a, b; c, d]`: `, ` between cells, `; ` between rows |
| larger matrices | `[`, a line break, each row on its own line indented by two spaces, rows ending in `;` except the last, a line break, `]` |

### 11.3 Parentheses

Parentheses typed by the user are part of the tree (`Paren`) and always written. The printer adds parentheses only where the tree could not be read back otherwise:

- an operand looser than its operator: `(a + b)*c`; a right operand of a left-associative operator at the same level: `a - (b - c)`; a power's base that isn't a postfix expression or tighter;
- an exponent that would end in a value with its unit: `10^(2 m)`, so it doesn't read as `10^2 m` (§4.4);
- a value with its unit as the base of a power, the operand of `!`, or the base of an index: `(5 'm)^2`.

The last rule means that `2 x!` and `5 'm[1]`, which the parser reads as a postfix applied to the pair (§4.3), print as `(2 x)!` and `(5 'm)[1]`, which parse to the same tree with a `Paren` node added. The meaning is the same. Write the parentheses to avoid the difference.

```quire-expr
q*L^2/8
(a + b)*c
x - (y - z)
-x^2
r.tube := sqrt((D^2 + d.tube^2))/4
F.cr := (0.658^(F.y/F.e))*F.y
L.vão.max := max([L.vão.x, L.vão.y])
k := 1/150*'mm/'kgf
a·b×c÷d
a⋅b
a ≔ 1
1 − 2
σ′ := τ′.xy^2 + f″(x)
F := G*#G
E := #k.B*T
```

## 12. Reading text written by another version

### 12.1 Syntax a reader doesn't know

A newer version may add syntax that an older reader can't parse. Where a rule of meaning changed, Quire upgrades the text when it opens the document, so it computes as it did (§8). A reader, and Quire as one, handles an expression it can't parse like this (`Worksheet::run` in `crates/quire-eval/src/worksheet.rs`, `RegionView` in `crates/quire-service/src/lib.rs`):

- it keeps the text exactly as it is and writes it back unchanged when it saves the document; it never drops or rewrites it (the name passes of §8 skip it too);
- the region defines nothing, and shows the parse error as its result. Lines below that use its names find them not defined;
- the formula is drawn as typed text, beside the error. While the line is being edited in the app, a lenient parse (`parse_lenient` in `parser.rs`) draws as much of it as makes sense, missing parts as empty slots and open brackets closed; that preview is never worked out or stored.

The same applies to a text that is simply wrong, such as an unfinished line saved as it was: documents may contain expressions that don't parse, and readers must accept them.

A name or function the reader doesn't know parses, and is an error only when it is worked out ("not defined", "not a known function", "unknown unit").

### 12.2 Inline math in text

Inline math in a text region (`` $`A.net =` ``, §4.4 of the file format) is an expression followed by an optional request for its result: a trailing `=` asks for its value, and a trailing `→` or `->` asks for it worked out symbolically. The marker is removed, with the whitespace before it, before the rest is parsed (`split_show` and `split_symbolic` in `crates/quire-service/src/lib.rs`). A trailing `=` right after `=`, `:`, `<`, `>`, `!` or `≠` is not a marker, so `a ==` and `a <=` are not read as asking for a value.

## 13. Invalid text

Each line below must fail to parse.

```quire-expr-invalid
x = 2
a->b
a → b
x m
2 x y
sin x
2(3)
(a)(b)
5 m s
5 m^2 s
2 'm 's
x^y m
a..b..c
a < b..c..d
(a..b..c)
a + not b
a < not b
-not a
not
a :=
:= 3
(1 + 2
[1, 2; 3]
[]
[1, 2,]
[1;]
v[1; 2]
f(1,)
5 '
' m
2 # G
#2
A.
1..
2e+
"unterminated
"bad \x escape"
"\ud83d"
x := 2 @ 3
a && b
a || b
{1}
1 2
'm 's
f(x) 'm
```
