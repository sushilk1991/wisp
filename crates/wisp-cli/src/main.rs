mod invisible;
mod sheet;
mod sim;

use serde_json::{json, Value};
use std::{collections::HashMap, env, fs, process::ExitCode};
use wisp_core::model::Severity;
use wisp_core::{Diagnostic, Document, Input, Instance};
use wisp_raster::{render, Pixmap};

const HELP: &str = "wisp-native <command> <file> [options]   (--json everywhere; exit 0 ok, 1 errors, 2 usage)
  validate <file>
  lint <file>
  render <file> -o out.png [--scale n] [--state l=s]... [--set n=v]... [--pointer x,y] [--t s] [--seed n] [--compare base.png] [--tolerance 0.01]
  sheet <file> -o out.png (--clip name | --states | --layer name | --component name) [--frames n] [--cols n] [--scale n]
  sim <file> --script s.json [--check-continuity]";
const FRAME: f64 = 1.0 / 60.0;

struct Error {
    diagnostics: Vec<Diagnostic>,
    exit: u8,
}
type Result<T> = std::result::Result<T, Error>;

fn diag(
    code: &'static str,
    path: impl Into<String>,
    message: impl Into<String>,
    hint: impl Into<String>,
) -> Diagnostic {
    Diagnostic {
        severity: Severity::Error,
        code,
        path: path.into(),
        message: message.into(),
        hint: hint.into(),
    }
}
fn fail(code: &'static str, path: &str, message: impl Into<String>, hint: &str) -> Error {
    Error {
        diagnostics: vec![diag(code, path, message, hint)],
        exit: 1,
    }
}
fn usage(message: impl Into<String>, hint: impl Into<String>) -> Error {
    Error {
        diagnostics: vec![diag("USAGE", "", message, hint)],
        exit: 2,
    }
}

#[derive(Default)]
struct Args {
    positional: Vec<String>,
    flags: HashMap<String, Vec<String>>,
}
impl Args {
    fn parse(argv: &[String]) -> Result<Self> {
        let mut args = Self::default();
        let mut tokens = argv.iter();
        while let Some(arg) = tokens.next() {
            let Some(flag) = arg
                .strip_prefix("--")
                .or_else(|| arg.strip_prefix('-'))
                .filter(|s| !s.is_empty())
            else {
                args.positional.push(arg.clone());
                continue;
            };
            let (name, inline) = flag
                .split_once('=')
                .map_or((flag, None), |(name, value)| (name, Some(value)));
            let name = if name == "o" { "out" } else { name };
            let value = match name {
                "json" | "states" | "check-continuity" | "h" | "help" => "true",
                "out" | "scale" | "state" | "set" | "pointer" | "t" | "seed" | "clip" | "layer"
                | "frames" | "cols" | "script" | "compare" | "tolerance" | "component" => inline
                    .or_else(|| tokens.next().map(String::as_str))
                    .ok_or_else(|| {
                        usage(
                            format!("flag --{name} needs a value"),
                            format!("pass --{name} <value>"),
                        )
                    })?,
                _ => {
                    return Err(usage(
                        format!("unknown flag --{name}"),
                        "run wisp-native --help",
                    ))
                }
            };
            args.flags
                .entry(name.into())
                .or_default()
                .push(value.into());
        }
        Ok(args)
    }
    fn flag(&self, name: &str) -> Option<&str> {
        self.flags.get(name)?.first().map(String::as_str)
    }
    fn all(&self, name: &str) -> impl Iterator<Item = &str> {
        self.flags
            .get(name)
            .into_iter()
            .flatten()
            .map(String::as_str)
    }
    fn number(&self, name: &str, default: f64) -> Result<f64> {
        self.flag(name).map_or(Ok(default), |raw| {
            number(raw).ok_or_else(|| {
                usage(
                    format!("--{name} must be a number, got \"{raw}\""),
                    format!("pass --{name} <number>"),
                )
            })
        })
    }
    fn out(&self, command: &str) -> Result<&str> {
        self.flag("out").filter(|s| !s.is_empty()).ok_or_else(|| {
            usage(
                format!("wisp-native {command} needs -o <output>"),
                "pass e.g. -o out.png",
            )
        })
    }
}
fn number(raw: &str) -> Option<f64> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Some(0.0);
    }
    raw.parse::<f64>().ok().filter(|n| n.is_finite())
}

struct Output {
    data: Value,
    lines: Vec<String>,
    exit: u8,
}
impl Output {
    fn success(data: Value, line: String) -> Self {
        Self {
            data,
            lines: vec![line],
            exit: 0,
        }
    }
    fn diagnostics(command: &str, diagnostics: Vec<Diagnostic>) -> Self {
        let failed = diagnostics.iter().any(|d| d.severity == Severity::Error);
        let mut lines = diagnostic_lines(&diagnostics);
        if lines.is_empty() {
            lines.push("ok".into());
        }
        Self {
            data: json!({"ok": !failed, "command": command, "diagnostics": diagnostics}),
            lines,
            exit: u8::from(failed),
        }
    }
}
fn diagnostic_lines(diagnostics: &[Diagnostic]) -> Vec<String> {
    let mut lines = Vec::new();
    for d in diagnostics {
        let path = if d.path.is_empty() { "(root)" } else { &d.path };
        lines.push(format!("{} {path}: {}", d.code, d.message));
        if !d.hint.is_empty() {
            lines.push(format!("  hint: {}", d.hint));
        }
    }
    lines
}

fn read(path: &str) -> Result<String> {
    fs::read_to_string(path).map_err(|e| {
        fail(
            "E100",
            path,
            format!("cannot read file \"{path}\": {e}"),
            "check the path exists and is readable",
        )
    })
}
fn apply_common(instance: &mut Instance, args: &Args) -> Result<()> {
    for item in args.all("set") {
        let (name, raw) = item
            .split_once('=')
            .filter(|(name, _)| !name.is_empty())
            .ok_or_else(|| {
                usage(
                    format!("--set expects name=value, got \"{item}\""),
                    "pass e.g. --set energy=0.8",
                )
            })?;
        if instance.set_string(name, raw) {
            continue;
        }
        let v = match raw {
            "true" => Input::Bool(true),
            "false" => Input::Bool(false),
            _ => Input::Number(number(raw).ok_or_else(|| {
                usage(
                    format!("--set {name}: value must be a number or boolean"),
                    "inputs are number/bool/trigger",
                )
            })?),
        };
        instance.set_input(name, v);
    }
    for item in args.all("state") {
        let (layer, state) = item
            .split_once('=')
            .filter(|(name, _)| !name.is_empty())
            .ok_or_else(|| {
                usage(
                    format!("--state expects layer=state, got \"{item}\""),
                    "pass e.g. --state mood=cry",
                )
            })?;
        instance.force_state(layer, state);
    }
    if let Some(item) = args.flag("pointer") {
        let (x, y) = item
            .split_once(',')
            .and_then(|(a, b)| Some((number(a)?, number(b)?)))
            .ok_or_else(|| {
                usage(
                    format!("--pointer expects x,y, got \"{item}\""),
                    "pass e.g. --pointer 300,200",
                )
            })?;
        instance.pointer_move(x, y);
    }
    Ok(())
}

fn frame_count(seconds: f64) -> Result<usize> {
    let count = (seconds * 60.0).round().max(0.0);
    if count > 86400.0 * 60.0 {
        return Err(usage(
            "the requested time exceeds 24 hours",
            "pass a shorter duration",
        ));
    }
    Ok(count as usize)
}
fn advance_seconds(instance: &mut Instance, seconds: f64) -> Result<()> {
    let frames = frame_count(seconds)?;
    if frames == 0 {
        instance.advance(0.0);
    }
    for _ in 0..frames {
        instance.advance(FRAME);
    }
    Ok(())
}

fn raster_error(path: &str, e: impl std::fmt::Display) -> Error {
    fail(
        "RASTER",
        path,
        e.to_string(),
        "check the image dimensions, format, and output path",
    )
}
fn save(pixels: &Pixmap, path: &str) -> Result<()> {
    pixels.save_png(path).map_err(|e| raster_error(path, e))
}
fn render_doc(doc: &Document, args: &Args) -> Result<Output> {
    let out = args.out("render")?;
    let mut instance = Instance::new(doc, args.number("seed", 1.0)?);
    apply_common(&mut instance, args)?;
    advance_seconds(&mut instance, args.number("t", 0.0)?)?;
    let pixels = render(instance.display_list(), args.number("scale", 1.0)?)
        .map_err(|e| raster_error(out, e))?;
    save(&pixels, out)?;
    let mut output = Output::success(
        json!({"ok":true,"command":"render","output":out,"width":pixels.width(),"height":pixels.height(),"states":instance.states()}),
        format!("wrote {out} ({}×{})", pixels.width(), pixels.height()),
    );
    if let Some(path) = args.flag("compare") {
        let tolerance = args.number("tolerance", 0.01)?;
        let baseline = Pixmap::load_png(path).map_err(|e| raster_error(path, e))?;
        let total = u64::from(pixels.width()) * u64::from(pixels.height());
        let diff = if (pixels.width(), pixels.height()) == (baseline.width(), baseline.height()) {
            straight_pixels(&pixels)
                .zip(straight_pixels(&baseline))
                .filter(|(a, b)| a.iter().zip(b).any(|(a, b)| a.abs_diff(*b) > 8))
                .count() as u64
        } else {
            total
        };
        let ratio = diff as f64 / total as f64;
        let pass = ratio <= tolerance;
        let mut diagnostics = Vec::new();
        if !pass {
            diagnostics.push(diag(
                "COMPARE",
                path,
                format!(
                    "pixel difference {:.2}% exceeds tolerance {:.2}%",
                    ratio * 100.0,
                    tolerance * 100.0
                ),
                "look at both PNGs; update the baseline if the change is intended",
            ));
        }
        output.data["ok"] = json!(pass);
        output.data["compare"] = json!({"baseline":path,"diffRatio":ratio,"diffPixels":diff,"totalPixels":total,"tolerance":tolerance,"pass":pass});
        output.data["diagnostics"] = json!(diagnostics);
        output.lines.push(format!(
            "compare {path}: diff {:.2}% of pixels (tolerance {:.2}%)",
            ratio * 100.0,
            tolerance * 100.0
        ));
        output.lines.extend(diagnostic_lines(&diagnostics));
        output.exit = u8::from(!pass);
    }
    Ok(output)
}
fn straight_pixels(pixels: &Pixmap) -> impl Iterator<Item = [u8; 4]> + '_ {
    pixels.pixels().iter().map(|px| {
        let color = px.demultiply();
        [color.red(), color.green(), color.blue(), color.alpha()]
    })
}

fn run(argv: &[String]) -> Result<Output> {
    let args = Args::parse(argv)?;
    let command = args.positional.first().map(String::as_str);
    if command.is_none()
        || command == Some("help")
        || args.flag("help").is_some()
        || args.flag("h").is_some()
    {
        let mut output =
            Output::success(json!({"ok":true,"command":"help","help":HELP}), HELP.into());
        if argv.is_empty() {
            output.exit = 2;
        }
        return Ok(output);
    }
    let command = command.unwrap();
    if !matches!(command, "validate" | "lint" | "render" | "sheet" | "sim") {
        return Err(usage(
            format!("unknown command \"{command}\""),
            "run wisp-native --help",
        ));
    }
    let file = args.positional.get(1).ok_or_else(|| {
        usage(
            format!("wisp-native {command} needs a file"),
            format!("pass e.g. wisp-native {command} examples/hello/ball.wisp.json"),
        )
    })?;
    let result = wisp_core::parse(&read(file)?);
    if command == "validate" || result.doc.is_none() {
        return Ok(Output::diagnostics(command, result.diagnostics));
    }
    let doc = result.doc.as_ref().unwrap();
    match command {
        "lint" => {
            let mut diagnostics = wisp_core::lint(doc);
            diagnostics.extend(invisible::lint(doc));
            Ok(Output::diagnostics(command, diagnostics))
        }
        "render" => render_doc(doc, &args),
        "sheet" => sheet::run(doc, &args),
        "sim" => sim::run(doc, &args),
        _ => unreachable!(),
    }
}

fn main() -> ExitCode {
    let argv: Vec<_> = env::args().skip(1).collect();
    let json_mode = argv
        .iter()
        .any(|s| s == "--json" || s.starts_with("--json="));
    let output = run(&argv).unwrap_or_else(|e| Output {
        data: json!({"ok":false,"diagnostics":e.diagnostics}),
        lines: diagnostic_lines(&e.diagnostics),
        exit: e.exit,
    });
    if json_mode {
        println!("{}", output.data);
    } else {
        for line in output.lines {
            println!("{line}");
        }
    }
    ExitCode::from(output.exit)
}
