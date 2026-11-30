use crate::model::Rgba;

pub fn parse_color(source: &str) -> Option<Rgba> {
    let source = source.trim();
    if let Some(hex) = source.strip_prefix('#') {
        if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        let byte = |start, end| u8::from_str_radix(&hex[start..end], 16).ok();
        let rgba = match hex.len() {
            3 => [17 * byte(0, 1)?, 17 * byte(1, 2)?, 17 * byte(2, 3)?, 255],
            6 | 8 => [
                byte(0, 2)?,
                byte(2, 4)?,
                byte(4, 6)?,
                if hex.len() == 8 { byte(6, 8)? } else { 255 },
            ],
            _ => return None,
        };
        return Some(rgba.map(|channel| f64::from(channel) / 255.0));
    }
    let (function, args) = source.split_once('(')?;
    let args = args.strip_suffix(')')?;
    if !function.eq_ignore_ascii_case("rgb") && !function.eq_ignore_ascii_case("rgba") {
        return None;
    }
    let mut channels = [0.0, 0.0, 0.0, 1.0];
    let commas = args.contains(',');
    let (rgb, alpha) = if commas {
        if args.contains('/') {
            return None;
        }
        let mut parts = args.split(',').map(str::trim);
        let rgb = [parts.next()?, parts.next()?, parts.next()?];
        let alpha = parts.next();
        if parts.next().is_some() {
            return None;
        }
        (rgb, alpha)
    } else {
        let (rgb, alpha) = args
            .split_once('/')
            .map_or((args, None), |(rgb, a)| (rgb, Some(a.trim())));
        let mut parts = rgb.split_ascii_whitespace();
        let rgb = [parts.next()?, parts.next()?, parts.next()?];
        if parts.next().is_some() {
            return None;
        }
        (rgb, alpha)
    };
    if function.eq_ignore_ascii_case("rgba") && alpha.is_none() {
        return None;
    }
    for (channel, input) in channels[..3].iter_mut().zip(rgb) {
        *channel = component(input, 255.0)?;
    }
    if let Some(alpha) = alpha {
        channels[3] = component(alpha, 1.0)?;
    }
    Some(channels)
}

fn component(source: &str, divisor: f64) -> Option<f64> {
    let (number, divisor) = source
        .strip_suffix('%')
        .map_or((source, divisor), |number| (number, 100.0));
    if !number
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    let value = number.parse::<f64>().ok()?;
    value.is_finite().then(|| (value / divisor).clamp(0.0, 1.0))
}

pub fn resolve_color(source: &str, palette: &crate::model::Map<String>) -> Option<Rgba> {
    let mut visited = std::collections::HashSet::new();
    let mut value = source;
    while let Some(name) = value.trim().strip_prefix('$') {
        if !visited.insert(name) {
            return None;
        }
        value = palette.get(name)?;
    }
    parse_color(value)
}

pub fn format_color(color: Rgba) -> String {
    let [r, g, b, a] = color.map(|channel| (channel.clamp(0.0, 1.0) * 255.0).round() as u8);
    if a == 255 {
        format!("#{r:02x}{g:02x}{b:02x}")
    } else {
        format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn css_components_and_hex() {
        assert_eq!(parse_color("#f03"), Some([1.0, 0.0, 0.2, 1.0]));
        assert_eq!(
            parse_color("rgb(255 50% -10 / 25%)"),
            Some([1.0, 0.5, 0.0, 0.25])
        );
        assert_eq!(parse_color("rgba(255, 0, 0)"), None);
        assert_eq!(format_color([1.0, 0.0, 0.2, 1.0]), "#ff0033");
    }
}
