import XCTest

/// 单次启动的 UI 冒烟测试。
/// 不连接 VPN；节点由 MYVPN_UITEST_SEED 注入，避免键盘输入与二次启动导致 CI 抖动。
@MainActor
final class MyVPUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = [
            "-uiTesting",
            "-AppleLanguages", "(zh-Hans)",
            "-AppleLocale", "zh_CN",
        ]
    }

    override func tearDown() async throws {
        app = nil
        try await super.tearDown()
    }

    func testAppSmoke() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["首页"].waitForExistence(timeout: 20))

        for title in ["首页", "节点", "订阅", "设置"] {
            XCTAssertTrue(app.tabBars.buttons[title].exists, "缺少底部标签：\(title)")
        }

        // 节点选择、左滑删除，然后从空态按钮直接打开编辑器（避开 SwiftUI 导航栏 Menu 的 AX 缺陷）。
        app.tabBars.buttons["节点"].tap()
        let node = app.staticTexts["UI 测试节点"]
        XCTAssertTrue(node.waitForExistence(timeout: 8))
        node.tap()
        XCTAssertTrue(app.staticTexts["已选"].waitForExistence(timeout: 3))
        attachScreenshot(named: "nodes-with-node")
        node.swipeLeft()
        if app.buttons["删除"].waitForExistence(timeout: 2) {
            app.buttons["删除"].tap()
        }
        // 只断言被删除的用户节点消失；平台免费节点由产品主动拉取，允许继续存在。
        XCTAssertFalse(app.staticTexts["UI 测试节点"].waitForExistence(timeout: 5), "UI 测试节点未被删除")
        if app.buttons["手动添加节点"].waitForExistence(timeout: 2) {
            app.buttons["手动添加节点"].tap()
            XCTAssertTrue(app.navigationBars["添加节点"].waitForExistence(timeout: 5))
            XCTAssertTrue(app.textFields["名称"].exists)
            XCTAssertTrue(app.textFields["服务器地址"].exists)
            app.buttons["取消"].tap()
            XCTAssertTrue(app.staticTexts["还没有节点"].waitForExistence(timeout: 5))
        }

        // 订阅页。
        app.tabBars.buttons["订阅"].tap()
        XCTAssertTrue(app.staticTexts["订阅地址"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["立即刷新订阅"].exists)
        XCTAssertTrue(app.buttons["保存地址"].exists)

        // 设置页与分流模式。
        app.tabBars.buttons["设置"].tap()
        XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["域名解析与网络"].exists)
        app.staticTexts["全局"].tap()
        app.staticTexts["规则"].tap()

        // 首页可见并截图。
        app.tabBars.buttons["首页"].tap()
        XCTAssertTrue(app.staticTexts["MyVPN"].waitForExistence(timeout: 5))
        attachScreenshot(named: "home")
    }

    private func attachScreenshot(named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // 进入设置 → 问题反馈，抓取反馈页渲染后的真实模拟器截图（表单或会话列表由后端数据决定）。
    // 只断言页面渲染成功，不依赖网络里的具体数据，避免后端抖动导致 CI 误红。
    func testFeedbackScreen() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 20))
        app.tabBars.buttons["设置"].tap()

        let link = app.buttons["问题反馈"].firstMatch
        var scrolls = 0
        while !(link.exists && link.isHittable) && scrolls < 6 {
            app.swipeUp()
            scrolls += 1
        }
        XCTAssertTrue(link.waitForExistence(timeout: 3), "设置页缺少问题反馈入口")
        link.tap()

        let form = app.staticTexts["遇到什么问题了吗？"]
        let start = app.staticTexts["遇到问题了吗？"]
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline && !(form.exists || start.exists) {
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        }
        XCTAssertTrue(form.exists || start.exists, "反馈页未渲染")
        // 等类型列表 / 会话详情从后端返回后截图。
        sleep(4)
        attachScreenshot(named: "feedback-screen")
        if form.exists {
            app.swipeUp()
            sleep(1)
            attachScreenshot(named: "feedback-screen-scrolled")
        }
        // 自定义返回按钮必须能回到设置页。
        let back = app.buttons["返回"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 3), "反馈页缺少返回按钮")
        back.tap()
        XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 6), "返回按钮没有回到设置页")
    }

    // 用 Debug-only 演示数据渲染会话页，分别截取普通会话与端到端加密会话，用于和设计稿比对。
    func testFeedbackConversationDesignScreenshots() {
        for mode in ["server", "e2ee"] {
            app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
            app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = mode
            app.launch()
            XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 20))
            app.tabBars.buttons["设置"].tap()

            let link = app.buttons["问题反馈"].firstMatch
            var scrolls = 0
            while !(link.exists && link.isHittable) && scrolls < 6 {
                app.swipeUp()
                scrolls += 1
            }
            XCTAssertTrue(link.waitForExistence(timeout: 3), "设置页缺少问题反馈入口")
            link.tap()

            XCTAssertTrue(app.staticTexts["已附带诊断信息"].waitForExistence(timeout: 8), "反馈会话未渲染")
            sleep(1)
            attachScreenshot(named: mode == "e2ee" ? "feedback-chat-e2ee" : "feedback-chat-server")

            let back = app.buttons["返回"].firstMatch
            XCTAssertTrue(back.waitForExistence(timeout: 3), "会话页缺少返回按钮")
            back.tap()
            XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 6), "返回按钮没有回到设置页")
            app.terminate()
        }
    }

    // 第二轮：用 Debug 演示数据核对 E2EE 标识（会话头 / 会话列表 / 新建表单加密状态行）与「E2EE 会话不可发附件」。
    func testFeedbackE2EEIndicatorsAndThreadList() {
        // 1) E2EE 会话：顶部徽章 + 头部常驻锁徽章 + 输入栏加密状态。
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = "e2ee"
        app.launch()
        openFeedbackFromSettings()
        XCTAssertTrue(app.staticTexts["端到端加密 · 仅你和管理员可读"].waitForExistence(timeout: 8), "E2EE 会话缺少顶部加密徽章")
        XCTAssertTrue(app.staticTexts["本会话消息已端到端加密"].exists, "E2EE 会话缺少加密脚注")
        XCTAssertTrue(app.staticTexts["端到端加密已启用"].exists, "输入栏未显示端到端加密状态")
        XCTAssertTrue(app.staticTexts["端到端加密"].exists, "会话头缺少端到端加密徽章")
        sleep(1)
        attachScreenshot(named: "feedback-chat-e2ee-round2")

        // 会话列表：E2EE 会话带锁标识，摘要不得是密文乱码。
        let listButton = app.buttons["会话列表"]
        XCTAssertTrue(listButton.waitForExistence(timeout: 3), "会话页缺少会话列表入口")
        listButton.tap()
        XCTAssertTrue(app.staticTexts["我的反馈"].waitForExistence(timeout: 5), "会话列表未弹出")
        // 会话行是 Button：SwiftUI 会把行内文字合并进按钮的 accessibility label，用谓词匹配整行。
        let encryptedRow = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "[加密消息]")).firstMatch
        XCTAssertTrue(encryptedRow.waitForExistence(timeout: 4), "会话列表未显示加密会话（摘要应为 [加密消息]）")
        XCTAssertTrue(encryptedRow.label.contains("端到端加密"), "会话行未标注端到端加密")
        XCTAssertTrue(encryptedRow.label.contains("1 条未读"), "会话行未显示未读计数")
        sleep(1)
        attachScreenshot(named: "feedback-thread-list-e2ee")
        let closeList = app.buttons["关闭会话列表"]
        XCTAssertTrue(closeList.waitForExistence(timeout: 3), "会话列表缺少关闭按钮")
        closeList.tap()
        XCTAssertTrue(app.staticTexts["已附带诊断信息"].waitForExistence(timeout: 4), "关闭会话列表后未回到会话页")

        // E2EE 会话不可发附件：工具置灰，点击只给提示、不发请求。
        let imageTool = app.buttons["发送图片（未开启）"]
        XCTAssertTrue(imageTool.waitForExistence(timeout: 3), "E2EE 会话应禁用图片工具")
        imageTool.tap()
        XCTAssertTrue(app.staticTexts["端到端加密会话暂不支持附件"].waitForExistence(timeout: 3), "E2EE 会话点击图片工具没有明确提示")
        attachScreenshot(named: "feedback-chat-e2ee-attachment-blocked")

        let back = app.buttons["返回"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 3), "会话页缺少返回按钮")
        back.tap()
        XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 6), "返回按钮没有回到设置页")
        app.terminate()

        // 2) 新建表单：加密状态行如实显示「端到端加密已启用」。
        app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = "form"
        app.launch()
        openFeedbackFromSettings()
        XCTAssertTrue(app.staticTexts["遇到什么问题了吗？"].waitForExistence(timeout: 8), "新建反馈表单未渲染")
        XCTAssertTrue(app.staticTexts["端到端加密已启用"].waitForExistence(timeout: 4), "表单未显示端到端加密已启用")
        sleep(1)
        attachScreenshot(named: "feedback-form-e2ee")
        app.swipeUp()
        sleep(1)
        attachScreenshot(named: "feedback-form-e2ee-scrolled")
        app.swipeUp()
        sleep(1)
        attachScreenshot(named: "feedback-form-e2ee-bottom")
        app.terminate()

        // 3) E-04 / E-05：E2EE 会话本机解不开部分消息时，用居中琥珀系统提示条替代气泡，不显示方括号占位或密文。
        app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = "e2ee-issue"
        app.launch()
        openFeedbackFromSettings()
        XCTAssertTrue(app.staticTexts["端到端加密消息 · 本机缺少会话密钥，无法解密"].waitForExistence(timeout: 8), "无密钥消息未显示琥珀提示条")
        XCTAssertTrue(app.staticTexts["无法解密这条消息 · 密钥不匹配或内容已损坏"].exists, "解密失败消息未显示琥珀提示条")
        XCTAssertTrue(app.staticTexts["端到端加密已启用 · 本机无法解密部分消息（密钥缺失或不匹配）"].exists, "解密异常时脚注未切换为琥珀异常文案")
        XCTAssertTrue(app.staticTexts["好的，我来帮你排查。"].exists, "可解密的消息不应受影响")
        XCTAssertFalse(app.staticTexts["[端到端加密消息，本机密钥不可用]"].exists, "不得再以方括号占位串当正文")
        XCTAssertTrue(app.staticTexts["端到端加密已启用"].exists, "右下状态仍应显示端到端加密已启用")
        sleep(1)
        attachScreenshot(named: "feedback-chat-e2ee-decrypt-issue")
        app.terminate()
    }

    private func openFeedbackFromSettings() {
        XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 20))
        app.tabBars.buttons["设置"].tap()
        let link = app.buttons["问题反馈"].firstMatch
        var scrolls = 0
        while !(link.exists && link.isHittable) && scrolls < 6 {
            app.swipeUp()
            scrolls += 1
        }
        XCTAssertTrue(link.waitForExistence(timeout: 3), "设置页缺少问题反馈入口")
        link.tap()
    }
}
