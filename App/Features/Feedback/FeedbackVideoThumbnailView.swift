import SwiftUI
import AVFoundation
import UIKit

/// 反馈消息内联视频缩略图（像微信一样直接展示首帧/预览图 + 居中播放按钮 + 时长）：
/// - 本地持久缓存视频（E2EE 解密后/明文下载后）由 AVAssetImageGenerator 取首帧；
/// - 点击缩略图由外层进入已有 AVPlayer 全屏预览；
/// - 缩略图生成失败时显示占位 + 重试按钮，不显示「视频: 文件名」胶囊。
struct FBVideoThumbnailView: View {
    let url: URL
    let title: String
    let onPlay: () -> Void

    @State private var thumbnail: UIImage?
    @State private var durationText = ""
    @State private var failed = false
    @State private var retryToken = 0

    var body: some View {
        Group {
            if let thumbnail {
                Button(action: onPlay) {
                    ZStack {
                        Image(uiImage: thumbnail)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 230, height: 150)
                            .clipped()
                        Color.black.opacity(0.18)
                        Circle()
                            .fill(Color.black.opacity(0.56))
                            .frame(width: 46, height: 46)
                            .overlay(Circle().stroke(Color.white.opacity(0.28), lineWidth: 1))
                            .overlay(
                                Image(systemName: "play.fill")
                                    .font(.system(size: 18, weight: .bold))
                                    .foregroundStyle(.white)
                                    .offset(x: 1.5)
                            )
                        if !durationText.isEmpty {
                            VStack {
                                Spacer()
                                HStack {
                                    Spacer()
                                    Text(durationText)
                                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 3)
                                        .background(Color.black.opacity(0.62), in: Capsule())
                                }
                            }
                            .padding(7)
                        }
                    }
                    .frame(width: 230, height: 150)
                    .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(Color.white.opacity(0.12), lineWidth: 1))
                    .shadow(color: Color.black.opacity(0.22), radius: 9, x: 0, y: 6)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("播放视频：\(title)")
            } else if failed {
                VStack(spacing: 6) {
                    Image(systemName: "video.slash")
                        .font(.system(size: 22, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.55))
                    Text("视频预览加载失败")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.75))
                    Button {
                        retryToken += 1
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.clockwise").font(.system(size: 10, weight: .semibold))
                            Text("重试").font(.system(size: 11, weight: .semibold))
                        }
                        .foregroundStyle(Color(red: 0.231, green: 0.89, blue: 0.643))
                        .padding(.horizontal, 12).padding(.vertical, 5)
                        .background(Color.white.opacity(0.08), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("重试加载视频预览")
                }
                .frame(width: 230, height: 150)
                .background(Color(red: 0.07, green: 0.10, blue: 0.09))
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(Color.white.opacity(0.08), lineWidth: 1))
            } else {
                ZStack {
                    Color(red: 0.07, green: 0.10, blue: 0.09)
                    VStack(spacing: 6) {
                        ProgressView().tint(Color(red: 0.231, green: 0.89, blue: 0.643).opacity(0.75))
                        Text("正在加载视频预览…")
                            .font(.system(size: 10))
                            .foregroundStyle(Color.white.opacity(0.55))
                    }
                }
                .frame(width: 230, height: 150)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(Color.white.opacity(0.08), lineWidth: 1))
                .accessibilityLabel("视频预览加载中")
            }
        }
        .task(id: "\(url.absoluteString)-\(retryToken)") { await loadThumbnail() }
    }

    private func loadThumbnail() async {
        failed = false
        let fileURL = url
        let result: (jpeg: Data, duration: Double)? = await Task.detached(priority: .userInitiated) {
            let asset = AVAsset(url: fileURL)
            let seconds = CMTimeGetSeconds(asset.duration)
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 460, height: 300)
            let capture = (seconds.isFinite && seconds > 0.2) ? min(0.2, seconds / 2) : 0
            do {
                let cg = try generator.copyCGImage(at: CMTime(seconds: capture, preferredTimescale: 600), actualTime: nil)
                guard let jpeg = UIImage(cgImage: cg).jpegData(compressionQuality: 0.84) else { return nil }
                return (jpeg, seconds.isFinite ? max(seconds, 0) : 0)
            } catch {
                return nil
            }
        }.value
        if let result, let image = UIImage(data: result.jpeg) {
            thumbnail = image
            let total = Int(result.duration.rounded())
            durationText = String(format: "%d:%02d", total / 60, total % 60)
            failed = false
        } else {
            thumbnail = nil
            durationText = ""
            failed = true
        }
    }
}
