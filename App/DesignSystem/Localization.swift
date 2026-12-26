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

/// 非 SwiftUI Text 场景（错误提示、状态机/服务层动态字符串、通知文案等）按应用语言设置取本地化结果。
/// 与 RootView 的 app.language 设置（system / zh-Hans / en）保持一致；中文直接返回 key。
func appIsEnglish() -> Bool {
    let saved = UserDefaults.standard.string(forKey: "app.language") ?? "system"
    let preferred = Locale.preferredLanguages.first ?? "zh"
    if saved == "en" {
        return true
    } else if saved == "zh-Hans" {
        return false
    }
    return preferred.hasPrefix("en")
}

func appText(_ key: String) -> String {
    appLocalized(key, locale: Locale(identifier: appIsEnglish() ? "en" : "zh-Hans"))
}

/// 带参数的动态文案：key 中使用 %d / %@ 占位，en.lproj 中提供对应格式串。
func appTextFormat(_ key: String, _ args: CVarArg...) -> String {
    String(format: appText(key), arguments: args)
}
