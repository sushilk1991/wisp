import SwiftUI
import WispKit

@MainActor
struct RuntimeScreen: View {
    @State private var player: WispView?

    var body: some View {
        Group {
            if let player {
                WispPlayerView(player: player)
            }
        }
        .task {
            if player == nil {
                // WispView requires a valid document. This artboard has no nodes or animation.
                player = try! WispView(json: """
                    {"wisp":"0.1","name":"empty","artboard":{"width":1,"height":1},"nodes":[]}
                    """)
            }
        }
    }
}
