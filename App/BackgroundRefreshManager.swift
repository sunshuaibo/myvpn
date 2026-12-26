import BackgroundTasks
import Foundation

/// iOS 后台刷新：系统决定实际执行时间，最早 15 分钟后。
final class BackgroundRefreshManager {
    static let shared = BackgroundRefreshManager()
    static let identifier = "com.myvpn.client.refresh"

    private init() {}

    func register() {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.identifier, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { return }
            self.handle(task)
        }
    }

    func schedule() {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    private func handle(_ task: BGAppRefreshTask) {
        schedule()
        let gate = CompletionGate()
        task.expirationHandler = { gate.finish(task, success: false) }
        SystemNotificationManager.shared.refreshInBackground {
            gate.finish(task, success: true)
        }
    }
}

private final class CompletionGate {
    private let lock = NSLock()
    private var completed = false

    func finish(_ task: BGAppRefreshTask, success: Bool) {
        lock.lock()
        defer { lock.unlock() }
        guard !completed else { return }
        completed = true
        task.setTaskCompleted(success: success)
    }
}
