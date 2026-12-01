import Foundation
import UIKit
import Wisp

/// A validation finding from the native Wisp engine.
public struct WispDiagnostic: Decodable, Equatable, Sendable {
    /// Native severity, such as error or warning.
    public let severity: String
    /// Stable validation code, such as E101.
    public let code: String
    /// JSON Pointer locating the affected field, or an empty string for the root.
    public let path: String
    public let message: String
    /// Suggested repair, when supplied by the engine.
    public let hint: String?
}

/// Errors specific to locating, decoding or validating a Wisp document.
public enum WispError: LocalizedError {
    case documentNotFound(String)
    case invalidSourceEncoding
    /// The linked library uses a different C contract than WispKit.
    case incompatibleNativeLibrary(expected: UInt32, actual: UInt32)
    /// Native diagnostics and the original JSON, preserved even if decoding fails.
    case invalidDocument(diagnostics: [WispDiagnostic], nativeJSON: String)

    public var errorDescription: String? {
        switch self {
        case let .documentNotFound(name):
            return "Wisp document not found: \(name)"
        case .invalidSourceEncoding:
            return "Wisp expects UTF-8 JSON without NUL characters."
        case let .incompatibleNativeLibrary(expected, actual):
            return "WispKit requires native ABI revision \(expected). The linked Wisp library reports revision \(actual)."
        case let .invalidDocument(diagnostics, nativeJSON):
            return diagnostics.isEmpty ? "Wisp could not load the document. \(nativeJSON)" : diagnostics.map {
                let location = $0.path.isEmpty ? "" : " at \($0.path)"
                return "\($0.code)\(location): \($0.message)"
            }.joined(separator: "\n")
        }
    }
}

/// Fits the artboard to the view while preserving its aspect ratio.
public enum WispFit: Int32, Sendable {
    /// Shows the entire artboard and fills the remaining area with the clear color.
    case contain = 0
    /// Fills the view and crops the artboard where needed.
    case cover = 1
}

/// Time spent producing a frame and its raster dimensions in pixels.
public struct WispFrameTiming: Sendable {
    /// Main-thread advance, raster, image snapshot and layer submission.
    public let milliseconds: Double
    public let width: Int
    public let height: Int
}

@MainActor
private final class NativeInstance {
    let handle: OpaquePointer

    init(json: String, seed: UInt32) throws {
        try WispView.requireABIRevision(WispView.abiRevision)
        guard !json.utf8.contains(0) else { throw WispError.invalidSourceEncoding }
        guard let handle = json.withCString({ wisp_create($0, seed) }) else {
            let error = wisp_last_error().map { String(cString: $0) } ?? "[]"
            let diagnostics = (try? JSONDecoder().decode([WispDiagnostic].self, from: Data(error.utf8))) ?? []
            throw WispError.invalidDocument(diagnostics: diagnostics, nativeJSON: error)
        }
        self.handle = handle
    }

    isolated deinit { wisp_destroy(handle) }
}

/// A UIKit view that owns, renders and drives one native Wisp instance.
@MainActor
public final class WispView: UIView {
    private static let expectedABIRevision: UInt32 = 4

    /// C ABI revision reported by the linked native library.
    public static var abiRevision: UInt32 { wisp_abi_revision() }

    static func requireABIRevision(_ revision: UInt32) throws {
        guard revision == expectedABIRevision else {
            throw WispError.incompatibleNativeLibrary(expected: expectedABIRevision, actual: revision)
        }
    }

    /// Version reported by the linked native library.
    public static var engineVersion: String {
        wisp_version().map { String(cString: $0) } ?? ""
    }

    /// How to fit the artboard into the view's bounds. Defaults to contain.
    public var fit: WispFit = .contain {
        didSet { setNeedsLayout() }
    }
    /// Outside-artboard color in 0xRRGGBBAA order.
    public var clearRGBA: UInt32 = 0 {
        didSet { setNeedsLayout() }
    }
    /// Receives each nonempty event batch on the main actor, independently of streams.
    public var onEvents: (([WispEvent]) -> Void)?
    /// Receives a snapshot when the active state of a layer changes.
    public var onStatesChange: (([String: String]) -> Void)?
    /// Receives timing for each presented frame that advanced the clock.
    public var onFrame: ((WispFrameTiming) -> Void)?
    /// Whether playback is requested and allowed by Reduce Motion.
    /// Offscreen or inactive views suspend their clock automatically.
    public var isPlaying: Bool { wantsPlayback && !reduceMotionEnabled }
    /// Whether the engine can stay at rest until its next input or pointer event.
    public var isSettled: Bool { wisp_is_settled(native.handle) != 0 }
    /// Successful frame submissions, including layout redraws.
    public private(set) var framesRendered = 0
    /// All display link callbacks, including callbacks that could not render.
    public private(set) var frameCallbacksReceived = 0

    /// The intrinsic artboard dimensions, in document pixels.
    public var artboardSize: CGSize {
        CGSize(width: wisp_artboard_width(native.handle), height: wisp_artboard_height(native.handle))
    }

    /// Upper bound on the raster's pixel count. A larger view is rasterized smaller and scaled up,
    /// which keeps frame cost bounded. Defaults to 1,000,000; a full-screen view that must stay
    /// sharp can raise it (clamped to 1...4096²).
    public var maximumPixelCount = 1_000_000 {
        didSet { maximumPixelCount = min(max(maximumPixelCount, 1), maximumSide * maximumSide) }
    }

    private let native: NativeInstance
    private let maximumSide = 4096
    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    private(set) var frameLink: CADisplayLink?
    private var visibilityTimer: Timer?
    private var lastTimestamp: CFTimeInterval?
    private var frameRequested = true
    private var appIsActive: Bool
    private var presentationIsVisible = true
    private var wantsPlayback = true
    private var reduceMotionEnabled = UIAccessibility.isReduceMotionEnabled
    private var primaryTouch: UITouch?
    private var lastTouchPosition: CGPoint?
    private var raster = Data()
    private var renderedLayout: FrameLayout?
    private var lastStates: [String: String] = [:]
    private let eventStreams = WispEventStreams()

    /// Creates a player from UTF-8 JSON. A validation failure contains the original diagnostics.
    /// The seed controls deterministic randomness in the native engine.
    public init(json: String, seed: UInt32 = 1) throws {
        native = try NativeInstance(json: json, seed: seed)
        appIsActive = UIApplication.shared.applicationState == .active
        super.init(frame: .zero)
        isMultipleTouchEnabled = false
        layer.contentsGravity = .resize
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(didBecomeActive),
                           name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(willResignActive),
                           name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(resetPointer),
                           name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(reduceMotionDidChange),
                           name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitDisplayScale.self]) { (view: WispView, _) in
                view.setNeedsLayout()
            }
        }
    }

    isolated deinit {
        frameLink?.invalidate()
        visibilityTimer?.invalidate()
    }

    /// Loads a local file. Use load(from:seed:) to fetch an HTTP(S) URL.
    public convenience init(url: URL, seed: UInt32 = 1) throws {
        guard url.isFileURL else { throw URLError(.unsupportedURL) }
        try self.init(json: String(contentsOf: url, encoding: .utf8), seed: seed)
    }

    /// Loads a bundle resource such as "baby.wisp.json".
    public convenience init(resource: String, bundle: Bundle = .main, seed: UInt32 = 1) throws {
        guard let url = bundle.url(forResource: resource, withExtension: nil) else {
            throw WispError.documentNotFound(resource)
        }
        try self.init(url: url, seed: seed)
    }

    /// Loads a local file or fetches a document from an HTTP(S) URL.
    public static func load(from url: URL, seed: UInt32 = 1) async throws -> WispView {
        if url.isFileURL { return try WispView(url: url, seed: seed) }
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            throw URLError(.unsupportedURL)
        }
        let (data, response) = try await URLSession.shared.data(from: url)
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else {
            throw URLError(.badServerResponse)
        }
        guard let json = String(data: data, encoding: .utf8) else {
            throw WispError.invalidSourceEncoding
        }
        return try WispView(json: json, seed: seed)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) {
        fatalError("Create WispView with a Wisp document.")
    }

    /// Requests playback when the view is visible, active and Reduce Motion is off.
    public func play() {
        wantsPlayback = true
        requestFrame()
    }

    /// Freezes time until play is requested. Pending inputs remain queued.
    public func pause() {
        wantsPlayback = false
        updateClock()
    }

    /// Queues a trigger for the next step. Returns false if it is unknown or mistyped.
    @discardableResult
    public func fire(_ name: String) -> Bool {
        guard !name.utf8.contains(0) else { return false }
        let accepted = name.withCString { wisp_fire(native.handle, $0) != 0 }
        if accepted { requestFrame() }
        return accepted
    }

    /// Updates a numeric input. Returns false if it is unknown, mistyped or non-finite.
    @discardableResult
    public func setNumber(_ name: String, _ value: Double) -> Bool {
        guard value.isFinite, !name.utf8.contains(0) else { return false }
        let accepted = name.withCString { wisp_set_number(native.handle, $0, value) != 0 }
        if accepted && !isSettled { requestFrame() }
        return accepted
    }

    /// Updates a Boolean input. Returns false if it is unknown or mistyped.
    @discardableResult
    public func setBool(_ name: String, _ value: Bool) -> Bool {
        guard !name.utf8.contains(0) else { return false }
        let accepted = name.withCString { wisp_set_bool(native.handle, $0, value ? 1 : 0) != 0 }
        if accepted && !isSettled { requestFrame() }
        return accepted
    }

    /// Updates a UTF-8 string input. Returns false if it is unknown or mistyped.
    @discardableResult
    public func setString(_ name: String, _ value: String) -> Bool {
        guard !name.utf8.contains(0) else { return false }
        // NUL is stripped by the spec, but a C string cannot carry it to the engine.
        let text = value.replacingOccurrences(of: "\0", with: "")
        let accepted = name.withCString { key in
            text.withCString { wisp_set_string(native.handle, key, $0) != 0 }
        }
        if accepted && !isSettled { requestFrame() }
        return accepted
    }

    /// A snapshot of current layer names and their active states.
    public var states: [String: String] {
        wisp_states_json(native.handle).flatMap {
            try? JSONDecoder().decode([String: String].self, from: Data(String(cString: $0).utf8))
        } ?? [:]
    }

    /// Subscribes to future engine events in delivery order. Each call creates an independent stream.
    /// The default keeps the newest 64 unread events. Cancel the consumer task to unsubscribe.
    /// The stream finishes when the player is released.
    public func events(
        bufferingPolicy: AsyncStream<WispEvent>.Continuation.BufferingPolicy = .bufferingNewest(64)
    ) -> AsyncStream<WispEvent> {
        eventStreams.subscribe(bufferingPolicy: bufferingPolicy)
    }

    public override var isHidden: Bool {
        didSet { updateClock() }
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        setNeedsLayout()
        updateClock()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if #unavailable(iOS 17.0), previousTraitCollection?.displayScale != traitCollection.displayScale {
            setNeedsLayout()
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        if renderedLayout != frameLayout { drawFrame(dt: 0) }
        updateClock()
    }

    func setPresented(_ isPresented: Bool) {
        presentationIsVisible = isPresented
        if isPresented { setNeedsLayout() }
        updateClock()
    }

    @objc private func didBecomeActive() {
        appIsActive = true
        if !isPlaying { drawFrame(dt: 0) }
        requestFrame()
    }

    @objc private func willResignActive() {
        appIsActive = false
        updateClock()
    }

    @objc private func reduceMotionDidChange() {
        setReduceMotionEnabled(UIAccessibility.isReduceMotionEnabled)
    }

    func setReduceMotionEnabled(_ enabled: Bool) {
        reduceMotionEnabled = enabled
        updateClock()
    }

    private var isVisible: Bool {
        guard let window, !bounds.isEmpty, convert(bounds, to: window).intersects(window.bounds) else {
            return false
        }
        var ancestor: UIView? = self
        while let view = ancestor {
            if view.isHidden || view.alpha <= 0.01 { return false }
            if view.clipsToBounds, !convert(bounds, to: view).intersects(view.bounds) { return false }
            ancestor = view.superview
        }
        return true
    }

    private func requestFrame() {
        frameRequested = true
        updateClock()
    }

    private func updateClock() {
        let canSchedule = isPlaying && appIsActive && presentationIsVisible && window != nil && !isHidden
        if canSchedule && isVisible {
            visibilityTimer?.invalidate()
            visibilityTimer = nil
            if frameLink == nil {
                let target = FrameTarget(self)
                let link = CADisplayLink(target: target, selector: #selector(FrameTarget.tick(_:)))
                link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
                link.add(to: .main, forMode: .common)
                frameLink = link
            }
            let sleeping = !frameRequested && isSettled && renderedLayout == frameLayout
            frameLink?.isPaused = sleeping
            if sleeping { lastTimestamp = nil }
            return
        }

        frameLink?.invalidate()
        frameLink = nil
        lastTimestamp = nil
        if !canSchedule {
            visibilityTimer?.invalidate()
            visibilityTimer = nil
        } else if visibilityTimer == nil {
            // Scrolling or hiding an ancestor may never generate a layout callback on this view.
            let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.updateClock()
                }
            }
            timer.tolerance = 0.05
            RunLoop.main.add(timer, forMode: .common)
            visibilityTimer = timer
        }
    }

    fileprivate func tick(_ link: CADisplayLink) {
        frameCallbacksReceived += 1
        guard isVisible else {
            updateClock()
            return
        }
        let displayInterval = link.targetTimestamp - link.timestamp
        let firstStep = min(1.0 / 30, displayInterval > 0 ? displayInterval : 1.0 / 60)
        let elapsed = lastTimestamp.map { min(0.25, max(0, link.timestamp - $0)) } ?? firstStep
        lastTimestamp = link.timestamp
        frameRequested = false
        drawFrame(dt: elapsed)
        // Client frame/event callbacks may already have requested another frame.
        if isSettled && !frameRequested { updateClock() }
    }

    private struct FrameLayout: Equatable {
        let size: CGSize
        let scale: CGFloat
        let fit: WispFit
        let clearRGBA: UInt32
    }

    private var frameLayout: FrameLayout {
        FrameLayout(size: bounds.size, scale: window?.screen.scale ?? traitCollection.displayScale,
                    fit: fit, clearRGBA: clearRGBA)
    }

    private var pixelSize: (width: Int, height: Int)? {
        guard bounds.width > 0, bounds.height > 0,
              bounds.width.isFinite, bounds.height.isFinite else { return nil }
        let limit = min(CGFloat(maximumSide) / max(bounds.width, bounds.height),
                        sqrt(CGFloat(maximumPixelCount) / bounds.width / bounds.height),
                        max(1, frameLayout.scale))
        let width = max(1, Int((bounds.width * limit).rounded(.down)))
        let height = max(1, Int((bounds.height * limit).rounded(.down)))
        return (width, height)
    }

    private func drawFrame(dt: Double) {
        guard appIsActive, presentationIsVisible, isVisible, let size = pixelSize else { return }
        let layout = frameLayout
        let rendered = framesRendered
        advanceFrame(by: dt, size: size)
        if framesRendered != rendered { renderedLayout = layout }
    }

    func advanceFrame(by dt: Double, size: (width: Int, height: Int)) {
        guard (1...maximumSide).contains(size.width), (1...maximumSide).contains(size.height),
              size.width * size.height <= maximumPixelCount else { return }
        let started = CACurrentMediaTime()
        wisp_advance(native.handle, dt)
        let stride = size.width * 4
        let count = stride * size.height
        if raster.count != count {
            raster = Data(count: count)
        }
        let snapshot: Data? = raster.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            guard let pixels = bytes.bindMemory(to: UInt8.self).baseAddress,
                  wisp_render_rgba(native.handle, pixels, bytes.count, UInt32(size.width), UInt32(size.height),
                                   UInt32(stride), fit.rawValue, clearRGBA) != 0 else { return nil }
            // Core Animation may read the image after this frame. Its immutable snapshot must
            // own the pixels while the native scratch buffer is reused for the next raster.
            return Data(bytes: pixels, count: count)
        }
        if let snapshot, let provider = CGDataProvider(data: snapshot as CFData),
           let image = CGImage(width: size.width, height: size.height, bitsPerComponent: 8,
                               bitsPerPixel: 32, bytesPerRow: stride, space: colorSpace,
                               bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
                                   .union(.byteOrder32Big),
                               provider: provider, decode: nil, shouldInterpolate: true,
                               intent: .defaultIntent) {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            layer.contents = image
            CATransaction.commit()
            framesRendered += 1
            if dt > 0 {
                onFrame?(WispFrameTiming(milliseconds: (CACurrentMediaTime() - started) * 1000,
                                         width: size.width, height: size.height))
            }
        }
        deliverChanges()
    }

    private func deliverChanges() {
        // Copy before any other native call can invalidate the returned string.
        if let eventsJSON = wisp_drain_events_json(native.handle),
           onEvents != nil || eventStreams.hasSubscribers,
           let events = try? JSONDecoder().decode([WispEvent].self, from: Data(String(cString: eventsJSON).utf8)),
           !events.isEmpty {
            eventStreams.publish(events)
            onEvents?(events)
        }
        if let onStatesChange {
            let current = states
            if current != lastStates {
                lastStates = current
                onStatesChange(current)
            }
        }
    }

    private func artboardPoint(at location: CGPoint) -> CGPoint? {
        guard let size = pixelSize else { return nil }
        let viewX = (location.x - bounds.minX) * CGFloat(size.width) / bounds.width
        let viewY = (location.y - bounds.minY) * CGFloat(size.height) / bounds.height
        var x = 0.0
        var y = 0.0
        guard wisp_view_to_artboard(native.handle, UInt32(size.width), UInt32(size.height),
                                    fit.rawValue, Double(viewX), Double(viewY), &x, &y) != 0 else { return nil }
        return CGPoint(x: x, y: y)
    }

    @discardableResult
    func forwardTouch(_ phase: UITouch.Phase, at location: CGPoint) -> Bool {
        if phase == .cancelled { return cancelTouch() }
        guard let point = artboardPoint(at: location) ?? (phase == .ended ? lastTouchPosition : nil) else {
            return false
        }
        switch phase {
        case .began: wisp_pointer_down(native.handle, Double(point.x), Double(point.y))
        case .moved: wisp_pointer_move(native.handle, Double(point.x), Double(point.y))
        case .ended: wisp_pointer_up(native.handle, Double(point.x), Double(point.y))
        default: return false
        }
        lastTouchPosition = phase == .ended ? nil : point
        requestFrame()
        return true
    }

    func valueJSON(for path: String) -> String? {
        path.withCString { wisp_value_json(native.handle, $0).map { String(cString: $0) } }
    }

    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard primaryTouch == nil, let touch = touches.first,
              forwardTouch(.began, at: touch.location(in: self)) else { return }
        primaryTouch = touch
    }

    public override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let touch = primaryTouch, touches.contains(touch) else { return }
        forwardTouch(.moved, at: touch.location(in: self))
    }

    public override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let touch = primaryTouch, touches.contains(touch) else { return }
        primaryTouch = nil
        forwardTouch(.ended, at: touch.location(in: self))
    }

    public override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let touch = primaryTouch, touches.contains(touch) else { return }
        cancelTouch()
    }

    @discardableResult
    private func cancelTouch() -> Bool {
        primaryTouch = nil
        guard lastTouchPosition != nil else { return false }
        lastTouchPosition = nil
        wisp_pointer_cancel(native.handle)
        requestFrame()
        return true
    }

    @objc private func resetPointer() {
        cancelTouch()
        wisp_pointer_leave(native.handle)
        requestFrame()
    }
}

@MainActor
private final class FrameTarget: NSObject {
    weak var view: WispView?

    init(_ view: WispView) {
        self.view = view
    }

    @objc func tick(_ link: CADisplayLink) {
        guard let view else {
            link.invalidate()
            return
        }
        view.tick(link)
    }
}
