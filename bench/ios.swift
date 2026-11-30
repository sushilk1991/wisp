// Compiled beside WispView so the benchmark calls its actual frame entry point.
import UIKit

@MainActor enum FrameClocks {
    static var afterAdvance = 0.0
    static var afterRaster = 0.0
    static var afterCopy = 0.0
    static var beforeSubmit = 0.0
    static var start = 0.0
}

@main struct SimulatorBench {
    static func control(_ node: [String: Any], _ mode: String) -> [String: Any] {
        var n = node
        if mode == "no-shadows" || (mode == "no-card-shadow" && n["id"] as? String == "cardBase") {
            n.removeValue(forKey: "shadow")
        }
        if let kids = n["children"] as? [[String: Any]] {
            n["children"] = kids.map { control($0, mode) }
        }
        return n
    }

    @MainActor static func main() throws {
        let files = CommandLine.arguments
        for mode in ["baby", "weather", "no-card-shadow", "no-shadows",
                     "no-shadows", "no-card-shadow", "weather", "baby"] {
            let baby = mode == "baby"
            let url = URL(fileURLWithPath: files[baby ? 1 : 2])
            var doc = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
            doc["nodes"] = (doc["nodes"] as! [[String: Any]]).map { control($0, mode) }
            let text = String(decoding: try JSONSerialization.data(withJSONObject: doc), as: UTF8.self)
            let view = try WispView(json: text)
            var samples = [[Double]]()
            view.onFrame = { frame in
                let c = FrameClocks.self
                let marks = [c.start, c.afterAdvance, c.afterRaster, c.afterCopy, c.beforeSubmit]
                let phases = zip(marks, marks.dropFirst()).map { ($1 - $0) * 1000 }
                samples.append(phases + [frame.milliseconds - phases.reduce(0, +), frame.milliseconds])
            }
            for _ in 0..<190 {
                autoreleasepool {
                    view.advanceFrame(by: 1.0 / 60, size: baby ? (843, 1185) : (873, 1144))
                }
            }
            guard samples.count == 190, view.layer.contents != nil else { fatalError("missing frames") }
            let measured = samples.dropFirst(10)
            let keys = ["advance", "raster", "copy", "image", "submit", "total"]
            var row: [String: Any] = ["case": mode, "frames": measured.count]
            for (i, key) in keys.enumerated() {
                row[key] = measured.reduce(0.0) { $0 + $1[i] } / Double(measured.count)
            }
            print(String(decoding: try JSONSerialization.data(withJSONObject: row), as: UTF8.self))
        }
    }
}
