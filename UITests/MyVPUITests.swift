import XCTest

/// UI 冒烟与反馈页截图测试。
/// 不连接 VPN；节点由 MYVPN_UITEST_SEED 注入，避免键盘输入与二次启动导致 CI 抖动。
///
/// 稳定性约定（2026-12-25）：
/// - 每个测试方法只启动一次 App，不在用例内调用 `terminate()`（实拍出现过 "Failed to terminate com.myvpn.client" 抖动）；
///   需要不同演示数据的场景各自是一个独立测试方法，由 XCTest 在用例之间重启应用。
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

    // 轻量首屏冒烟：只验证标签栏与首页渲染并截图，作为第一个执行的用例快速预热模拟器。
    func testAAppHomeSmoke() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 60))
        XCTAssertTrue(app.tabBars.buttons["首页"].waitForExistence(timeout: 60))
        for title in ["首页", "节点", "订阅", "设置"] {
            XCTAssertTrue(app.tabBars.buttons[title].exists, "缺少底部标签：\(title)")
        }
        XCTAssertTrue(app.staticTexts["MyVPN"].waitForExistence(timeout: 10))
        attachScreenshot(named: "home")
    }

    // 节点页：选择、左滑删除，然后从空态按钮直接打开编辑器（避开 SwiftUI 导航栏 Menu 的 AX 缺陷）。
    func testAppNodesFlow() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["节点"].waitForExistence(timeout: 30))
        app.tabBars.buttons["节点"].tap()
        let node = app.staticTexts["UI 测试节点"]
        XCTAssertTrue(node.waitForExistence(timeout: 10))
        node.tap()
        XCTAssertTrue(app.staticTexts["已选"].waitForExistence(timeout: 5))
        attachScreenshot(named: "nodes-with-node")
        node.swipeLeft()
        if app.buttons["删除"].waitForExistence(timeout: 3) {
            app.buttons["删除"].tap()
        }
        // 只断言被删除的用户节点消失；平台免费节点由产品主动拉取，允许继续存在。
        XCTAssertFalse(app.staticTexts["UI 测试节点"].waitForExistence(timeout: 6), "UI 测试节点未被删除")
        if app.buttons["手动添加节点"].waitForExistence(timeout: 3) {
            app.buttons["手动添加节点"].tap()
            XCTAssertTrue(app.navigationBars["添加节点"].waitForExistence(timeout: 6))
            XCTAssertTrue(app.textFields["名称"].exists)
            XCTAssertTrue(app.textFields["服务器地址"].exists)
            app.buttons["取消"].tap()
            XCTAssertTrue(app.staticTexts["还没有节点"].waitForExistence(timeout: 6))
        }
    }

    // 1.0.46 来源分类框：全部/平台节点/我的订阅/手动 计数、我的订阅 0 空态与「去订阅页」跳转。
    func testNodesSourceFilterSubscriptionEmpty() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["节点"].waitForExistence(timeout: 30))
        app.tabBars.buttons["节点"].tap()
        let allPill = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "全部，1 个节点")).firstMatch
        XCTAssertTrue(allPill.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "平台节点，0 个节点")).firstMatch.exists)
        let subsPill = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "我的订阅，0 个节点")).firstMatch
        XCTAssertTrue(subsPill.exists)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "手动，1 个节点")).firstMatch.exists)
        subsPill.tap()
        XCTAssertTrue(app.staticTexts["还没有导入订阅"].waitForExistence(timeout: 8), "我的订阅为空时应显示来源空态")
        attachScreenshot(named: "nodes-source-subscription-empty")
        XCTAssertTrue(app.buttons["去订阅页"].exists)
        app.buttons["去订阅页"].tap()
        XCTAssertTrue(app.tabBars.buttons["订阅"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.tabBars.buttons["订阅"].isSelected, "去订阅页应切换到订阅 Tab")
    }

    // 订阅页与设置页：订阅页只验证标签切换 + 截图（订阅页的深层 AX 快照在模拟器上曾卡住约 5 分钟导致误红），
    // 设置页验证分流模式与选项切换、首页回显。
    func testAppSubscriptionsAndSettingsFlow() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["订阅"].waitForExistence(timeout: 30))
        app.tabBars.buttons["订阅"].tap()
        sleep(2)
        attachScreenshot(named: "subscriptions")

        app.tabBars.buttons["设置"].tap()
        XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["域名解析与网络"].waitForExistence(timeout: 10))
        app.staticTexts["全局"].tap()
        app.staticTexts["规则"].tap()

        app.tabBars.buttons["首页"].tap()
        XCTAssertTrue(app.staticTexts["MyVPN"].waitForExistence(timeout: 10))
    }

    private func attachScreenshot(named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // 进入设置 → 问题反馈，抓取新建表单的真实模拟器截图。
    // 使用 Debug-only 演示数据（不访问生产后端）：UI 测试期间禁止任何生产上报/请求。
    func testFeedbackScreen() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = "form"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 20))
        app.tabBars.buttons["设置"].tap()
        tapFeedbackEntry()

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
        leaveFeedbackToSettings()
    }

    // MARK: - 反馈演示截图（Debug-only 演示数据，不访问后端、不发送任何消息）

    private func launchFeedbackDemo(_ mode: String) {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launchEnvironment["MYVPN_UITEST_FEEDBACK_DEMO"] = mode
        app.launch()
        openFeedbackFromSettings()
    }

    private func openFeedbackFromSettings() {
        XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 20))
        app.tabBars.buttons["设置"].tap()
        tapFeedbackEntry()
    }

    private func tapFeedbackEntry() {
        let link = app.buttons["问题反馈"].firstMatch
        var scrolls = 0
        while !(link.exists && link.isHittable) && scrolls < 6 {
            app.swipeUp()
            scrolls += 1
        }
        XCTAssertTrue(link.waitForExistence(timeout: 3), "设置页缺少问题反馈入口")
        link.tap()
    }

    private func leaveFeedbackToSettings() {
        let back = app.buttons["返回"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 3), "反馈页缺少返回按钮")
        back.tap()
        XCTAssertTrue(app.staticTexts["分流模式"].waitForExistence(timeout: 6), "返回按钮没有回到设置页")
    }

    // 普通会话与 E2EE 会话各用一个独立用例（各自只启动一次 App），避免用例内 terminate() 的模拟器抖动。
    func testFeedbackConversationServerDesignScreenshot() {
        launchFeedbackDemo("server")
        XCTAssertTrue(app.staticTexts["已附带诊断信息"].waitForExistence(timeout: 8), "反馈会话未渲染")
        XCTAssertTrue(app.staticTexts["管理员已允许发送图片 · 文件发送未开启"].exists, "普通会话缺少权限提示胶囊")
        XCTAssertTrue(app.staticTexts["未启用端到端加密：管理员尚未配置加密密钥"].exists, "普通会话缺少明文脚注")
        sleep(1)
        attachScreenshot(named: "feedback-chat-server")
        leaveFeedbackToSettings()
    }

    func testFeedbackConversationE2EEDesignScreenshot() {
        launchFeedbackDemo("e2ee")
        XCTAssertTrue(app.staticTexts["已附带诊断信息"].waitForExistence(timeout: 8), "反馈会话未渲染")
        sleep(1)
        attachScreenshot(named: "feedback-chat-e2ee")
        leaveFeedbackToSettings()
    }

    // E2EE 标识：顶部徽章 + 头部常驻锁徽章 + 输入栏加密状态 + 会话列表加密标识；E2EE 会话的附件入口按权限位开放/禁用。
    func testFeedbackE2EEIndicatorsAndThreadList() {
        launchFeedbackDemo("e2ee")
        XCTAssertTrue(app.staticTexts["端到端加密 · 仅你和管理员可读"].waitForExistence(timeout: 8), "E2EE 会话缺少顶部加密徽章")
        XCTAssertTrue(app.staticTexts["本会话消息已端到端加密"].exists, "E2EE 会话缺少加密脚注")
        XCTAssertTrue(app.staticTexts["端到端加密已启用"].exists, "输入栏未显示端到端加密状态")
        XCTAssertTrue(app.staticTexts["端到端加密"].exists, "会话头缺少端到端加密徽章")
        XCTAssertTrue(app.staticTexts["问题反馈"].exists, "会话标题缺失")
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

        // 附件入口以服务端权限位为准：演示会话开了图片权限，所以 E2EE 下图片工具是可用态；未授权的文件工具置灰并给中文提示。
        XCTAssertTrue(app.buttons["发送图片"].waitForExistence(timeout: 3), "E2EE 会话已开放图片权限时图片工具应可用")
        let fileTool = app.buttons["添加文件（未开启）"]
        XCTAssertTrue(fileTool.waitForExistence(timeout: 3), "未授权的文件工具应为置灰态")
        fileTool.tap()
        XCTAssertTrue(app.staticTexts["管理员尚未开放文件发送权限"].waitForExistence(timeout: 3), "点击置灰文件工具没有明确提示")
        attachScreenshot(named: "feedback-chat-e2ee-disabled-tool-hint")
        leaveFeedbackToSettings()
    }

    // 新建表单（E2EE 可用）：加密状态行如实显示「端到端加密已启用」，滚动到底可见隐私说明与底栏。
    func testFeedbackEncryptedFormDesignScreenshots() {
        launchFeedbackDemo("form")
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
    }

    // E-04 / E-05：E2EE 会话本机解不开部分消息时，用居中琥珀系统提示条替代气泡，不显示方括号占位或密文。
    func testFeedbackE2EEDecryptIssueScreenshot() {
        launchFeedbackDemo("e2ee-issue")
        XCTAssertTrue(app.staticTexts["端到端加密消息 · 本机缺少会话密钥，无法解密"].waitForExistence(timeout: 8), "无密钥消息未显示琥珀提示条")
        XCTAssertTrue(app.staticTexts["无法解密这条消息 · 密钥不匹配或内容已损坏"].exists, "解密失败消息未显示琥珀提示条")
        XCTAssertTrue(app.staticTexts["端到端加密已启用 · 本机无法解密部分消息（密钥缺失或不匹配）"].exists, "解密异常时脚注未切换为琥珀异常文案")
        XCTAssertTrue(app.staticTexts["好的，我来帮你排查。"].exists, "可解密的消息不应受影响")
        XCTAssertFalse(app.staticTexts["[端到端加密消息，本机密钥不可用]"].exists, "不得再以方括号占位串当正文")
        XCTAssertTrue(app.staticTexts["端到端加密已启用"].exists, "右下状态仍应显示端到端加密已启用")
        sleep(1)
        attachScreenshot(named: "feedback-chat-e2ee-decrypt-issue")
    }

    // C-17：会话已结束（closed）——页眉显示已结束、流末尾只读提示、输入框/工具/发送全部禁用、不出现可点的附件入口；会话列表标注已结束。
    func testFeedbackClosedConversationDesignScreenshots() {
        launchFeedbackDemo("closed")
        XCTAssertTrue(app.staticTexts["已结束 · 仅可查看历史消息"].waitForExistence(timeout: 8), "已结束会话页眉未显示已结束")
        XCTAssertTrue(app.staticTexts["会话已结束，如有新问题请新建反馈"].exists, "缺少会话已结束提示")
        XCTAssertTrue(app.buttons["新建反馈，开始新会话"].exists, "已结束提示中缺少新建反馈入口")
        let send = app.buttons["发送消息"]
        XCTAssertTrue(send.exists, "缺少发送按钮")
        XCTAssertFalse(send.isEnabled, "已结束会话的发送按钮必须禁用")
        XCTAssertFalse(app.buttons["发送图片"].exists, "已结束会话的图片工具不应可点")
        XCTAssertFalse(app.buttons["添加文件"].exists, "已结束会话的文件工具不应可点")
        let input = app.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 3), "已结束会话仍应展示输入栏")
        XCTAssertFalse(input.isEnabled, "已结束会话的输入框必须禁用")
        XCTAssertTrue(app.staticTexts["已附带诊断信息"].exists, "已结束会话仍应展示历史消息与诊断信息")
        sleep(1)
        attachScreenshot(named: "feedback-chat-closed")

        // 会话列表：已结束会话行带「已结束」徽章。
        let listButton = app.buttons["会话列表"]
        XCTAssertTrue(listButton.waitForExistence(timeout: 3), "缺少会话列表入口")
        listButton.tap()
        XCTAssertTrue(app.staticTexts["我的反馈"].waitForExistence(timeout: 5), "会话列表未弹出")
        let closedRow = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "已结束")).firstMatch
        XCTAssertTrue(closedRow.waitForExistence(timeout: 4), "会话列表未标注已结束")
        sleep(1)
        attachScreenshot(named: "feedback-thread-list-closed")
        let closeList = app.buttons["关闭会话列表"]
        XCTAssertTrue(closeList.waitForExistence(timeout: 3))
        closeList.tap()
        XCTAssertTrue(app.staticTexts["会话已结束，如有新问题请新建反馈"].waitForExistence(timeout: 4))
    }

    // C-17 + E2EE 回归：已结束的端到端加密会话保持绿色加密徽章/脚注，同时整体只读、附件工具全部禁用（即使权限位都开着）。
    func testFeedbackClosedE2EEDesignScreenshot() {
        launchFeedbackDemo("closed-e2ee")
        XCTAssertTrue(app.staticTexts["端到端加密 · 仅你和管理员可读"].waitForExistence(timeout: 8), "已结束的 E2EE 会话缺少加密徽章")
        XCTAssertTrue(app.staticTexts["本会话消息已端到端加密"].exists, "已结束的 E2EE 会话缺少加密脚注")
        XCTAssertTrue(app.staticTexts["已结束 · 仅可查看历史消息"].exists, "已结束的 E2EE 会话页眉未显示已结束")
        XCTAssertTrue(app.staticTexts["会话已结束，如有新问题请新建反馈"].exists, "缺少会话已结束提示")
        let send = app.buttons["发送消息"]
        XCTAssertTrue(send.exists)
        XCTAssertFalse(send.isEnabled, "已结束的 E2EE 会话发送按钮必须禁用")
        XCTAssertFalse(app.buttons["发送图片"].exists, "已结束的 E2EE 会话图片工具不应可点")
        XCTAssertFalse(app.buttons["添加文件"].exists, "已结束的 E2EE 会话文件工具不应可点")
        XCTAssertFalse(app.buttons["发送视频"].exists, "已结束的 E2EE 会话视频工具不应可点")
        let input = app.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 3), "已结束的 E2EE 会话仍应展示输入栏")
        XCTAssertFalse(input.isEnabled, "已结束的 E2EE 会话输入框必须禁用")
        sleep(1)
        attachScreenshot(named: "feedback-chat-closed-e2ee")
    }

    // Task-17：用户端「结束会话」按钮 + 二次确认 → 切为只读已结束（Debug 演示数据，本地切换，不访问后端）。
    func testFeedbackUserCloseConversation() {
        launchFeedbackDemo("server")
        XCTAssertTrue(app.staticTexts["管理员在线 · 实时会话"].waitForExistence(timeout: 8))
        let endButton = app.buttons["结束会话"]
        XCTAssertTrue(endButton.waitForExistence(timeout: 6), "缺少用户端结束会话按钮")
        endButton.tap()
        XCTAssertTrue(app.alerts["结束本次会话？"].waitForExistence(timeout: 4), "未弹出结束确认")
        app.alerts["结束本次会话？"].buttons["取消"].tap()
        XCTAssertTrue(endButton.waitForExistence(timeout: 3), "取消后不应结束会话")
        endButton.tap()
        XCTAssertTrue(app.alerts["结束本次会话？"].waitForExistence(timeout: 4))
        app.alerts["结束本次会话？"].buttons["结束会话"].tap()
        XCTAssertTrue(app.staticTexts["已结束 · 仅可查看历史消息"].waitForExistence(timeout: 6), "结束会话后应切为只读已结束")
        XCTAssertTrue(app.staticTexts["会话已结束，如有新问题请新建反馈"].exists)
        XCTAssertFalse(app.buttons["结束会话"].exists, "已结束后不应再显示结束会话按钮")
        let send = app.buttons["发送消息"]
        XCTAssertTrue(send.exists)
        XCTAssertFalse(send.isEnabled, "已结束后发送按钮必须禁用")
        let input = app.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 3))
        XCTAssertFalse(input.isEnabled, "已结束后输入框必须禁用")
        sleep(1)
        attachScreenshot(named: "feedback-chat-user-closed")
        app.buttons["会话列表"].tap()
        XCTAssertTrue(app.staticTexts["我的反馈"].waitForExistence(timeout: 5), "会话列表未弹出")
        sleep(1)
        attachScreenshot(named: "feedback-thread-list-user-closed")
    }

    // 1.0.45：检查更新结果为“已是最新版本”时，只显示提示与 GitHub Releases 入口，
    // 不展开 release notes、不显示版本卡片/下载更新包按钮（Debug 演示走同一个 applyCheckResult 逻辑，不访问网络）。
    func testSettingsUpdateCenterLatestDoesNotExpandNotes() {
        app.launchEnvironment["MYVPN_UITEST_SEED"] = "1"
        app.launchEnvironment["MYVPN_UITEST_UPDATE_DEMO"] = "latest"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["设置"].waitForExistence(timeout: 30))
        app.tabBars.buttons["设置"].tap()
        let latestMessage = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "当前已是最新版本")).firstMatch
        var scrolls = 0
        while !latestMessage.exists && scrolls < 9 {
            app.swipeUp()
            scrolls += 1
            _ = latestMessage.waitForExistence(timeout: 1)
        }
        XCTAssertTrue(latestMessage.waitForExistence(timeout: 5), "检查更新已是最新状态未显示当前版本提示")
        XCTAssertFalse(app.staticTexts["已知限制：本机无真机测试媒体预览交互。"].exists, "已是最新版不应展开更新说明")
        XCTAssertFalse(app.buttons["下载更新包"].exists, "已是最新版不应显示下载更新包按钮")
        XCTAssertFalse(app.staticTexts["v1.0.46"].exists, "已是最新版不应展开版本卡片")
        XCTAssertTrue(app.buttons["GitHub Releases"].exists || app.staticTexts["GitHub Releases"].exists, "缺少 GitHub Releases 入口")
        sleep(1)
        attachScreenshot(named: "settings-update-latest")
    }

    // 管理员/用户视频消息均直接显示内联首帧缩略图+播放按钮+时长（不是“视频: 文件名”胶囊），点击进入全屏播放。
    // Debug 演示使用 App 内置样例 mp4，不访问网络，不写入反馈缓存。
    func testFeedbackVideoInlineThumbnailAndFullscreen() {
        launchFeedbackDemo("video")
        let adminVideo = app.buttons["播放视频：demo-video.mp4"]
        let userVideo = app.buttons["播放视频：demo-video-user.mp4"]
        XCTAssertTrue(adminVideo.waitForExistence(timeout: 15), "管理员视频未显示内联缩略图")
        XCTAssertTrue(userVideo.waitForExistence(timeout: 15), "用户视频未显示内联缩略图")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "视频：")).firstMatch.exists, "视频不应再显示为文字胶囊")
        sleep(1)
        attachScreenshot(named: "feedback-video-inline")
        adminVideo.tap()
        XCTAssertTrue(app.buttons["关闭"].waitForExistence(timeout: 6), "点击视频缩略图未进入全屏播放")
        sleep(2)
        attachScreenshot(named: "feedback-video-fullscreen")
        app.buttons["关闭"].tap()
        XCTAssertTrue(adminVideo.waitForExistence(timeout: 6), "关闭全屏播放后未返回反馈会话")
    }
}
