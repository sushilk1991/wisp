use serde::Serialize;
use serde_json::json;
use wasm_bindgen::prelude::*;
use wisp_core::{Document, Input, Instance};

fn encode<T: Serialize>(data: T) -> String {
    serde_json::to_string(&data).expect("Wisp results are JSON serializable")
}

#[wasm_bindgen]
pub fn parse_json(source: &str) -> String {
    let result = wisp_core::parse(source);
    match result.normalized {
        Some(doc) => encode(json!({ "doc":doc,"diagnostics":result.diagnostics })),
        None => encode(json!({ "diagnostics":result.diagnostics })),
    }
}

fn document(source: &str) -> Result<Document, JsError> {
    let parsed = wisp_core::parse(source);
    parsed
        .doc
        .ok_or_else(|| JsError::new(&encode(parsed.diagnostics)))
}

#[wasm_bindgen]
pub fn lint_json(source: &str) -> Result<String, JsError> {
    Ok(encode(wisp_core::lint(&document(source)?)))
}

#[wasm_bindgen]
pub struct Runtime(Instance);

#[wasm_bindgen]
impl Runtime {
    #[wasm_bindgen(constructor)]
    pub fn new(source: &str, seed: f64) -> Result<Self, JsError> {
        Ok(Self(Instance::new(&document(source)?, seed)))
    }
    pub fn time(&self) -> f64 {
        self.0.time()
    }
    pub fn advance(&mut self, dt: f64) {
        self.0.advance(dt);
    }
    pub fn settled(&self) -> bool {
        self.0.settled()
    }
    pub fn awake(&self) -> String {
        encode(self.0.awake())
    }
    pub fn string(&mut self, name: &str, value: &str) {
        self.0.set_string(name, value);
    }
    pub fn number(&mut self, name: &str, value: f64) {
        self.0.set_input(name, Input::Number(value));
    }
    pub fn boolean(&mut self, name: &str, value: bool) {
        self.0.set_input(name, Input::Bool(value));
    }
    pub fn get_input(&self, name: &str) -> String {
        encode(self.0.get_input(name))
    }
    pub fn fire(&mut self, name: &str) {
        self.0.fire(name);
    }
    pub fn pointer_move(&mut self, x: f64, y: f64) {
        self.0.pointer_move(x, y);
    }
    pub fn pointer_down(&mut self, x: f64, y: f64) {
        self.0.pointer_down(x, y);
    }
    pub fn pointer_up(&mut self, x: f64, y: f64) {
        self.0.pointer_up(x, y);
    }
    pub fn pointer_leave(&mut self) {
        self.0.pointer_leave();
    }
    pub fn pointer_cancel(&mut self) {
        self.0.pointer_cancel();
    }
    pub fn states(&self) -> String {
        encode(self.0.states())
    }
    pub fn layer(&self, name: &str) -> String {
        encode(self.0.layer(name))
    }
    pub fn force_state(&mut self, layer: &str, state: &str) {
        self.0.force_state(layer, state);
    }
    pub fn value(&self, path: &str) -> String {
        encode(self.0.value(path))
    }
    pub fn bounds(&self, id: &str) -> String {
        encode(self.0.bounds(id))
    }
    pub fn hit_test(&self, x: f64, y: f64) -> String {
        encode(self.0.hit_test(x, y))
    }
    pub fn display_list(&self) -> String {
        encode(self.0.display_list())
    }
    pub fn drain_events(&mut self) -> String {
        encode(self.0.drain_events())
    }
}
