use crate::expr::{self, Expr};
use std::borrow::Cow;

#[derive(Debug)]

pub(crate) enum Part {
    Literal(String),
    Input(usize),
    Expression { tree: Expr, decimals: Option<u32> },
}

#[derive(Debug, Default)]
pub(crate) struct Template(pub Vec<Part>);

impl Template {
    pub fn parse(
        source: &str,
        string_input: impl Fn(&str) -> Option<usize>,
    ) -> Result<Self, String> {
        let mut parts = Vec::new();
        let mut literal = String::new();
        let mut offset = 0;
        while let Some(dollar) = source[offset..].find('$') {
            let start = offset + dollar;
            literal.push_str(&source[offset..start]);
            if source[start..].starts_with("$${") {
                literal.push_str("${");
                offset = start + 3;
                continue;
            }
            if !source[start..].starts_with("${") {
                literal.push('$');
                offset = start + 1;
                continue;
            }
            if !literal.is_empty() {
                parts.push(Part::Literal(std::mem::take(&mut literal)));
            }
            let expr_start = start + 2;
            let rest = &source[expr_start..];
            let mut depth = 0;
            let mut ternaries = 0;
            let mut last_colon = None;
            let mut tokens = rest.bytes().enumerate();
            let mut quote = None;
            let close = loop {
                let Some((i, byte)) = tokens.next() else {
                    return Err(at_offset(source, start, "Unclosed template"));
                };
                if let Some(delimiter) = quote {
                    if byte == b'\\' {
                        tokens.next();
                    } else if byte == delimiter {
                        quote = None;
                    }
                    continue;
                }
                match byte {
                    b'\'' | b'"' => quote = Some(byte),
                    b'}' => break i,
                    b'(' => depth += 1,
                    b')' if depth > 0 => depth -= 1,
                    b'?' if depth == 0 => ternaries += 1,
                    b':' if depth == 0 => {
                        if ternaries > 0 {
                            ternaries -= 1;
                        } else {
                            last_colon = Some(i);
                        }
                    }
                    _ => {}
                }
            };
            let inner = &rest[..close];
            if let Some(index) = string_input(inner) {
                parts.push(Part::Input(index));
                offset = expr_start + close + 1;
                continue;
            }
            let (expression, decimals) = if let Some(colon) = last_colon {
                let spec = inner[colon + 1..].trim().as_bytes();
                let [digit @ b'0'..=b'6'] = spec else {
                    return Err(at_offset(
                        source,
                        expr_start + colon + 1,
                        "Expected a format specifier from :0 to :6",
                    ));
                };
                (&inner[..colon], Some(u32::from(digit - b'0')))
            } else {
                (inner, None)
            };
            if expression.trim().is_empty() {
                return Err(at_offset(source, expr_start, "Empty template expression"));
            }
            let tree = expr::parse(expression)
                .map_err(|error| at_offset(source, expr_start + error.offset, &error.message))?;
            parts.push(Part::Expression { tree, decimals });
            offset = expr_start + close + 1;
        }
        literal.push_str(&source[offset..]);
        if !literal.is_empty() {
            parts.push(Part::Literal(literal));
        }
        Ok(Self(parts))
    }

    pub fn resolve<'a, 'input: 'a>(
        &'a self,
        mut eval: impl FnMut(&Expr) -> f64,
        input: impl Fn(usize) -> &'input str,
    ) -> Cow<'a, str> {
        match self.0.as_slice() {
            [] => Cow::Borrowed(""),
            [Part::Literal(text)] => Cow::Borrowed(text),
            [Part::Input(index)] => Cow::Borrowed(input(*index)),
            parts => {
                let mut resolved = String::new();
                for part in parts {
                    match part {
                        Part::Literal(text) => resolved.push_str(text),
                        Part::Input(index) => resolved.push_str(input(*index)),
                        Part::Expression { tree, decimals } => {
                            resolved.push_str(&format_number(eval(tree), *decimals));
                        }
                    }
                }
                Cow::Owned(resolved)
            }
        }
    }
}

fn at_offset(source: &str, offset: usize, message: &str) -> String {
    let offset = source[..source.floor_char_boundary(offset)]
        .encode_utf16()
        .count();
    format!("{message} at offset {offset}.")
}

fn format_number(value: f64, decimals: Option<u32>) -> String {
    let value = if value.is_finite() { value } else { 0.0 };
    let magnitude = value.abs();
    if magnitude >= 1e21 {
        return format!("{value:e}").replace('e', "e+");
    }
    let precision = decimals.unwrap_or(3);
    let power = 10u128.pow(precision);
    // Round the exact binary rational, with ties away from zero as in toFixed.
    // Multiplying in f64 would round some values across the half-way point.
    let bits = magnitude.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32;
    let fraction = bits & ((1 << 52) - 1);
    let (significand, shift) = if exponent == 0 {
        (fraction, -1074)
    } else {
        (fraction | (1 << 52), exponent - 1075)
    };
    let scaled = u128::from(significand) * power;
    let rounded = if shift >= 0 {
        scaled << shift
    } else if shift <= -128 {
        0
    } else {
        let half = 1u128 << (-shift - 1);
        (scaled + half) >> -shift
    };
    let sign = if value < 0.0 && rounded != 0 { "-" } else { "" };
    let whole = rounded / power;
    let fraction = rounded % power;
    if precision == 0 || (decimals.is_none() && fraction == 0) {
        return format!("{sign}{whole}");
    }
    let suffix = format!("{fraction:0width$}", width = precision as usize);
    let suffix = if decimals.is_some() {
        &suffix
    } else {
        suffix.trim_end_matches('0')
    };
    format!("{sign}{whole}.{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escape_quotes_and_ternary_colons() {
        let text = Template::parse(r#"é $${literal} ${state("x:y}", "b") ? 2 : 1:2}"#, |_| {
            None
        })
        .unwrap();
        assert_eq!(text.resolve(|_| 1.25, |_| ""), "é ${literal} 1.25");
        assert!(Template::parse("😀 ${3:9}", |_| None)
            .unwrap_err()
            .contains("offset 7"));
    }

    #[test]
    fn fixed_rounding_matches_the_reference() {
        for (value, decimals, expected) in [
            (1.125, Some(2), "1.13"),
            (-1.125, Some(2), "-1.13"),
            (2.675, Some(2), "2.67"),
            (-0.0049, Some(2), "0.00"),
            (1.2301, None, "1.23"),
            (1e21, Some(2), "1e+21"),
        ] {
            assert_eq!(format_number(value, decimals), expected);
        }
    }
}
