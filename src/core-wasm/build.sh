#!/bin/sh
set -eu

target_dir=${CARGO_TARGET_DIR:-target}
cargo build --locked -j 4 -p wisp-wasm --release --target wasm32-unknown-unknown --target-dir "$target_dir"
wasm-bindgen --target web --out-dir dist/core-wasm --no-typescript \
  "$target_dir/wasm32-unknown-unknown/release/wisp_wasm.wasm"
