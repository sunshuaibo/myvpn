import SwiftUI
import UIKit

/// 设置页中的更新通道：IPA 提示安装，JSON 配置补丁校验后直接应用。
@MainActor
struct UpdateCenterView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager

    @State private var channel = AppGroup.defaults.string(forKey: AppGroup.Key.updateChannel) ?? "stable"
    @State private var isChecking = false
    @State private var isApplying = false
    @State private var latest: PatchMetadata?
    @State private var message: String?
    @State private var isError = false

    /// 更新服务由软件开发者固定维护，不向用户展示、不允许修改。
    private var server: String { ServiceEndpoint.defaultUpdateServer }

    private var currentVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"
    }

    private var lastApplied: String {
        AppGroup.defaults.string(forKey: "vpn.lastAppliedPatch") ?? ""
    }

    var body: some View {
        Section {
            Picker("更新通道", selection: $channel) {
                Text("稳定版").tag("stable")
                Text("测试版").tag("beta")
            }
            .pickerStyle(.segmented)

            Button(action: check) {
                HStack {
                    if isChecking { ProgressView().controlSize(.small) }
                    Text(isChecking ? "正在检查…" : "检查更新")
                }
            }
            .disabled(isChecking || isApplying)

            if let url = URL(string: ServiceEndpoint.releasesPage) {
                Link(destination: url) {
                    Label("GitHub Releases", systemImage: "arrow.up.right.square")
                        .font(Theme.Typography.captionStrong)
                }
            }

            if let latest {
                VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                    HStack {
                        TagBadge(latest.isConfig ? "配置补丁" : "安装包", color: Theme.accent)
                        Text("v\(latest.version)")
                            .font(Theme.Typography.bodyStrong)
                            .foregroundStyle(Theme.textPrimary)
                    }
                    if !latest.notes.isEmpty {
                        Text(latest.notes)
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if latest.isConfig {
                        Button(lastApplied == latest.version ? "已应用此补丁" : "校验并应用配置") {
                            apply(latest)
                        }
                        .disabled(lastApplied == latest.version || isApplying)
                    } else {
                        Button("下载更新包") { openPackage(latest) }
                    }
                }
                .padding(.vertical, Theme.Spacing.xxs)
            }

            if let message {
                Text(message)
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(isError ? Theme.danger : Theme.accent)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } header: {
            Label("更新与补丁", systemImage: "arrow.down.app")
                .font(Theme.Typography.captionStrong)
                .foregroundStyle(Theme.textSecondary)
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
        .onReceive(NotificationCenter.default.publisher(for: .triggerUpdateCheck)) { _ in
            check()
        }
#if DEBUG
        // UI 测试演示（仅 Debug + -uiTesting + MYVPN_UITEST_UPDATE_DEMO=latest）：走与真实检查相同的展示逻辑，
        // 不访问网络；用于截图/断言“已是最新版时不展开更新说明、不显示下载按钮”。
        .onAppear {
            guard isUITestingBypass(), latest == nil, message == nil,
                  ProcessInfo.processInfo.environment["MYVPN_UITEST_UPDATE_DEMO"] == "latest" else { return }
            applyCheckResult(PatchMetadata(
                version: currentVersion,
                url: ServiceEndpoint.releasesPage,
                sha256: "",
                size: nil,
                notes: "已知限制：本机无真机测试媒体预览交互。",
                channel: "stable",
                kind: "ipa",
                minAppVersion: nil
            ))
        }
#endif
    }

    private func savePreferences() {
        AppGroup.defaults.set(channel, forKey: AppGroup.Key.updateChannel)
    }

    private func check() {
        guard !isChecking else { return }
        savePreferences()
        isChecking = true
        isError = false
        message = nil
        Task {
            do {
                let result = try await UpdateService.fetchLatest(
                    server: server,
                    channel: channel,
                    currentVersion: currentVersion
                )
                applyCheckResult(result)
            } catch {
                latest = nil
                isError = true
                message = error.localizedDescription
            }
            isChecking = false
        }
    }

    /// 检查结果展示：只有确实有可安装的新版本时才展开 release 说明与下载按钮；
    /// 已是最新版本时只显示「当前已是最新版本 vX.Y.Z」，不展开 notes、不显示「下载更新包」。
    private func applyCheckResult(_ result: PatchMetadata) {
        if result.isConfig {
            if UpdateService.shouldOffer(result,
                                         currentVersion: currentVersion,
                                         lastAppliedConfig: lastApplied) {
                latest = result
                message = "发现配置补丁 v\(result.version)"
            } else {
                latest = nil
                message = "当前配置补丁已经应用"
            }
        } else if UpdateService.shouldOffer(result,
                                            currentVersion: currentVersion,
                                            lastAppliedConfig: lastApplied) {
            latest = result
            message = "发现新版本 v\(result.version)"
        } else {
            latest = nil
            message = "当前已是最新版本 v\(currentVersion)"
        }
    }

    private func apply(_ metadata: PatchMetadata) {
        guard !isApplying else { return }
        isApplying = true
        isError = false
        message = "正在下载并校验补丁…"
        Task {
            do {
                let patch = try await UpdateService.downloadConfig(
                    metadata,
                    server: server,
                    currentAppVersion: currentVersion
                )
                let changes = UpdateService.applyConfig(patch, to: store)
                guard changes > 0 else {
                    throw UpdateServiceError.invalidResponse("没有可应用的配置字段")
                }
                AppGroup.defaults.set(metadata.version, forKey: "vpn.lastAppliedPatch")
                message = "已应用 \(changes) 项配置，正在同步隧道"
                await tunnel.syncPreferences()
            } catch {
                isError = true
                message = error.localizedDescription
            }
            isApplying = false
        }
    }

    private func openPackage(_ metadata: PatchMetadata) {
        do {
            let url = try UpdateService.downloadURL(for: metadata, server: server)
            UIApplication.shared.open(url)
        } catch {
            isError = true
            message = error.localizedDescription
        }
    }
}
