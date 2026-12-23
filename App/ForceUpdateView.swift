import SwiftUI

struct ForceUpdateView: View {
    let minimumVersion: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 56))
                    .foregroundColor(Theme.accent)
                Text("需要更新")
                    .font(.title2.bold())
                    .foregroundColor(Theme.textPrimary)
                Text(minimumVersion.isEmpty
                     ? "当前版本已停止支持，请更新后继续使用。"
                     : "当前版本低于最低支持版本 v\(minimumVersion)，请更新后继续使用。")
                    .multilineTextAlignment(.center)
                    .foregroundColor(Theme.textSecondary)
                Button("打开下载页面") {
                    if let url = URL(string: ServiceEndpoint.releasesPage) {
                        openURL(url)
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
            }
            .padding(28)
        }
    }
}
