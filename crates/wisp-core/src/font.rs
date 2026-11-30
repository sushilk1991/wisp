//! Static TrueType tables used by the preview. Keep outline coordinates in f64
//! through composite transforms and emit the same contour order as the text spec.
use crate::geometry::{apply, lerp, Segment, IDENTITY};
use crate::limits::SEGMENTS_PER_PATH;
use crate::model::{Point, TextAlign, TextShape};
use base64::engine::{general_purpose, DecodePaddingMode, GeneralPurpose};
use base64::Engine as _;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;

const MAX_FONT_BYTES: usize = 2 * 1024 * 1024;
const MAX_COMPOSITE_DEPTH: usize = 16;

type FontResult<T> = Result<T, &'static str>;

#[derive(Clone)]
pub(crate) struct Font {
    bytes: Arc<[u8]>,
    glyf: Range<usize>,
    locations: Vec<usize>,
    cmap: Cmap,
    advances: Vec<u16>,
    units_per_em: f64,
    kern: HashMap<(u16, u16), i32>,
    outlines: HashMap<u16, Vec<Segment>>,
}

fn u16_at(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(
        data.get(at..)?.get(..2)?.try_into().ok()?,
    ))
}

fn u32_at(data: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_be_bytes(data.get(at..)?.get(..4)?.try_into().ok()?) as usize)
}

impl Font {
    pub fn parse(data: &str) -> FontResult<Self> {
        let clean: Vec<u8> = data
            .bytes()
            .filter(|b| !matches!(b, b' ' | b'\t' | b'\r' | b'\n'))
            .collect();
        if clean.len() > MAX_FONT_BYTES.div_ceil(3) * 4 {
            return Err("Decoded font exceeds 2 MiB.");
        }
        let engine = GeneralPurpose::new(
            &base64::alphabet::STANDARD,
            general_purpose::NO_PAD
                .with_decode_padding_mode(DecodePaddingMode::RequireCanonical)
                .with_decode_allow_trailing_bits(true),
        );
        let bytes = engine
            .decode(clean)
            .map_err(|_| "Invalid base64 font data.")?;
        if bytes.len() > MAX_FONT_BYTES {
            return Err("Decoded font exceeds 2 MiB.");
        }
        Self::from_bytes(bytes)
    }

    fn from_bytes(bytes: Vec<u8>) -> FontResult<Self> {
        if !matches!(bytes.get(..4), Some(b"\0\x01\0\0" | b"true")) {
            return Err("Expected a single static TrueType font with glyf outlines.");
        }
        let count = usize::from(u16_at(&bytes, 4).ok_or("Truncated TrueType header.")?);
        let mut tables = HashMap::new();
        for record in bytes
            .get(12..12 + count * 16)
            .ok_or("Truncated TrueType table directory.")?
            .chunks_exact(16)
        {
            let tag: [u8; 4] = record[..4].try_into().unwrap();
            let start = u32_at(record, 8).unwrap();
            let length = u32_at(record, 12).unwrap();
            let end = start
                .checked_add(length)
                .filter(|&end| end <= bytes.len())
                .ok_or("TrueType table extends beyond the font.")?;
            tables.insert(tag, start..end);
        }
        if [b"fvar", b"CFF ", b"CFF2"]
            .iter()
            .any(|tag| tables.contains_key(*tag))
        {
            return Err("Variable and CFF fonts are unsupported.");
        }
        let range = |tag: &[u8; 4]| {
            tables
                .get(tag)
                .cloned()
                .ok_or("Missing required TrueType table.")
        };
        let table = |tag| Ok(&bytes[range(tag)?]);
        let head = table(b"head")?;
        let maxp = table(b"maxp")?;
        let hhea = table(b"hhea")?;
        let hmtx = table(b"hmtx")?;
        let loca = table(b"loca")?;
        let glyf = range(b"glyf")?;
        let units_per_em = u16_at(head, 18)
            .filter(|&n| n != 0)
            .ok_or("Invalid unitsPerEm.")?;
        let loca_format = u16_at(head, 50).ok_or("Truncated head table.")?;
        if head.len() < 54 || loca_format > 1 {
            return Err("Invalid head table or loca format.");
        }
        let count = usize::from(
            u16_at(maxp, 4)
                .filter(|&n| n > 0)
                .ok_or("Invalid glyph count.")?,
        );
        let metrics = usize::from(
            u16_at(hhea, 34)
                .filter(|&n| n > 0 && usize::from(n) <= count)
                .ok_or("Invalid horizontal metrics count.")?,
        );
        let mut advances: Vec<u16> = hmtx
            .get(..metrics * 4)
            .ok_or("Truncated hmtx table.")?
            .chunks_exact(4)
            .map(|metric| u16_at(metric, 0).unwrap())
            .collect();
        advances.resize(count, advances[metrics - 1]);
        let mut locations = Vec::with_capacity(count + 1);
        let mut previous = 0;
        for index in 0..=count {
            let offset = if loca_format == 0 {
                u16_at(loca, index * 2).map(|n| usize::from(n) * 2)
            } else {
                u32_at(loca, index * 4)
            }
            .ok_or("Truncated loca table.")?;
            if offset < previous || offset > glyf.len() {
                return Err("Invalid loca glyph offset.");
            }
            locations.push(offset);
            previous = offset;
        }
        let cmap_range = range(b"cmap")?;
        let cmap = Cmap::parse(&bytes[cmap_range.clone()], cmap_range.start)
            .ok_or("Invalid cmap format 4 or format 12 subtable.")?;
        let kern = tables
            .get(b"kern")
            .map_or_else(HashMap::new, |r| parse_kern(&bytes[r.clone()]));
        Ok(Self {
            bytes: bytes.into(),
            glyf,
            locations,
            cmap,
            advances,
            units_per_em: f64::from(units_per_em),
            kern,
            outlines: HashMap::new(),
        })
    }

    pub fn glyph_index(&self, ch: char) -> u16 {
        self.cmap
            .lookup(&self.bytes, ch as usize)
            .filter(|&gid| gid < self.advances.len())
            .unwrap_or(0) as u16
    }

    fn line_metrics<'a>(&'a self, line: &'a str) -> impl Iterator<Item = (u16, f64, f64)> + 'a {
        let mut previous = None;
        line.chars().map(move |ch| {
            let glyph = self.glyph_index(ch);
            let kern = previous
                .and_then(|left| self.kern.get(&(left, glyph)))
                .copied()
                .unwrap_or(0);
            previous = Some(glyph);
            let advance = self.advances[usize::from(glyph)];
            (glyph, f64::from(kern), f64::from(advance))
        })
    }

    pub fn layout(
        &mut self,
        text: &str,
        style: &TextShape,
        size: f64,
        spacing: f64,
    ) -> (Vec<Segment>, f64) {
        let mut fit_size = size;
        if let Some(max_width) = style.max_width.filter(|_| size > 0.0) {
            for line in text.split('\n') {
                let (advance, glyph_count) = self
                    .line_metrics(line)
                    .fold((0.0, 0_usize), |(total, count), (_, kern, advance)| {
                        (total + advance + kern, count + 1)
                    });
                if advance > 0.0 {
                    let advance_per_em = advance / self.units_per_em;
                    let spacing_px = spacing * glyph_count.saturating_sub(1) as f64;
                    fit_size = fit_size.min((max_width - spacing_px) / advance_per_em);
                }
            }
            fit_size = fit_size.max(0.0);
        }
        let mut segments = Vec::new();
        if fit_size <= 0.0 {
            return (segments, fit_size);
        }
        let scale = fit_size / self.units_per_em;
        let mut positions = Vec::new();
        for (line_index, line) in text.split('\n').enumerate() {
            positions.clear();
            let mut pen = 0.0;
            for (glyph, kern, advance) in self.line_metrics(line) {
                if !positions.is_empty() {
                    pen += kern * scale;
                    pen += spacing;
                }
                positions.push((glyph, pen));
                pen += advance * scale;
            }
            let [x, y] = style.at;
            let start = match style.align {
                TextAlign::Left => x,
                TextAlign::Center => x - pen / 2.0,
                TextAlign::Right => x - pen,
            };
            let baseline = y + line_index as f64 * fit_size * style.line_height;
            for &(glyph, x) in &positions {
                let outline = self.outline(glyph);
                if outline.len() > SEGMENTS_PER_PATH - segments.len() {
                    return (Vec::new(), fit_size);
                }
                let origin = start + x;
                segments.extend(outline.iter().map(|&segment| {
                    map_segment(segment, |[x, y]| [origin + x * scale, baseline - y * scale])
                }));
            }
        }
        (segments, fit_size)
    }

    fn outline(&mut self, glyph: u16) -> &[Segment] {
        if !self.outlines.contains_key(&glyph) {
            let mut outline = Vec::new();
            let mut budget = SEGMENTS_PER_PATH;
            if self
                .decode_glyph(glyph, 0, &mut budget, &mut outline)
                .is_none()
            {
                outline.clear();
            }
            self.outlines.insert(glyph, outline);
        }
        &self.outlines[&glyph]
    }

    fn decode_glyph(
        &self,
        glyph: u16,
        depth: usize,
        budget: &mut usize,
        out: &mut Vec<Segment>,
    ) -> Option<()> {
        let index = usize::from(glyph);
        if depth > MAX_COMPOSITE_DEPTH || index >= self.advances.len() {
            return Some(());
        }
        *budget = budget.checked_sub(1)?;
        let start = self.glyf.start + self.locations[index];
        let end = self.glyf.start + self.locations[index + 1];
        let glyph = &self.bytes[start..end];
        if glyph.len() < 10 {
            return Some(());
        }
        let contours = u16_at(glyph, 0)? as i16;
        let mut cursor = Cursor(&glyph[10..]);
        if contours >= 0 {
            return simple_glyph(&mut cursor, contours as usize, budget, out);
        }
        while cursor.0.len() >= 4 {
            let flags = cursor.word()?;
            let child = cursor.word()?;
            let [x, y] = if flags & 1 != 0 {
                [cursor.signed()?, cursor.signed()?]
            } else {
                [
                    f64::from(cursor.byte()? as i8),
                    f64::from(cursor.byte()? as i8),
                ]
            };
            let mut matrix = IDENTITY;
            let mut scale = || Some(cursor.signed()? / 16384.0);
            if flags & 0x8 != 0 {
                let s = scale()?;
                matrix[0] = s;
                matrix[3] = s;
            } else if flags & 0x40 != 0 {
                matrix[0] = scale()?;
                matrix[3] = scale()?;
            } else if flags & 0x80 != 0 {
                for part in &mut matrix[..4] {
                    *part = scale()?;
                }
            }
            if flags & 2 != 0 {
                let [x, y] = if flags & 0x1800 == 0x0800 {
                    apply(matrix, [x, y])
                } else {
                    [x, y]
                };
                matrix[4] = x;
                matrix[5] = y;
            }
            let start = out.len();
            self.decode_glyph(child, depth + 1, budget, out)?;
            for segment in &mut out[start..] {
                *segment = map_segment(*segment, |point| apply(matrix, point));
            }
            if flags & 0x20 == 0 {
                break;
            }
        }
        Some(())
    }
}

#[derive(Clone, Copy)]
enum Cmap {
    Bmp {
        start: usize,
        count: usize,
        end: usize,
    },
    Full {
        start: usize,
        count: usize,
    },
}

impl Cmap {
    fn parse(table: &[u8], base: usize) -> Option<Self> {
        let count = usize::from(u16_at(table, 2)?);
        let mut selected = None;
        let mut best = 0;
        for record in table.get(4..4 + count * 8)?.chunks_exact(8) {
            let platform = u16_at(record, 0)?;
            let encoding = u16_at(record, 2)?;
            let offset = u32_at(record, 4)?;
            let Some(format) = u16_at(table, offset) else {
                continue;
            };
            let score = match (format, platform, encoding) {
                (12, 3, 10) | (12, 0, 4) => 100,
                (4, 3, 1) | (4, 0, 0 | 3) => 80,
                (12, _, _) => 20,
                (4, _, _) => 10,
                _ => 0,
            };
            if score > best {
                best = score;
                selected = Some((format, offset));
            }
        }
        let (format, offset) = selected?;
        let data = &table[offset..];
        let base = base + offset;
        if format == 12 {
            let len = u32_at(data, 4)?;
            let count = u32_at(data, 12)?;
            if len > data.len() || count.checked_mul(12)?.checked_add(16)? > len {
                return None;
            }
            return Some(Self::Full {
                start: base + 16,
                count,
            });
        }
        let len = usize::from(u16_at(data, 2)?).min(data.len());
        let count_bytes = usize::from(u16_at(data, 6)?);
        if count_bytes == 0 || count_bytes % 2 != 0 || 16 + 4 * count_bytes > len {
            return None;
        }
        Some(Self::Bmp {
            start: base + 14,
            count: count_bytes / 2,
            end: base + len,
        })
    }

    fn lookup(&self, data: &[u8], code: usize) -> Option<usize> {
        let (start, count, stride, end_offset) = match *self {
            Self::Bmp { start, count, .. } if code <= 0xffff => (start, count, 2, 0),
            Self::Bmp { .. } => return None,
            Self::Full { start, count } => (start, count, 12, 4),
        };
        let (mut lo, mut hi) = (0, count);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let offset = start + mid * stride + end_offset;
            let end = if stride == 2 {
                usize::from(u16_at(data, offset)?)
            } else {
                u32_at(data, offset)?
            };
            if end < code {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if lo == count {
            return None;
        }
        match *self {
            Self::Full { .. } => {
                let at = start + lo * 12;
                let first = u32_at(data, at)?;
                u32_at(data, at + 8)?.checked_add(code.checked_sub(first)?)
            }
            Self::Bmp { end, .. } => {
                let starts = start + count * 2 + 2;
                let first = usize::from(u16_at(data, starts + lo * 2)?);
                let distance = code.checked_sub(first)?;
                let delta = u16_at(data, starts + (count + lo) * 2)?;
                let at = starts + (count * 2 + lo) * 2;
                let range = usize::from(u16_at(data, at)?);
                let raw = if range == 0 {
                    code as u16
                } else {
                    let index = at + range + distance * 2;
                    u16_at(data.get(..end)?, index).filter(|&gid| gid != 0)?
                };
                Some(usize::from(raw.wrapping_add(delta)))
            }
        }
    }
}

fn parse_kern(mut data: &[u8]) -> HashMap<(u16, u16), i32> {
    let mut pairs = HashMap::new();
    let (Some(header), Some(v0)) = (u16_at(data, 0), u16_at(data, 2)) else {
        return pairs;
    };
    let (count, header_size) = match (header, v0) {
        (0, n) => (usize::from(n), 4),
        (1, 0) => (u32_at(data, 4).unwrap_or(0), 8),
        _ => return pairs,
    };
    let Some(rest) = data.get(header_size..) else {
        return pairs;
    };
    data = rest;
    for _ in 0..count {
        let (len, header_size) = if header == 0 {
            (u16_at(data, 2).map(usize::from), 6)
        } else {
            (u32_at(data, 0), 8)
        };
        let Some(len) = len.filter(|&len| len >= header_size && len <= data.len()) else {
            break;
        };
        let subtable = &data[..len];
        data = &data[len..];
        let coverage = u16_at(subtable, 4).unwrap();
        let supported = if header == 0 {
            coverage & 0xff07 == 1
        } else {
            coverage & 0xe0ff == 0
        };
        let overwrite = header == 0 && coverage & 8 != 0;
        if !supported {
            continue;
        }
        let Some(records) = subtable.get(header_size + 8..) else {
            continue;
        };
        let n = usize::from(u16_at(subtable, header_size).unwrap());
        for pair in records.chunks_exact(6).take(n) {
            let key = (u16_at(pair, 0).unwrap(), u16_at(pair, 2).unwrap());
            let value = i32::from(u16_at(pair, 4).unwrap() as i16);
            let amount = pairs.entry(key).or_insert(0);
            *amount = if overwrite { value } else { *amount + value };
        }
    }
    pairs
}

struct Cursor<'a>(&'a [u8]);

impl Cursor<'_> {
    fn byte(&mut self) -> Option<u8> {
        let (&value, rest) = self.0.split_first()?;
        self.0 = rest;
        Some(value)
    }

    fn word(&mut self) -> Option<u16> {
        let value = u16_at(self.0, 0)?;
        self.0 = &self.0[2..];
        Some(value)
    }

    fn signed(&mut self) -> Option<f64> {
        Some(f64::from(self.word()? as i16))
    }
}

fn simple_glyph(
    cursor: &mut Cursor<'_>,
    count: usize,
    budget: &mut usize,
    out: &mut Vec<Segment>,
) -> Option<()> {
    if count == 0 {
        return Some(());
    }
    let mut endpoints = Vec::with_capacity(count);
    for _ in 0..count {
        let next = usize::from(cursor.word()?) + 1;
        if endpoints.last().is_some_and(|&last| next < last) {
            return None;
        }
        endpoints.push(next);
    }
    let points = *endpoints.last()?;
    // A contour emits at most one segment per point plus its move and close.
    *budget = budget.checked_sub(points + count * 2)?;
    let instruction_bytes = usize::from(cursor.word()?);
    cursor.0 = cursor.0.get(instruction_bytes..)?;
    let mut flags = Vec::with_capacity(points);
    while flags.len() < points {
        let flag = cursor.byte()?;
        let repeat = if flag & 8 != 0 {
            usize::from(cursor.byte()?) + 1
        } else {
            1
        };
        flags.resize((flags.len() + repeat).min(points), flag);
    }
    let mut coords = vec![[0.0, 0.0]; points];
    for (axis, short, same) in [(0, 2, 0x10), (1, 4, 0x20)] {
        let mut position = 0.0;
        for (&flag, point) in flags.iter().zip(&mut coords) {
            if flag & short != 0 {
                let magnitude = f64::from(cursor.byte()?);
                position += if flag & same != 0 {
                    magnitude
                } else {
                    -magnitude
                };
            } else if flag & same == 0 {
                position += cursor.signed()?;
            }
            point[axis] = position;
        }
    }
    let mut start = 0;
    for end in endpoints {
        contour(&coords[start..end], &flags[start..end], out);
        start = end;
    }
    Some(())
}

fn middle(a: Point, b: Point) -> Point {
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
}

fn quadratic(from: Point, control: Point, to: Point) -> Segment {
    let toward = |p: Point| {
        [
            lerp(p[0], control[0], 2.0 / 3.0),
            lerp(p[1], control[1], 2.0 / 3.0),
        ]
    };
    Segment::Cubic(toward(from), toward(to), to)
}

fn contour(points: &[Point], flags: &[u8], out: &mut Vec<Segment>) {
    let (Some(&first), Some(&last)) = (points.first(), points.last()) else {
        return;
    };
    let (start, from, to) = if flags[0] & 1 != 0 {
        (first, 1, points.len())
    } else if flags[points.len() - 1] & 1 != 0 {
        (last, 0, points.len() - 1)
    } else {
        (middle(last, first), 0, points.len())
    };
    out.push(Segment::Move(start));
    let mut current = start;
    let mut off_curve = None;
    for (&point, &flag) in points[from..to].iter().zip(&flags[from..to]) {
        if flag & 1 != 0 {
            out.push(off_curve.take().map_or(Segment::Line(point), |control| {
                quadratic(current, control, point)
            }));
            current = point;
        } else if let Some(previous) = off_curve.replace(point) {
            let implied = middle(previous, point);
            out.push(quadratic(current, previous, implied));
            current = implied;
        }
    }
    if let Some(control) = off_curve {
        out.push(quadratic(current, control, start));
    }
    out.push(Segment::Close);
}

fn map_segment(segment: Segment, point: impl Fn(Point) -> Point) -> Segment {
    match segment {
        Segment::Move(p) => Segment::Move(point(p)),
        Segment::Line(p) => Segment::Line(point(p)),
        Segment::Cubic(a, b, p) => Segment::Cubic(point(a), point(b), point(p)),
        Segment::Close => Segment::Close,
    }
}
