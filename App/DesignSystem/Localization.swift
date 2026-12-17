import Foundation

/// 动态字符串（导航标题、状态值）使用显式语言资源，避免 String 绕过 SwiftUI 本地化。
func appLocalized(_ key: String, locale: Locale) -> String {
    let code = locale.language.languageCode?.identifier ?? "zh"
    guard code == "en" else { return key }
    guard let path = Bundle.main.path(forResource: "en", ofType: "lproj"),
          let bundle = Bundle(path: path) else { return key }
    return bundle.localizedString(forKey: key, value: key, table: nil)
}

func appNodeCount(_ count: Int, locale: Locale) -> String {
    let code = locale.language.languageCode?.identifier ?? "zh"
    return code == "en" ? "\(count) nodes" : "\(count) 个"
}
