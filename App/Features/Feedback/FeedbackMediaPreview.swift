import SwiftUI
import UIKit
import AVKit

/// 反馈附件全屏预览数据：远程图片 / 已解密的图片数据 / 远程视频 / 已解密的本地视频。
struct FBMediaPreviewItem: Identifiable {
    enum Source {
        case remoteImage(URL)
        case imageData(Data)
        case remoteVideo(URL)
        case localVideo(URL)
    }
    let id = UUID()
    let source: Source
    let title: String
}

/// 全屏媒体预览：图片支持双指缩放 + 双击放大（UIScrollView）；视频用系统 AVPlayer 全屏播放。
/// 同时服务明文附件（远程 URL）与 E2EE 解密后的附件（内存 Data / 临时解密文件）。
@MainActor
struct FBMediaPreview: View {
    let item: FBMediaPreviewItem
    @Environment(\.dismiss) private var dismiss
    @State private var loadedImage: UIImage?
    @State private var loadFailed = false
    @State private var player: AVPlayer?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            content
            VStack {
                HStack {
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 40, height: 40)
                            .background(Color.white.opacity(0.16), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("关闭")
                    .padding(.top, 8).padding(.trailing, 16)
                }
                Spacer()
            }
        }
        .preferredColorScheme(.dark)
        .statusBarHidden(true)
        .onAppear { prepare() }
        .onDisappear {
            player?.pause()
            player = nil
        }
        .task(id: item.id) { await loadRemoteImageIfNeeded() }
    }

    @ViewBuilder private var content: some View {
        switch item.source {
        case .remoteImage:
            if let loadedImage {
                FBZoomableImageView(image: loadedImage).ignoresSafeArea()
            } else if loadFailed {
                VStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle").font(.system(size: 28)).foregroundStyle(.orange)
                    Text("图片加载失败").font(.system(size: 14)).foregroundStyle(.white.opacity(0.85))
                }
            } else {
                ProgressView().tint(.white)
            }
        case .imageData(let data):
            if let image = UIImage(data: data) {
                FBZoomableImageView(image: image).ignoresSafeArea()
            } else {
                Text("图片加载失败").font(.system(size: 14)).foregroundStyle(.white.opacity(0.85))
            }
        case .remoteVideo, .localVideo:
            if let player {
                VideoPlayer(player: player).ignoresSafeArea()
            } else {
                ProgressView().tint(.white)
            }
        }
    }

    private func prepare() {
        switch item.source {
        case .remoteVideo(let url), .localVideo(let url):
            let created = AVPlayer(url: url)
            player = created
            created.play()
        default:
            break
        }
    }

    private func loadRemoteImageIfNeeded() async {
        guard case .remoteImage(let url) = item.source else { return }
        if loadedImage != nil { return }
        guard !RuntimeEnvironment.productionNetworkDisabled else { loadFailed = true; return }
        var request = URLRequest(url: url)
        request.timeoutInterval = 60
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode), let image = UIImage(data: data) else {
                loadFailed = true
                return
            }
            loadedImage = image
        } catch {
            loadFailed = true
        }
    }
}

/// 可缩放图片：UIScrollView 原生捏合缩放（1x–5x）+ 双击放大/还原，背景纯黑、等比适配。
private struct FBZoomableImageView: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> FBZoomScrollView {
        let view = FBZoomScrollView()
        view.setImage(image)
        return view
    }

    func updateUIView(_ uiView: FBZoomScrollView, context: Context) {
        if uiView.imageView.image != image {
            uiView.setImage(image)
        }
    }
}

private final class FBZoomScrollView: UIScrollView {
    let imageView = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        bouncesZoom = true
        minimumZoomScale = 1
        maximumZoomScale = 5
        decelerationRate = .fast
        imageView.contentMode = .scaleAspectFit
        imageView.isUserInteractionEnabled = true
        addSubview(imageView)
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        addGestureRecognizer(doubleTap)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func setImage(_ image: UIImage) {
        imageView.image = image
        setZoomScale(1, animated: false)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if zoomScale <= 1.001 {
            imageView.frame = bounds
            contentSize = bounds.size
        }
        centerContent()
    }

    private func centerContent() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let horizontal = max((bounds.width - imageView.frame.width) / 2, 0)
        let vertical = max((bounds.height - imageView.frame.height) / 2, 0)
        contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    @objc private func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
        if zoomScale > 1.01 {
            setZoomScale(1, animated: true)
            return
        }
        let point = gesture.location(in: imageView)
        let targetWidth = bounds.width / 2.5
        let targetHeight = bounds.height / 2.5
        zoom(to: CGRect(x: point.x - targetWidth / 2, y: point.y - targetHeight / 2, width: targetWidth, height: targetHeight), animated: true)
    }
}
