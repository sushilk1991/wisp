import SwiftUI
import WispKit

@main
struct WispDemoApp: App {
    var body: some Scene {
        // `-showcase YES -document Onboarding` shows one document full screen with no controls.
        WindowGroup {
            if UserDefaults.standard.bool(forKey: "showcase") { ShowcaseScreen() } else { PlaybackScreen() }
        }
    }
}

private enum DemoDocument: String, CaseIterable {
    case baby = "Baby"
    case weather = "Weather"
    case mascot = "Mascot"
    case toggle = "Toggle"
    case text = "Text"
    case onboarding = "Onboarding"
    case recap = "Recap"
    case kibo = "Kibo"

    /// The documents on the demo screen's picker; the rest open with `-document`.
    static let picker: [DemoDocument] = [.baby, .weather, .mascot, .toggle, .text]

    var resource: String {
        switch self {
        case .baby: return "demo.wisp.json"
        case .weather: return "weather.wisp.json"
        case .mascot: return "mascot-everywhere.wisp.json"
        case .toggle: return "toggle.wisp.json"
        case .text: return "runtime-text.wisp.json"
        case .onboarding: return "onboarding.wisp.json"
        case .recap: return "recap.wisp.json"
        case .kibo: return "mascot.wisp.json"
        }
    }

    var primaryLayer: String {
        switch self {
        case .baby: return "mood"
        case .weather: return "weather"
        case .mascot: return "chrome"
        case .toggle: return "state"
        case .onboarding: return "route"
        case .text, .recap, .kibo: return ""
        }
    }
}

/// One document edge to edge, under the status bar and home indicator, with nothing else on screen.
private struct ShowcaseScreen: View {
    private let document = UserDefaults.standard.string(forKey: "document")
        .flatMap(DemoDocument.init(rawValue:)) ?? .onboarding
    @Environment(\.displayScale) private var displayScale
    @State private var player: WispView?
    @State private var background = Color.black
    @State private var darkBackground = false
    @State private var error: String?

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                background
                if let player {
                    WispPlayerView(player: player)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Wisp animation")
                        .accessibilityIdentifier("wisp.animation")
                        .onAppear { fit(player, to: proxy.size) }
                        .onChange(of: proxy.size) { fit(player, to: $0) }
                } else if let error {
                    Text(error).font(.callout).foregroundStyle(.red).padding(24)
                }
            }
        }
        .ignoresSafeArea()
        .statusBarHidden(false)
        .preferredColorScheme(darkBackground ? .dark : .light)
        .task {
            do {
                let view = try WispView(resource: document.resource)
                let rgba = Self.artboardBackground(resource: document.resource)
                view.clearRGBA = rgba
                let (r, g, b) = (Double(rgba >> 24 & 0xFF), Double(rgba >> 16 & 0xFF), Double(rgba >> 8 & 0xFF))
                background = Color(red: r / 255, green: g / 255, blue: b / 255)
                darkBackground = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5
                player = view
            } catch {
                self.error = error.localizedDescription
                print("wisp.showcase \(document.rawValue) failed: \(error.localizedDescription)")
            }
        }
    }

    /// Cover when it crops at most 4% of the artboard (a portrait document on a phone), so the
    /// document's own edges reach the screen's; otherwise contain on the artboard colour.
    private func fit(_ player: WispView, to size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        let artboard = player.artboardSize
        guard artboard.width > 0, artboard.height > 0 else { return }
        let ratio = (artboard.width / artboard.height) / (size.width / size.height)
        player.fit = 1 - min(ratio, 1 / ratio) <= 0.04 ? .cover : .contain
        // Full-screen pixels, so the showcase is as sharp as the screen.
        player.maximumPixelCount = Int((size.width * displayScale).rounded(.up) * (size.height * displayScale).rounded(.up))
    }

    /// `artboard.background` as 0xRRGGBBAA; the C ABI does not expose it, so read the bundled JSON.
    private static func artboardBackground(resource: String) -> UInt32 {
        guard let url = Bundle.main.url(forResource: resource, withExtension: nil),
              let data = try? Data(contentsOf: url),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let artboard = root["artboard"] as? [String: Any],
              let hex = (artboard["background"] as? String)?.trimmingCharacters(in: CharacterSet(charactersIn: "#")),
              hex.count == 6 || hex.count == 8, let value = UInt32(hex, radix: 16) else { return 0xFFFFFFFF }
        return hex.count == 6 ? value << 8 | 0xFF : value
    }
}

private struct PlaybackScreen: View {
    private typealias Document = DemoDocument

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    // `-document Mascot` (any picker title) opens that document at launch, for timing runs.
    @State private var document = UserDefaults.standard.string(forKey: "document")
        .flatMap(Document.init(rawValue:)) ?? .baby
    @State private var player: WispView?
    @State private var states: [String: String] = [:]
    // `-paused YES` starts on the first frame, so two builds can be compared pixel for pixel.
    @State private var wantsPlayback = !UserDefaults.standard.bool(forKey: "paused")
    @State private var condition = 0
    @State private var temperature = 22.0
    @State private var night = false
    @State private var followPointer = true
    @State private var error: String?
    @State private var restCheck: Task<Void, Never>?
    @State private var restResult: String?
    @State private var toggleSettled = false
    @StateObject private var timing = FrameSamples()

    private let moods = ["cry", "love", "no", "flail", "laugh", "surprise", "calm"]
    private let weatherConditions = ["Clear", "Partly cloudy", "Rain", "Thunderstorm", "Snow"]
    private let ink = Color(red: 0.19, green: 0.16, blue: 0.15)
    private let paper = Color(red: 0.97, green: 0.94, blue: 0.90)

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            HStack {
                Text("Wisp")
                    .font(.system(.largeTitle, design: .serif).weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button {
                    guard let player else { return }
                    if wantsPlayback { player.pause() } else { player.play() }
                    wantsPlayback.toggle()
                } label: {
                    let playback = wantsPlayback && !reduceMotion
                    Label(playback ? "Pause" : "Play", systemImage: playback ? "pause" : "play")
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                }
                .disabled(player == nil || reduceMotion)
            }

            Picker("Document", selection: $document) {
                ForEach(Document.picker, id: \.self) { option in
                    Text(option.rawValue).tag(option)
                }
            }
            .pickerStyle(.segmented)

            ZStack {
                RoundedRectangle(cornerRadius: 22)
                    .fill(.white.opacity(0.6))
                if let player {
                    WispPlayerView(player: player)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Wisp animation")
                        .accessibilityIdentifier("wisp.animation")
                } else if let error {
                    Text(error)
                        .font(.callout)
                        .foregroundStyle(.red)
                        .padding(18)
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipShape(RoundedRectangle(cornerRadius: 22))
            .overlay {
                RoundedRectangle(cornerRadius: 22)
                    .strokeBorder(ink.opacity(0.11), lineWidth: 1)
                    .allowsHitTesting(false)
            }

            switch document {
            case .baby: moodControls
            case .weather: weatherControls
            case .mascot:
                Toggle("Follow pointer", isOn: $followPointer)
                    .onChange(of: followPointer) { player?.setBool("followPointer", $0) }
                    .frame(minHeight: 44)
                    .disabled(player == nil)
            case .toggle:
                Button("Measure 5 seconds at rest", action: measureRest)
                    .frame(minHeight: 44)
                    .disabled(!toggleSettled || restCheck != nil)
            case .onboarding, .recap, .kibo:
                EmptyView()
            case .text:
                Button("Set title") { player?.setString("title", "Hello, Wisp!") }
                    .frame(minHeight: 44)
                    .disabled(player == nil)
            }

            VStack(alignment: .leading, spacing: 4) {
                let layer = document.primaryLayer
                Text(states[layer].map { "\(layer): \($0)" } ?? " ")
                    .font(.caption.monospaced())
                    .accessibilityIdentifier("wisp.states")
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(stateLine)
                        .font(.caption2.monospacedDigit())
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                }
                Text(timing.summary ?? " ")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(ink.opacity(0.75))
                    .accessibilityHidden(timing.summary == nil)
                    .accessibilityIdentifier("wisp.timing")
                if document == .toggle {
                    Text(restResult ?? (toggleSettled ? "Settled" : "Animating"))
                        .font(.caption.monospacedDigit())
                        .accessibilityIdentifier("wisp.restCheck")
                }
            }
            .frame(minHeight: 32, alignment: .topLeading)
        }
        .padding(19)
        .foregroundStyle(ink)
        .tint(ink)
        .background(paper.ignoresSafeArea())
        .preferredColorScheme(.light)
        .task(id: document) {
            restCheck?.cancel()
            restCheck = nil
            restResult = nil
            toggleSettled = false
            player?.pause()
            player = nil
            states = [:]
            error = nil
            timing.reset()
            do {
                let view = try WispView(resource: document.resource)
                view.clearRGBA = 0xFAF5EDFF
                if !wantsPlayback { view.pause() }
                if document == .mascot {
                    view.setBool("followPointer", followPointer)
                }
                if document == .weather {
                    view.setNumber("condition", Double(condition))
                    view.setNumber("temp", temperature)
                    view.setBool("night", night)
                }
                view.onStatesChange = { states = $0 }
                view.onFrame = { [weak timing = timing, weak view] frame in
                    timing?.record(frame)
                    if document == .toggle, let view, toggleSettled != view.isSettled {
                        toggleSettled = view.isSettled
                        restResult = nil
                    }
                }
                states = view.states
                player = view
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func measureRest() {
        guard let player, player.isPlaying, player.isSettled else {
            restResult = "Wait for the toggle to settle, then try again."
            return
        }
        let callbacks = player.frameCallbacksReceived
        let frames = player.framesRendered
        restCheck = Task { @MainActor in
            do {
                try await Task.sleep(nanoseconds: 5_000_000_000)
                let delta = player.frameCallbacksReceived - callbacks
                let rendered = player.framesRendered - frames
                restResult = "\(delta) callbacks, \(rendered) frames in 5 s"
            } catch { return }
            restCheck = nil
        }
    }

    private var moodControls: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(moods, id: \.self) { mood in
                    Button(mood.capitalized) { player?.fire(mood) }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 6)
                        .frame(minWidth: 44, minHeight: 44)
                        .background(
                            states["mood"] == mood ? ink.opacity(0.16) : .white.opacity(0.62),
                            in: RoundedRectangle(cornerRadius: 10)
                        )
                        .accessibilityIdentifier("wisp.mood.\(mood)")
                }
            }
            .buttonStyle(.plain)
        }
        .disabled(player == nil)
    }

    private var weatherControls: some View {
        VStack(spacing: 4) {
            HStack(spacing: 12) {
                Menu {
                    Picker("Condition", selection: $condition) {
                        ForEach(weatherConditions.indices, id: \.self) { index in
                            Text(weatherConditions[index]).tag(index)
                        }
                    }
                } label: {
                    Label(weatherConditions[condition], systemImage: "chevron.down")
                        .frame(minHeight: 44)
                }
                .accessibilityLabel("Condition")
                .accessibilityValue(weatherConditions[condition])
                .accessibilityIdentifier("wisp.weather.condition")
                Spacer()
                Toggle("Night", isOn: $night)
                    .fixedSize()
                Button { player?.fire("refresh") } label: {
                    Image(systemName: "arrow.clockwise").frame(width: 44, height: 44)
                }
                .accessibilityLabel("Refresh")
            }
            HStack {
                Text("Temperature")
                Slider(value: $temperature, in: -10...40, step: 1) { Text("Temperature") }
                    .accessibilityIdentifier("wisp.weather.temperature")
            }
        }
        .font(.subheadline)
        .onChange(of: condition) { player?.setNumber("condition", Double($0)) }
        .onChange(of: temperature) { player?.setNumber("temp", $0) }
        .onChange(of: night) { player?.setBool("night", $0) }
        .disabled(player == nil)
    }

    private var stateLine: String {
        let layers = states.filter { $0.key != document.primaryLayer }.sorted { $0.key < $1.key }
        return layers.isEmpty ? " " : layers.map { "\($0.key): \($0.value)" }.joined(separator: "  ·  ")
    }
}

@MainActor
private final class FrameSamples: ObservableObject {
    @Published private(set) var summary: String?
    private var count = 0
    private var samples: [Double] = []
    private var width = 0
    private var height = 0

    func reset() {
        width = 0
        height = 0
        count = 0
        samples.removeAll(keepingCapacity: true)
        if summary != nil { summary = nil }
    }

    func record(_ frame: WispFrameTiming) {
        if frame.width != width || frame.height != height {
            reset()
            width = frame.width
            height = frame.height
        }
        guard count < 190 else { return }
        count += 1
        if count <= 10 { return }
        samples.append(frame.milliseconds)
        if count == 190 {
            // Nearest-rank 95th percentile of the 180 measured frames.
            let sorted = samples.sorted()
            let p95 = sorted[(sorted.count * 95 + 99) / 100 - 1]
            let mean = samples.reduce(0, +) / Double(samples.count)
            summary = String(format: "%.2f ms/frame  ·  p95 %.2f  ·  %d × %d", mean, p95, width, height)
            print("wisp.timing \(summary!)")
        }
    }
}
