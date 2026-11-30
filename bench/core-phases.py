"""Instrument private Rust stages in a disposable workspace; never write to src/."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path.cwd()
# Mark a function entry rather than instrumenting every loop iteration. Expr is
# recursive: charge only the outer entry, including short-circuit descendants.
targets = {
    "instance.rs": [
        ("pub fn advance(&mut self, dt:", "advanceOther"),
        ("fn step_layer(", "state"),
        ("fn compose_layer(", "compose"), ("fn sample(&self, source:", "clip"),
        ("fn bindings(", "bindings"), ("fn step(self, [position,", "springs"),
        ("fn pointer_events(", "pointer"),
    ],
    "scene.rs": [("pub fn step_emitters(", "emitters"), ("pub fn rebuild(", "world")],
    "font.rs": [("pub fn parse(data:", "fontDecode"), ("pub fn layout(", "glyphLayout")],
    "text.rs": [("pub fn resolve(", "textTemplate")],
}
labels = sorted({label for entries in targets.values() for _, label in entries} | {"expression", "emitDisplay"})
with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    for name in ["Cargo.toml", "Cargo.lock"]:
        shutil.copy(root / name, work / name)
    shutil.copytree(root / "crates", work / "crates", ignore=shutil.ignore_patterns("target"))
    core = work / "crates/wisp-core/src"
    for file, entries in targets.items():
        source = (core / file).read_text()
        for marker, label in entries:
            assert source.count(marker) == 1, marker
            offset = source.index("{", source.index(marker)) + 1
            source = source[:offset] + f"\nlet _phase = crate::bench_clock::enter({labels.index(label)});\n" + source[offset:]
        (core / file).write_text(source)
    # Whole display traversal, including recursive nodes and hit geometry.
    marker = "        self.list.ops.clear();"
    scene = (core / "scene.rs").read_text()
    assert scene.count(marker) == 1
    (core / "scene.rs").write_text(scene.replace(marker, f"let _ops = crate::bench_clock::enter({labels.index('emitDisplay')});\n" + marker))
    expr = (core / "expr.rs").read_text()
    signature = "pub fn eval(&self, env: &mut impl Environment) -> f64 {"
    assert expr.count(signature) == 1
    expr = expr.replace(".eval(env)", ".eval_inner(env)").replace(signature, signature
        + f"\nlet _e = crate::bench_clock::enter({labels.index('expression')}); self.eval_inner(env) }}\n"
        + "fn eval_inner(&self, env: &mut impl Environment) -> f64 {")
    (core / "expr.rs").write_text(expr)
    with (core / "lib.rs").open("a") as target:
        target.write("\npub mod bench_clock;\n")
    clock = (root / "bench/clock.rs").read_text().replace("LABELS_HERE", ", ".join(f'"{name}"' for name in labels))
    (core / "bench_clock.rs").write_text(clock)
    examples = work / "crates/wisp-core/examples"
    examples.mkdir(exist_ok=True)
    shutil.copy(root / "bench/phase-run.rs", examples / "phase_run.rs")
    subprocess.run(["cargo", "run", "-j", "3", "--locked", "--release", "--manifest-path", work / "Cargo.toml",
                    "-p", "wisp-core", "--example", "phase_run"],
                   check=True, env={**os.environ, "CARGO_TARGET_DIR": str(work / "target")})
