use serde_json::json;
use wisp_core::{bench_clock, Instance};

fn main() {
    for (name, path) in [
        ("baby", "baby/baby"),
        ("mochi", "mochi/mochi"),
        ("weather", "proof/weather/weather"),
        ("weather-rain", "proof/weather/weather"),
        ("weather-temperature", "proof/weather/weather"),
        ("toggle-rest", "ui-kit/toggle"),
        ("toggle-moving", "ui-kit/toggle"),
    ] {
        let source = std::fs::read_to_string(format!("examples/{path}.wisp.json")).unwrap();
        let doc = wisp_core::parse(&source).doc.unwrap();
        let parse = bench_clock::take(1);
        let mut i = Instance::new(&doc, 1.);
        let create = bench_clock::take(1);
        for n in 0..3060 {
            if n == 60 {
                bench_clock::take(1);
            }
            if n == 0 && name == "weather-rain" {
                assert!(i.set_number("condition", 2.));
            }
            if n % 12 == 0 && name == "toggle-moving" {
                assert!(i.set_bool("on", n / 12 % 2 == 0));
            }
            if name == "weather-temperature" && n % 24 == 0 {
                assert!(i.set_number("temp", if n / 24 % 2 == 0 { -8. } else { 36. }));
            }
            i.advance(1. / 60.);
            std::hint::black_box(i.display_list());
            i.drain_events();
        }
        println!(
            "{}",
            json!({"case":name,"startupParse":parse,"startupCreate":create,"stages":bench_clock::take(3000)})
        );
    }
}
