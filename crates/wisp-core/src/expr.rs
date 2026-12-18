use crate::geometry::lerp;
use crate::limits;
use std::f64::consts::PI;

#[derive(Clone, Debug)]
pub struct Expr {
    pub offset: usize,
    pub kind: Kind,
    height: usize,
}

impl Expr {
    fn new(offset: usize, kind: Kind) -> Result<Self, Error> {
        let children = match &kind {
            Kind::Unary(_, a) => a.height + 1,
            Kind::Binary(_, a, b) => a.height.max(b.height) + 1,
            Kind::Choose(a, b, c) => a.height.max(b.height).max(c.height) + 1,
            Kind::Call(_, args) => args.iter().map(|a| a.height + 1).max().unwrap_or(0),
            _ => 0,
        };
        if children > limits::EXPRESSION_DEPTH {
            return Err(error(offset, "Expression nesting exceeds 64 levels"));
        }
        Ok(Self {
            offset,
            kind,
            height: children,
        })
    }
}
#[derive(Clone, Debug)]
pub enum Kind {
    Number(f64),
    Text(String),
    Name(String),
    Unary(Op, Box<Expr>),
    Binary(Op, Box<Expr>, Box<Expr>),
    Choose(Box<Expr>, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Not,
    Less,
    Le,
    Greater,
    Ge,
    Eq,
    Ne,
    And,
    Or,
}
impl Op {
    fn precedence(self) -> u8 {
        match self {
            Self::Or => 1,
            Self::And => 2,
            Self::Eq | Self::Ne => 3,
            Self::Less | Self::Le | Self::Greater | Self::Ge => 4,
            Self::Add | Self::Sub => 5,
            Self::Mul | Self::Div | Self::Mod => 6,
            Self::Not => 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Number(f64),
    Text(String),
    Name(String),
    Op(Op),
    Left,
    Right,
    Comma,
    Question,
    Colon,
    End,
}

#[derive(Clone, Debug)]
pub struct Error {
    pub offset: usize,
    pub message: &'static str,
}
fn error(offset: usize, message: &'static str) -> Error {
    Error { offset, message }
}

fn lex(source: &str) -> Result<Vec<(usize, Token)>, Error> {
    let bytes = source.as_bytes();
    let mut tokens = Vec::new();
    let mut end = 0;
    while end < bytes.len() {
        let start = end;
        let byte = bytes[end];
        end += 1;
        let token = match byte {
            b if b.is_ascii_whitespace() => continue,
            b'0'..=b'9' | b'.' => {
                while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                    end += 1;
                }
                if byte != b'.' && bytes.get(end) == Some(&b'.') {
                    end += 1;
                    while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                        end += 1;
                    }
                }
                if matches!(bytes.get(end), Some(b'e' | b'E')) {
                    end += 1;
                    if matches!(bytes.get(end), Some(b'+' | b'-')) {
                        end += 1;
                    }
                    while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                        end += 1;
                    }
                }
                let number = source[start..end]
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| error(start, "Expected a finite number"))?;
                Token::Number(number)
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                while bytes
                    .get(end)
                    .is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.'))
                {
                    end += 1;
                }
                match &source[start..end] {
                    "true" => Token::Number(1.0),
                    "false" => Token::Number(0.0),
                    name => Token::Name(name.to_owned()),
                }
            }
            b'\'' | b'"' => {
                let quote = byte as char;
                let mut string = String::new();
                loop {
                    let ch = source[end..]
                        .chars()
                        .next()
                        .ok_or_else(|| error(start, "Unclosed string"))?;
                    end += ch.len_utf8();
                    if ch == quote {
                        break;
                    }
                    if ch == '\\' {
                        let escaped = source[end..]
                            .chars()
                            .next()
                            .ok_or_else(|| error(start, "Unclosed string escape"))?;
                        end += escaped.len_utf8();
                        string.push(match escaped {
                            'n' => '\n',
                            'r' => '\r',
                            't' => '\t',
                            other => other,
                        });
                    } else {
                        string.push(ch);
                    }
                }
                Token::Text(string)
            }
            b'(' => Token::Left,
            b')' => Token::Right,
            b',' => Token::Comma,
            b'?' => Token::Question,
            b':' => Token::Colon,
            b'+' => Token::Op(Op::Add),
            b'-' => Token::Op(Op::Sub),
            b'*' => Token::Op(Op::Mul),
            b'/' => Token::Op(Op::Div),
            b'%' => Token::Op(Op::Mod),
            b if matches!(
                (b, bytes.get(end)),
                (b'!', Some(b'='))
                    | (b'<', Some(b'='))
                    | (b'>', Some(b'='))
                    | (b'=', Some(b'='))
                    | (b'&', Some(b'&'))
                    | (b'|', Some(b'|'))
            ) =>
            {
                end += 1;
                Token::Op(match b {
                    b'!' => Op::Ne,
                    b'<' => Op::Le,
                    b'>' => Op::Ge,
                    b'=' => Op::Eq,
                    b'&' => Op::And,
                    _ => Op::Or,
                })
            }
            b'!' => Token::Op(Op::Not),
            b'<' => Token::Op(Op::Less),
            b'>' => Token::Op(Op::Greater),
            _ => return Err(error(start, "Unexpected character")),
        };
        tokens.push((start, token));
    }
    tokens.push((end, Token::End));
    Ok(tokens)
}

struct Parser {
    tokens: std::vec::IntoIter<(usize, Token)>,
    look: (usize, Token),
}
impl Parser {
    fn take(&mut self) -> (usize, Token) {
        let next = self.tokens.next().unwrap_or((self.look.0, Token::End));
        std::mem::replace(&mut self.look, next)
    }
    fn expect(&mut self, token: Token, message: &'static str) -> Result<(), Error> {
        if self.look.1 != token {
            return Err(error(self.look.0, message));
        }
        self.take();
        Ok(())
    }
    fn expression(&mut self, minimum: u8, depth: usize) -> Result<Expr, Error> {
        if depth > limits::EXPRESSION_DEPTH {
            return Err(error(self.look.0, "Expression nesting exceeds 64 levels"));
        }
        let (offset, token) = self.take();
        let kind = match token {
            Token::Number(n) => Kind::Number(n),
            Token::Text(s) => Kind::Text(s),
            Token::Name(name) if self.look.1 == Token::Left => {
                self.take();
                let mut args = Vec::new();
                if self.look.1 != Token::Right {
                    loop {
                        args.push(self.expression(0, depth + 1)?);
                        if self.look.1 != Token::Comma {
                            break;
                        }
                        self.take();
                    }
                }
                self.expect(Token::Right, "Expected ')' after arguments")?;
                Kind::Call(name, args)
            }
            Token::Name(name) => Kind::Name(name),
            Token::Op(op @ (Op::Add | Op::Sub | Op::Not)) => {
                Kind::Unary(op, Box::new(self.expression(7, depth + 1)?))
            }
            Token::Left => {
                let inner = self.expression(0, depth + 1)?;
                self.expect(Token::Right, "Expected ')' after expression")?;
                inner.kind
            }
            _ => return Err(error(offset, "Expected an expression")),
        };
        let mut left = Expr::new(offset, kind)?;
        while let Token::Op(op) = self.look.1 {
            if op.precedence() == 0 || op.precedence() < minimum {
                break;
            }
            let (offset, _) = self.take();
            let right = self.expression(op.precedence() + 1, depth + 1)?;
            left = Expr::new(offset, Kind::Binary(op, Box::new(left), Box::new(right)))?;
        }
        if minimum == 0 && self.look.1 == Token::Question {
            let (offset, _) = self.take();
            let yes = self.expression(0, depth + 1)?;
            self.expect(Token::Colon, "Expected ':' in conditional")?;
            let no = self.expression(0, depth + 1)?;
            left = Expr::new(
                offset,
                Kind::Choose(Box::new(left), Box::new(yes), Box::new(no)),
            )?;
        }
        Ok(left)
    }
}

pub fn parse(source: &str) -> Result<Expr, Error> {
    if source
        .encode_utf16()
        .take(limits::EXPRESSION_LENGTH + 1)
        .count()
        > limits::EXPRESSION_LENGTH
    {
        return Err(error(0, "Expression exceeds 4000 characters"));
    }
    let mut parser = Parser {
        tokens: lex(source)?.into_iter(),
        look: (0, Token::End),
    };
    parser.take();
    let expr = parser.expression(0, 0)?;
    parser.expect(Token::End, "Unexpected token after expression")?;
    Ok(expr)
}

pub const GLOBALS: &[&str] = &[
    "time",
    "dt",
    "pointer.x",
    "pointer.y",
    "pointer.present",
    "pointer.inside",
    "pointer.down",
    "pointer.vx",
    "pointer.vy",
    "pointer.speed",
    "pointer.idle",
];
pub const STATE_NAMES: &[&str] = &["state.time", "state.loops", "state.done"];
pub const BUILTINS: &[&str] = &[
    "min",
    "max",
    "clamp",
    "abs",
    "sign",
    "floor",
    "ceil",
    "round",
    "sqrt",
    "pow",
    "sin",
    "cos",
    "tan",
    "atan2",
    "deg",
    "rad",
    "lerp",
    "map",
    "smoothstep",
    "step",
    "dist",
    "noise",
    "is",
    "mix",
    "wx",
    "wy",
    "lookX",
    "lookY",
    "aimX",
    "aimY",
    "prop",
    "rand",
];

pub fn signature(name: &str) -> Option<(usize, usize, usize)> {
    // Minimum arguments, maximum arguments, number of leading string arguments.
    Some(match name {
        "min" | "max" => (2, usize::MAX, 0),
        "clamp" | "lerp" | "smoothstep" => (3, 3, 0),
        "map" => (5, 5, 0),
        "dist" => (4, 4, 0),
        "pow" | "atan2" | "step" => (2, 2, 0),
        "abs" | "sign" | "floor" | "ceil" | "round" | "sqrt" | "sin" | "cos" | "tan" | "deg"
        | "rad" | "noise" => (1, 1, 0),
        "is" | "mix" => (2, 2, 2),
        "wx" | "wy" | "prop" => (1, 1, 1),
        "lookX" | "lookY" => (3, 3, 1),
        "aimX" | "aimY" => (5, 5, 1),
        "rand" => (0, 0, 0),
        _ => return None,
    })
}

pub trait Environment {
    fn name(&mut self, name: &str) -> f64;
    fn state(&mut self, _layer: &str, _state: &str, _mix: bool) -> f64 {
        0.0
    }
    fn world(&mut self, _id: &str) -> [f64; 2] {
        [0.0; 2]
    }
    fn property(&mut self, _path: &str) -> f64 {
        0.0
    }
    fn random(&mut self) -> f64 {
        0.0
    }
    fn seed(&self) -> u32 {
        0
    }
    /// Whether the string input `name` currently holds exactly `text` (SPEC §20). Anything that is
    /// not a string input never does.
    fn text_equals(&mut self, _name: &str, _text: &str) -> bool {
        false
    }
}

pub fn truth(value: bool) -> f64 {
    u8::from(value).into()
}
pub fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}
pub fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    if a == b {
        return truth(x >= a);
    }
    let t = clamp((x - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

impl Expr {
    pub fn walk(&self, visit: &mut impl FnMut(&Expr)) {
        visit(self);
        match &self.kind {
            Kind::Unary(_, a) => a.walk(visit),
            Kind::Binary(_, a, b) => {
                a.walk(visit);
                b.walk(visit);
            }
            Kind::Choose(a, b, c) => {
                a.walk(visit);
                b.walk(visit);
                c.walk(visit);
            }
            Kind::Call(_, args) => args.iter().for_each(|arg| arg.walk(visit)),
            _ => {}
        }
    }

    /// The input name and literal of `name == "text"` / `name != "text"`, in either order.
    pub fn string_comparison(&self) -> Option<(&str, &str)> {
        match &self.kind {
            Kind::Binary(Op::Eq | Op::Ne, a, b) => match (&a.kind, &b.kind) {
                (Kind::Name(name), Kind::Text(text)) | (Kind::Text(text), Kind::Name(name)) => {
                    Some((name, text))
                }
                _ => None,
            },
            _ => None,
        }
    }

    pub fn text(&self) -> Option<&str> {
        if let Kind::Text(text) = &self.kind {
            Some(text)
        } else {
            None
        }
    }

    pub fn eval(&self, env: &mut impl Environment) -> f64 {
        match &self.kind {
            Kind::Number(n) => *n,
            Kind::Text(_) => 0.0,
            Kind::Name(name) => env.name(name),
            Kind::Unary(op, arg) => {
                let value = arg.eval(env);
                match op {
                    Op::Not => truth(value == 0.0),
                    Op::Sub => -value,
                    _ => value,
                }
            }
            Kind::Binary(Op::And, a, b) => truth(a.eval(env) != 0.0 && b.eval(env) != 0.0),
            Kind::Binary(Op::Or, a, b) => truth(a.eval(env) != 0.0 || b.eval(env) != 0.0),
            Kind::Binary(op, ..) if self.string_comparison().is_some() => {
                let (name, text) = self.string_comparison().unwrap_or_default();
                truth(env.text_equals(name, text) == (*op == Op::Eq))
            }
            Kind::Binary(op, a, b) => {
                let (a, b) = (a.eval(env), b.eval(env));
                match op {
                    Op::Add => a + b,
                    Op::Sub => a - b,
                    Op::Mul => a * b,
                    Op::Div => {
                        if b == 0.0 {
                            0.0
                        } else {
                            a / b
                        }
                    }
                    Op::Mod => {
                        if b == 0.0 {
                            0.0
                        } else {
                            a % b
                        }
                    }
                    Op::Less => truth(a < b),
                    Op::Le => truth(a <= b),
                    Op::Greater => truth(a > b),
                    Op::Ge => truth(a >= b),
                    Op::Eq => truth(a == b),
                    Op::Ne => truth(a != b),
                    Op::And | Op::Or | Op::Not => unreachable!(),
                }
            }
            Kind::Choose(condition, a, b) => {
                if condition.eval(env) != 0.0 {
                    a.eval(env)
                } else {
                    b.eval(env)
                }
            }
            Kind::Call(name, args) => evaluate_call(env, name, args),
        }
    }
}

fn evaluate_call(env: &mut impl Environment, name: &str, args: &[Expr]) -> f64 {
    let Some((min, max, _)) = signature(name) else {
        return 0.0;
    };
    if args.len() < min || args.len() > max {
        return 0.0;
    }
    let text = |i: usize| args[i].text().unwrap_or("");
    match name {
        "rand" => return env.random(),
        "is" | "mix" => return env.state(text(0), text(1), name == "mix"),
        "prop" => return env.property(text(0)),
        "wx" | "wy" => return env.world(text(0))[usize::from(name == "wy")],
        "lookX" | "lookY" | "aimX" | "aimY" => {
            let (target, maximum, falloff) = if name.starts_with("aim") {
                (
                    [args[1].eval(env), args[2].eval(env)],
                    args[3].eval(env),
                    args[4].eval(env),
                )
            } else {
                let maximum = args[1].eval(env);
                let falloff = args[2].eval(env);
                (
                    [env.name("pointer.x"), env.name("pointer.y")],
                    maximum,
                    falloff,
                )
            };
            let [x, y] = env.world(text(0));
            let delta = [target[0] - x, target[1] - y];
            let distance = delta[0].hypot(delta[1]);
            if distance == 0.0 {
                return 0.0;
            }
            return delta[usize::from(name.ends_with('Y'))] / distance
                * (maximum * smoothstep(0.0, falloff, distance));
        }
        "min" | "max" => {
            let mut values = args.iter().map(|arg| arg.eval(env));
            let first = values.next().unwrap_or(0.0);
            return if name == "min" {
                values.fold(first, f64::min)
            } else {
                values.fold(first, f64::max)
            };
        }
        _ => {}
    }
    let mut values = [0.0; 5];
    for (value, arg) in values.iter_mut().zip(args) {
        *value = arg.eval(env);
    }
    let [a, b, c, d, e] = values;
    match name {
        "clamp" => clamp(a, b, c),
        "abs" => a.abs(),
        "sign" => {
            if a == 0.0 {
                a
            } else {
                a.signum()
            }
        }
        "floor" => a.floor(),
        "ceil" => a.ceil(),
        "round" => (a + 0.5).floor(),
        "sqrt" => a.max(0.0).sqrt(),
        "pow" => a.powf(b),
        "sin" => a.sin(),
        "cos" => a.cos(),
        "tan" => a.tan(),
        "atan2" => a.atan2(b),
        "deg" => a * (180.0 / PI),
        "rad" => a * (PI / 180.0),
        "lerp" => lerp(a, b, c),
        "map" => lerp(
            d,
            e,
            if b == c {
                0.0
            } else {
                clamp((a - b) / (c - b), 0.0, 1.0)
            },
        ),
        "smoothstep" => smoothstep(a, b, c),
        "step" => truth(b >= a),
        "dist" => (c - a).hypot(d - b),
        "noise" => noise(a, env.seed()),
        _ => 0.0,
    }
}

pub fn js_seed(n: f64) -> u32 {
    if n.is_finite() {
        n.trunc().rem_euclid(4_294_967_296.0) as u32
    } else {
        0
    }
}
pub fn hash(text: &str) -> u32 {
    text.encode_utf16().fold(2_166_136_261, |hash, unit| {
        (hash ^ u32::from(unit)).wrapping_mul(16_777_619)
    })
}
pub fn noise(x: f64, seed: u32) -> f64 {
    let i = x.floor();
    let t = x - i;
    let lattice = |i: f64| {
        let h = js_seed(i)
            .wrapping_mul(374_761_393)
            .wrapping_add(seed.wrapping_mul(668_265_263));
        let h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
        f64::from(h ^ (h >> 16)) / 2_147_483_647.5 - 1.0
    };
    lerp(lattice(i), lattice(i + 1.0), t * t * (3.0 - 2.0 * t))
}

#[derive(Clone, Debug)]
pub(crate) struct Rng(u32);
impl Rng {
    pub(crate) fn new(seed: u32) -> Self {
        Self(if seed == 0 { 0x6d2b79f5 } else { seed })
    }
    pub(crate) fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = (self.0 ^ (self.0 >> 15)).wrapping_mul(1 | self.0);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
    pub(crate) fn range(&mut self, value: &crate::model::Range) -> f64 {
        match *value {
            crate::model::Range::Fixed(n) => n,
            crate::model::Range::Between([a, b]) => lerp(a, b, self.next()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Env(Vec<String>);
    impl Environment for Env {
        fn name(&mut self, name: &str) -> f64 {
            self.0.push(name.into());
            1.0
        }
    }
    #[test]
    fn precedence_conditionals_and_trigger_short_circuit() {
        let mut env = Env(vec![]);
        assert_eq!(
            parse("a || b ? 2 * (3 + 4) - 3 : c")
                .unwrap()
                .eval(&mut env),
            11.0
        );
        assert_eq!(env.0, ["a"]);
        assert!(parse("3 +").is_err());
        assert!(parse("prop('unterminated)").is_err());
    }
    #[test]
    fn string_inputs_compare_with_literals_in_either_order() {
        struct Texts;
        impl Environment for Texts {
            fn name(&mut self, _name: &str) -> f64 {
                0.0
            }
            fn text_equals(&mut self, name: &str, text: &str) -> bool {
                name == "pose" && text == "wave"
            }
        }
        let eval = |source: &str| parse(source).unwrap().eval(&mut Texts);
        assert_eq!(eval("pose == \"wave\""), 1.0);
        assert_eq!(eval("'wave' == pose"), 1.0);
        assert_eq!(eval("pose != \"wave\""), 0.0);
        assert_eq!(eval("pose == \"idle\""), 0.0);
        assert_eq!(eval("pose != 'idle' && 1"), 1.0);
        assert_eq!(eval("other == \"wave\""), 0.0);
    }
    #[test]
    fn random_sequences_match_the_reference_stream() {
        let mut rng = Rng::new(1);
        assert_eq!(rng.next(), 0.6270739405881613);
        assert_eq!(rng.next(), 0.002735721180215478);
        assert_eq!(rng.range(&crate::model::Range::Fixed(3.0)), 3.0);
    }
}
