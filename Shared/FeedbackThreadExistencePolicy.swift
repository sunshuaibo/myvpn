import Foundation

/// 服务端会话删除判定（纯策略，可单测）：
/// `/api/feedback/threads` 只返回 updated_at DESC 前 100 条，列表缺失不等于已删除；
/// 必须对缺失会话查单会话详情：仅 HTTP 400 + VALIDATION_ERROR + 「反馈会话不存在」才确认已删除。
/// 200（仍在，只是超出前 100）、408/网络错误、5xx、其它业务错误一律不确认删除（保留本地缓存）。
public enum FeedbackThreadExistencePolicy {
    public static func confirmsDeleted(statusCode: Int, errorCode: String?, message: String?) -> Bool {
        guard statusCode == 400, errorCode == "VALIDATION_ERROR", let message else { return false }
        return message.contains("反馈会话不存在")
    }
}
