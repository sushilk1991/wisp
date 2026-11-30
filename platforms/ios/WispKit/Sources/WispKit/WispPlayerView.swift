import SwiftUI

/// Presents an existing WispView. Keep the player in stable view state to preserve playback.
@MainActor
public struct WispPlayerView: View {
    /// The UIKit player hosted by this SwiftUI view.
    public let player: WispView

    /// Presents a player loaded from a bundle, URL or JSON string.
    public init(player: WispView) {
        self.player = player
    }

    public var body: some View {
        HostedView(player: player)
            .onAppear { player.setPresented(true) }
            .onDisappear { player.setPresented(false) }
            .id(ObjectIdentifier(player))
    }

    private struct HostedView: UIViewRepresentable {
        let player: WispView

        func makeUIView(context: Context) -> WispView { player }
        func updateUIView(_ uiView: WispView, context: Context) {}
    }
}
