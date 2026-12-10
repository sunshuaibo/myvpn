import Foundation

/// 把内置的 CN 规则集复制到 App Group，供 sing-box 以 local rule-set 读取。
/// 规则集随 IPA 分发，不依赖启动时访问 GitHub。
public enum RuleSetInstaller {

    public static let geositeCN = "geosite-cn"
    public static let geoipCN = "geoip-cn"

    private static let fileNames = [geositeCN, geoipCN]

    /// 只有 App Group 真正可用时才使用规则集；否则退回内置域名表。
    public static var sharedDirectory: URL? {
        guard AppGroup.containerURL != nil else { return nil }
        return AppGroup.sharedDirectory.appendingPathComponent("RuleSets", isDirectory: true)
    }

    /// 已安装规则集的绝对路径；文件不存在或为空时返回 nil。
    public static func installedPath(_ name: String) -> String? {
        installedPath(name, in: sharedDirectory)
    }

    public static func installedPath(_ name: String, in directory: URL?) -> String? {
        guard let directory else { return nil }
        let url = directory.appendingPathComponent("\(name).srs")
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = attributes[.size] as? NSNumber,
              size.intValue > 0 else { return nil }
        return url.path
    }

    /// App 启动时调用。已存在同尺寸文件时不重复复制。
    public static func installIfNeeded() {
        guard let directory = sharedDirectory else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        for name in fileNames {
            let destination = directory.appendingPathComponent("\(name).srs")
            if let source = bundleURL(for: name) {
                let sourceSize = ((try? FileManager.default.attributesOfItem(atPath: source.path))?[.size] as? NSNumber)?.intValue ?? 0
                let destSize = ((try? FileManager.default.attributesOfItem(atPath: destination.path))?[.size] as? NSNumber)?.intValue ?? -1
                if sourceSize > 0, destSize != sourceSize {
                    try? FileManager.default.removeItem(at: destination)
                    try? FileManager.default.copyItem(at: source, to: destination)
                }
            }
        }
    }

    private static func bundleURL(for name: String) -> URL? {
        if let url = Bundle.main.url(forResource: name, withExtension: "srs") { return url }
        return Bundle.main.url(forResource: name, withExtension: "srs", subdirectory: "RuleSets")
    }
}
