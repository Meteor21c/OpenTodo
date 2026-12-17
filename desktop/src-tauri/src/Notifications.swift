// The web engine owns recurrence, privacy and eligibility. This adapter only
// reconciles pending system notifications. No second calendar is stored here.
import AppKit
import Foundation
import UserNotifications

private struct Reminder: Decodable {
    let id: String
    let taskId: String
    let title: String?
    let due: String?
    let fireAt: Int64
    let urgent: Bool
    var identifier: String { "calendar.\(id).\(fireAt)" }
}
private typealias OpenTask = @convention(c) (UnsafePointer<CChar>) -> Void

private final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()
    private let center = UNUserNotificationCenter.current()
    private let queue = DispatchQueue(label: "fun.meteor21c.todo.notifications")
    private var pending: [Reminder] = []
    private var delivered: [String: Reminder] = [:]
    private var armed: Set<String> = []
    private var generation = 0
    private var asking = false
    private var permission: Int32 = 0
    private var openTask: OpenTask?
    private var testRequested = false
    private var testStatus: Int32 = 0
    private var hasSchedule = false
    private var writeInProgress = false

    func start(_ callback: @escaping OpenTask) {
        openTask = callback
        center.delegate = self
        refresh(ask: false)
    }

    func status() -> Int32 { queue.sync { permission } }

    func scheduled(_ key: String) -> Bool {
        queue.sync { permission == 1 && armed.contains(key) }
    }

    func replace(_ arms: [Reminder], active: [Reminder], ask: Bool) {
        queue.async {
            self.pending = Array(arms.prefix(60))
            self.delivered = Dictionary(active.map { ($0.identifier, $0) }, uniquingKeysWith: { _, new in new })
            self.armed.formIntersection(Set(self.pending.map(\.identifier)).union(self.delivered.keys))
            self.hasSchedule = true
            self.generation += 1
            self.refresh(ask: ask && !arms.isEmpty)
        }
    }

    func lastTestStatus() -> Int32 { queue.sync { testStatus } }

    func test() {
        queue.sync {
            self.testStatus = 0
            self.testRequested = true
            self.refresh(ask: true)
        }
    }

    func refresh(ask: Bool) {
        center.getNotificationSettings { settings in
            self.queue.async {
                let status = settings.authorizationStatus
                if status == .notDetermined && ask && !self.asking {
                    self.asking = true
                    self.center.requestAuthorization(options: [.alert, .sound]) { _, _ in
                        self.queue.async {
                            self.asking = false
                            self.refresh(ask: false)
                        }
                    }
                    return
                }
                self.permission = status == .authorized || status == .provisional ? 1 : (status == .denied ? -1 : 0)
                if self.testRequested && self.permission != 0 {
                    self.testRequested = false
                    if self.permission == 1 {
                        let content = UNMutableNotificationContent()
                        content.title = "流星日程"
                        content.body = "桌面通知已就绪"
                        content.sound = .default
                        self.center.add(UNNotificationRequest(identifier: "test", content: content, trigger: nil)) { error in
                            self.queue.async { self.testStatus = error == nil ? 1 : -1 }
                        }
                    } else { self.testStatus = -1 }
                }
                self.reconcile()
            }
        }
    }

    private func reconcile() {
        guard hasSchedule, !writeInProgress else { return }
        writeInProgress = true
        let revision = generation
        let allowed = permission == 1
        let snapshot = allowed ? pending : []
        let desired = Set(snapshot.map(\.identifier))
        var latest = delivered
        for alarm in snapshot { latest[alarm.identifier] = alarm }
        let live = latest
        let group = DispatchGroup()
        group.enter()
        center.getDeliveredNotifications { notifications in
            let stale = notifications.compactMap { item -> String? in
                let key = item.request.identifier
                guard key.hasPrefix("calendar.") else { return nil }
                // A clock tick may have delivered a notification just after
                // this snapshot. Leave it until the next engine reconciliation.
                guard let current = live[key], allowed else { return key }
                let expected = current.title.flatMap { $0.isEmpty ? nil : $0 } ?? "流星日程"
                if expected != item.request.content.title { return key }
                if current.title == nil && !["紧急提醒", "日程提醒"].contains(item.request.content.body) {
                    return key
                }
                return nil
            }
            if !stale.isEmpty { self.center.removeDeliveredNotifications(withIdentifiers: stale) }
            group.leave()
        }
        group.enter()
        center.getPendingNotificationRequests { requests in
            let existing = Dictionary(uniqueKeysWithValues: requests.map { ($0.identifier, $0) })
            let stale = existing.keys.filter { $0.hasPrefix("calendar.") && !desired.contains($0) }
            if !stale.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: stale) }
            for alarm in snapshot {
                let seconds = Double(alarm.fireAt) / 1000 - Date().timeIntervalSince1970
                guard seconds > 0 else { continue }
                let content = UNMutableNotificationContent()
                content.title = alarm.title.flatMap { $0.isEmpty ? nil : $0 } ?? "流星日程"
                content.body = alarm.due.flatMap { $0.isEmpty ? nil : $0 } ?? (alarm.urgent ? "紧急提醒" : "日程提醒")
                content.userInfo = ["task": alarm.taskId, "urgent": alarm.urgent]
                content.sound = .default
                if let old = existing[alarm.identifier]?.content,
                   old.title == content.title, old.body == content.body,
                   (old.userInfo["urgent"] as? Bool) == alarm.urgent {
                    self.queue.async {
                        if self.generation == revision { self.armed.insert(alarm.identifier) }
                    }
                    continue
                }
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
                group.enter()
                self.center.add(UNNotificationRequest(identifier: alarm.identifier, content: content, trigger: trigger)) { error in
                    self.queue.async {
                        if self.generation == revision {
                            if error == nil { self.armed.insert(alarm.identifier) }
                            else { self.armed.remove(alarm.identifier) }
                        }
                        group.leave()
                    }
                }
            }
            group.leave()
        }
        group.notify(queue: queue) {
            self.writeInProgress = false
            if self.generation != revision || (self.permission == 1) != allowed { self.reconcile() }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler handler: @escaping (UNNotificationPresentationOptions) -> Void) {
        handler([.banner, .sound, .list])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler handler: @escaping () -> Void) {
        if let task = response.notification.request.content.userInfo["task"] as? String {
            task.withCString { openTask?($0) }
        }
        handler()
    }
}

@_cdecl("mt_start") public func mtStart(_ callback: @escaping @convention(c) (UnsafePointer<CChar>) -> Void) {
    Notifications.shared.start(callback)
}
@_cdecl("mt_replace") public func mtReplace(_ input: UnsafePointer<CChar>, _ ask: Bool) {
    struct Batch: Decodable { let items: [Reminder]; let active: [Reminder] }
    guard let batch = try? JSONDecoder().decode(Batch.self, from: Data(String(cString: input).utf8)) else { return }
    Notifications.shared.replace(batch.items, active: batch.active, ask: ask)
}
@_cdecl("mt_permission") public func mtPermission() -> Int32 { Notifications.shared.status() }
@_cdecl("mt_refresh") public func mtRefresh() { Notifications.shared.refresh(ask: false) }
@_cdecl("mt_test") public func mtTest() { Notifications.shared.test() }
@_cdecl("mt_test_status") public func mtTestStatus() -> Int32 { Notifications.shared.lastTestStatus() }
@_cdecl("mt_chime") public func mtChime() {
    DispatchQueue.main.async { NSSound(named: "Glass")?.play() }
}

@_cdecl("mt_armed") public func mtArmed(_ key: UnsafePointer<CChar>) -> Bool {
    Notifications.shared.scheduled(String(cString: key))
}

// Keep the native corner radius, border and shadow without covering the
// panel's heading with title bar buttons. The Rust host owns this window.
@_cdecl("mt_window") public func mtWindow(_ pointer: UnsafeMutableRawPointer) {
    guard Thread.isMainThread else { return }
    let window = Unmanaged<NSWindow>.fromOpaque(pointer).takeUnretainedValue()
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    window.titleVisibility = .hidden
    window.isMovableByWindowBackground = false
    for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
        window.standardWindowButton(button)?.isHidden = true
    }
}
