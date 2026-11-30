import SwiftUI

@main
struct SizeApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                Color.clear
                RuntimeScreen()
            }
        }
    }
}
