import XCTest
import UIKit
@testable import WispKit

final class WispKitTests: XCTestCase {
    private static let document = #"""
    {
      "wisp": "0.1",
      "name": "WispKit contract",
      "artboard": {"width": 400, "height": 400},
      "nodes": [
        {"id": "target", "type": "rect", "cx": 200, "cy": 200, "width": 200, "height": 200, "fill": "#ff0000"},
        {"id": "position", "type": "group", "children": []},
        {"id": "velocity", "type": "group", "children": []},
        {"id": "present", "type": "group", "children": []},
        {"id": "inside", "type": "group", "children": []},
        {"id": "down", "type": "group", "children": []},
        {"id": "number", "type": "group", "children": []},
        {"id": "boolean", "type": "group", "children": []}
      ],
      "bindings": [
        {"target": "position.x", "expr": "pointer.x", "mode": "set"},
        {"target": "position.y", "expr": "pointer.y", "mode": "set"},
        {"target": "velocity.x", "expr": "pointer.vx", "mode": "set"},
        {"target": "velocity.y", "expr": "pointer.vy", "mode": "set"},
        {"target": "present.x", "expr": "pointer.present ? 1 : 0", "mode": "set"},
        {"target": "inside.x", "expr": "pointer.inside ? 1 : 0", "mode": "set"},
        {"target": "down.x", "expr": "pointer.down ? 1 : 0", "mode": "set"},
        {"target": "number.x", "expr": "energy", "mode": "set"},
        {"target": "boolean.x", "expr": "enabled ? 1 : 0", "mode": "set"}
      ],
      "machine": {
        "inputs": {
          "energy": {"type": "number", "default": 0, "min": 0, "max": 1},
          "enabled": {"type": "bool", "default": true},
          "title": {"type": "string", "default": "", "maxLength": 4},
          "cry": {"type": "trigger"},
          "love": {"type": "trigger"}
        },
        "layers": [{
          "name": "mood", "initial": "idle", "states": {"idle": {}, "cry": {}, "love": {}},
          "transitions": [
            {"from": "idle", "to": "cry", "when": "cry"},
            {"from": "cry", "to": "love", "when": "love"}
          ]
        }],
        "listeners": [{"on": "click", "target": "target", "do": [{"fire": "cry"}]}]
      }
    }
    """#
    private let frameSize = (width: 64, height: 64)
    private let step = 1.0 / 60

    @MainActor
    private func makePlayer() throws -> WispView {
        return try WispView(json: Self.document)
    }

    @MainActor
    private var isStub: Bool { WispView.engineVersion.hasSuffix("-stub") }

    @MainActor
    private func pointerFlag(_ name: String, in player: WispView) -> Bool? {
        if isStub { return player.valueJSON(for: "pointer.\(name)").flatMap(Bool.init) }
        return player.valueJSON(for: "\(name).x").flatMap(Double.init).map { $0 == 1 }
    }

    @MainActor
    private func pointerX(in player: WispView) -> Double? {
        player.valueJSON(for: isStub ? "pointer.x" : "position.x").flatMap(Double.init)
    }

    @MainActor
    func testValidationPreservesDiagnostics() async throws {
        XCTAssertEqual(WispView.abiRevision, 4)
        do {
            _ = try WispView(json: #"{"wisp":"invalid"}"#)
            XCTFail("Expected a validation error.")
        } catch let WispError.invalidDocument(diagnostics, rawJSON) {
            _ = try makePlayer()
            let version = try XCTUnwrap(diagnostics.first { $0.code == "E101" })
            XCTAssertEqual(version.severity, "error")
            XCTAssertEqual(version.path, "/wisp")
            XCTAssertFalse(version.message.isEmpty)
            XCTAssertTrue(rawJSON.contains("E101"))
        }
        XCTAssertThrowsError(try WispView(json: Self.document + "\0")) { error in
            guard case WispError.invalidSourceEncoding? = error as? WispError else {
                return XCTFail("Unexpected error: \(error)")
            }
        }
    }

    @MainActor
    func testABIRevisionMismatchReportsBothRevisions() throws {
        for actual: UInt32 in [3, 5] {
            XCTAssertThrowsError(try WispView.requireABIRevision(actual)) { error in
                guard case let WispError.incompatibleNativeLibrary(expected, reported)? = error as? WispError else {
                    return XCTFail("Unexpected error: \(error)")
                }
                XCTAssertEqual(expected, 4)
                XCTAssertEqual(reported, actual)
                XCTAssertTrue(error.localizedDescription.contains("revision \(actual)"))
            }
        }
    }

    @MainActor
    func testStringInputRoundTripsThroughNativeEvents() async throws {
        let player = try makePlayer()
        var changes: [WispJSONValue] = []
        player.onEvents = { events in
            changes += events.filter { $0.type == "input" }.compactMap { $0.payload["value"] }
        }
        XCTAssertFalse(player.setString("energy", "text"))
        XCTAssertFalse(player.setString("title\0suffix", "text"))
        XCTAssertTrue(player.setString("title", "A\0😀\nBtail"))
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertTrue(player.setString("title", "A😀\nB"))
        player.advanceFrame(by: step, size: frameSize)
        player.advanceFrame(by: step, size: frameSize)
        if !isStub { XCTAssertEqual(changes, [.string("A😀\nB")]) }
        XCTAssertTrue(player.isSettled)
    }

    @MainActor
    func testDisplayLinkSleepsAndWakesWithoutOverridingPause() async throws {
        let player = try makePlayer()
        let window = hostInWindow(player)
        defer { window.isHidden = true }
        try await waitForRest(in: player)
        XCTAssertTrue(player.isPlaying)
        let callbacks = player.frameCallbacksReceived
        let rendered = player.framesRendered
        XCTAssertTrue(player.setNumber("energy", 0))
        XCTAssertEqual(player.frameLink?.isPaused, true)
        try await Task.sleep(nanoseconds: 80_000_000)
        XCTAssertEqual(player.frameCallbacksReceived, callbacks)
        XCTAssertEqual(player.framesRendered, rendered)

        XCTAssertTrue(player.forwardTouch(.began, at: CGPoint(x: 32, y: 32)))
        XCTAssertTrue(player.forwardTouch(.ended, at: CGPoint(x: 32, y: 32)))
        XCTAssertFalse(player.isSettled)
        XCTAssertEqual(player.frameLink?.isPaused, false)
        try await waitForRest(in: player)
        XCTAssertGreaterThan(player.frameCallbacksReceived, callbacks)
        if !isStub { XCTAssertEqual(player.states["mood"], "cry") }

        player.pause()
        XCTAssertTrue(player.setBool("enabled", false))
        XCTAssertNil(player.frameLink)
        XCTAssertFalse(player.isPlaying)
        player.play()
        XCTAssertEqual(player.frameLink?.isPaused, false)
        try await waitForRest(in: player)

        // A resize while clipped cannot redraw until the view is visible again.
        let scroll = try XCTUnwrap(player.superview as? UIScrollView)
        let oldWidth = try imageWidth(in: player)
        scroll.contentOffset = CGPoint(x: 0, y: 300)
        player.frame.size.width *= 2
        player.setNeedsLayout()
        player.layoutIfNeeded()
        try await waitForClock(in: player, running: false)
        XCTAssertEqual(try imageWidth(in: player), oldWidth)
        scroll.contentOffset = .zero
        try await waitForRest(in: player)
        XCTAssertEqual(try imageWidth(in: player), oldWidth * 2)
    }

    @MainActor
    private func imageWidth(in player: WispView) throws -> Int {
        let contents = try XCTUnwrap(player.layer.contents)
        let image = try XCTUnwrap(CFGetTypeID(contents as CFTypeRef) == CGImage.typeID
                                  ? (contents as! CGImage) : nil)
        return image.width
    }

    @MainActor
    private func waitForRest(in player: WispView) async throws {
        for _ in 0..<120 {
            if player.isSettled, player.frameLink?.isPaused == true { return }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTFail("Expected a settled engine and paused display link.")
    }

    @MainActor
    func testInputsAndFrameUseTheCABI() async throws {
        let player = try makePlayer()
        XCTAssertEqual(player.artboardSize, CGSize(width: 400, height: 400))
        XCTAssertTrue(player.setNumber("energy", 0.75))
        XCTAssertFalse(player.setNumber("energy", .infinity))
        XCTAssertFalse(player.setBool("energy", true))
        XCTAssertTrue(player.setBool("enabled", false))
        XCTAssertFalse(player.fire("unknown"))
        XCTAssertTrue(player.fire("cry"))
        XCTAssertEqual(player.states, ["mood": "idle"])

        player.advanceFrame(by: 0, size: frameSize)
        XCTAssertEqual(player.states, ["mood": "idle"])

        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(player.states, ["mood": "cry"])
        XCTAssertEqual(Double(player.valueJSON(for: isStub ? "energy" : "number.x") ?? ""), 0.75)
        let enabled = player.valueJSON(for: isStub ? "enabled" : "boolean.x")
        if isStub {
            XCTAssertEqual(enabled, "false")
        } else {
            XCTAssertEqual(enabled.flatMap(Double.init), 0)
        }
        let image = try XCTUnwrap(player.layer.contents)
        XCTAssertEqual(CFGetTypeID(image as CFTypeRef), CGImage.typeID)
    }

    @MainActor
    func testTouchEndKeepsLastPositionPresentUntilBackground() async throws {
        let player = try makePlayer()
        player.frame = CGRect(x: 0, y: 0, width: 240, height: 120)
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(pointerFlag("present", in: player), false)
        XCTAssertTrue(player.forwardTouch(.began, at: CGPoint(x: 120, y: 60)))
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(pointerFlag("inside", in: player), true)
        XCTAssertEqual(pointerFlag("down", in: player), true)

        XCTAssertTrue(player.forwardTouch(.ended, at: CGPoint(x: 210, y: 60)))
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(pointerFlag("down", in: player), false)
        XCTAssertEqual(pointerFlag("present", in: player), true)
        XCTAssertEqual(pointerFlag("inside", in: player), false)
        let lastX = try XCTUnwrap(pointerX(in: player))
        XCTAssertEqual(lastX, 500, accuracy: 0.001)

        player.pause()
        XCTAssertEqual(pointerFlag("present", in: player), true)
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(pointerFlag("present", in: player), false)
        XCTAssertEqual(pointerFlag("inside", in: player), false)
        XCTAssertEqual(pointerX(in: player), lastX)
    }

    @MainActor
    func testCancelledTouchReleasesWithoutMovingOrClicking() async throws {
        let player = try makePlayer()
        let control = try makePlayer()
        let center = CGPoint(x: 60, y: 60)
        player.frame = CGRect(x: 0, y: 0, width: 120, height: 120)
        control.frame = player.frame
        XCTAssertFalse(player.forwardTouch(.began, at: CGPoint(x: CGFloat.nan, y: 60)))
        for view in [player, control] {
            XCTAssertTrue(view.forwardTouch(.began, at: center))
            view.advanceFrame(by: step, size: frameSize)
            XCTAssertTrue(view.forwardTouch(.moved, at: CGPoint(x: 72, y: 54)))
            view.advanceFrame(by: step, size: frameSize)
            XCTAssertEqual(pointerFlag("down", in: view), true)
        }

        let positionPaths = isStub ? ["pointer.x", "pointer.y"] : ["position.x", "position.y"]
        let position = try positionPaths.map { try XCTUnwrap(player.valueJSON(for: $0).flatMap(Double.init)) }
        let velocityPaths = isStub ? [] : ["velocity.x", "velocity.y"]
        for path in velocityPaths {
            XCTAssertGreaterThan(abs(try XCTUnwrap(control.valueJSON(for: path).flatMap(Double.init))), 1)
        }

        XCTAssertTrue(player.forwardTouch(.cancelled, at: CGPoint(x: -120, y: -120)))
        for _ in 0..<3 {
            player.advanceFrame(by: step, size: frameSize)
            control.advanceFrame(by: step, size: frameSize)
            XCTAssertEqual(pointerFlag("down", in: player), false)
            XCTAssertEqual(pointerFlag("down", in: control), true)
            XCTAssertEqual(pointerFlag("present", in: player), true)
            XCTAssertEqual(pointerFlag("inside", in: player), true)
            for (path, expected) in zip(positionPaths, position) {
                XCTAssertEqual(player.valueJSON(for: path).flatMap(Double.init), expected)
            }
            for path in velocityPaths {
                let actual = try XCTUnwrap(player.valueJSON(for: path).flatMap(Double.init))
                let expected = try XCTUnwrap(control.valueJSON(for: path).flatMap(Double.init))
                XCTAssertEqual(actual, expected, accuracy: 0.000_001)
            }
        }
        XCTAssertEqual(player.states, ["mood": "idle"])
        XCTAssertTrue(player.forwardTouch(.ended, at: center))
        player.advanceFrame(by: step, size: frameSize)
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(player.states, ["mood": "idle"])

        // The full engine reaches its click listener on a subsequent ordinary tap.
        XCTAssertTrue(player.forwardTouch(.began, at: center))
        XCTAssertTrue(player.forwardTouch(.ended, at: center))
        player.advanceFrame(by: step, size: frameSize)
        player.advanceFrame(by: step, size: frameSize)
        if !isStub { XCTAssertEqual(player.states, ["mood": "cry"]) }

        XCTAssertTrue(player.forwardTouch(.began, at: center))
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(pointerFlag("down", in: player), false)
        XCTAssertEqual(pointerFlag("present", in: player), false)
    }

    @MainActor
    func testDisplayLinkSuspendsAndResumesWithVisibility() async throws {
        let player = try makePlayer()
        let window = hostInWindow(player)
        defer { window.isHidden = true }
        let scroll = try XCTUnwrap(player.superview as? UIScrollView)
        XCTAssertNotNil(player.frameLink)

        scroll.contentOffset = CGPoint(x: 0, y: 300)
        try await waitForClock(in: player, running: false)
        scroll.contentOffset = .zero
        try await waitForClock(in: player, running: true)

        scroll.isHidden = true
        try await waitForClock(in: player, running: false)
        scroll.isHidden = false
        try await waitForClock(in: player, running: true)

        player.isHidden = true
        XCTAssertNil(player.frameLink)
        player.isHidden = false
        XCTAssertNotNil(player.frameLink)
        player.removeFromSuperview()
        XCTAssertNil(player.frameLink)
    }

    @MainActor
    func testReduceMotionAndExplicitPauseControlDisplayLink() async throws {
        let player = try makePlayer()
        let window = hostInWindow(player)
        defer { window.isHidden = true }
        player.setReduceMotionEnabled(true)
        XCTAssertFalse(player.isPlaying)
        XCTAssertNil(player.frameLink)
        player.setNeedsLayout()
        player.layoutIfNeeded()
        XCTAssertNotNil(player.layer.contents)

        player.setReduceMotionEnabled(false)
        XCTAssertTrue(player.isPlaying)
        XCTAssertNotNil(player.frameLink)
        player.pause()
        player.setReduceMotionEnabled(true)
        player.setReduceMotionEnabled(false)
        XCTAssertFalse(player.isPlaying)
        XCTAssertNil(player.frameLink)
        player.play()
        XCTAssertNotNil(player.frameLink)
    }

    @MainActor
    private func hostInWindow(_ player: WispView) -> UIWindow {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 240, height: 240))
        let scroll = UIScrollView(frame: window.bounds)
        scroll.contentSize = CGSize(width: 240, height: 600)
        player.frame = CGRect(x: 0, y: 0, width: 64, height: 64)
        window.addSubview(scroll)
        scroll.addSubview(player)
        window.isHidden = false
        player.setReduceMotionEnabled(false)
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        return window
    }

    @MainActor
    private func waitForClock(in player: WispView, running: Bool) async throws {
        for _ in 0..<100 {
            if (player.frameLink != nil) == running { return }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTFail("Expected display link to be \(running ? "running" : "stopped").")
    }

    @MainActor
    func testStreamsAndCallbackIndependentlyReceiveEvents() async throws {
        let player = try makePlayer()
        let received = expectation(description: "Both subscribers received the transition")
        received.expectedFulfillmentCount = 2
        let subscribers = (0..<2).map { _ in
            let stream = player.events()
            return Task { @MainActor in
                for await event in stream {
                    XCTAssertEqual(event.type, "statechange")
                    XCTAssertEqual(event.payload["to"], .string("cry"))
                    received.fulfill()
                    return
                }
            }
        }
        defer { subscribers.forEach { $0.cancel() } }
        var callback: [WispEvent] = []
        var states: [String: String] = [:]
        player.onEvents = { callback += $0 }
        player.onStatesChange = { states = $0 }

        XCTAssertTrue(player.fire("cry"))
        player.advanceFrame(by: step, size: frameSize)
        await fulfillment(of: [received], timeout: 2)
        XCTAssertEqual(callback.count, 1)
        XCTAssertEqual(callback.first?.fields["to"] as? String, "cry")
        XCTAssertEqual(states, ["mood": "cry"])
        player.advanceFrame(by: step, size: frameSize)
        XCTAssertEqual(callback.count, 1)
    }

    @MainActor
    func testBoundedStreamFinishesWhenThePlayerIsReleased() async throws {
        var player: WispView? = try makePlayer()
        let stream = try XCTUnwrap(player?.events(bufferingPolicy: .bufferingNewest(1)))
        player?.fire("cry")
        player?.advanceFrame(by: step, size: frameSize)
        player?.fire("love")
        player?.advanceFrame(by: step, size: frameSize)
        player = nil

        let finished = expectation(description: "Stream delivered the newest event and then finished")
        let task = Task { @MainActor in
            var payloads: [WispJSONValue] = []
            for await event in stream {
                if let state = event.payload["to"] { payloads.append(state) }
            }
            XCTAssertEqual(payloads, [.string("love")])
            finished.fulfill()
        }
        defer { task.cancel() }
        await fulfillment(of: [finished], timeout: 2)
    }
}
