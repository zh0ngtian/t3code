import Foundation

public enum T3AppUpdateSettings {
  private static let key = "T3AppUpdateSettings"
  private static let channelHeader = "expo-channel-name"
  private struct BundledConfiguration {
    var url: String?
    var channel = ""
    var enabled = false
    var checkMode = ""
  }

  private static let bundled: BundledConfiguration = {
    guard let path = Bundle.main.url(forResource: "Expo", withExtension: "plist"),
      let data = try? Data(contentsOf: path),
      let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
    else { return BundledConfiguration() }
    let headers = plist["EXUpdatesRequestHeaders"] as? [String: String]
    return BundledConfiguration(
      url: plist["EXUpdatesURL"] as? String,
      channel: headers?.first { $0.key.lowercased() == channelHeader }?.value ?? "",
      enabled: plist["EXUpdatesEnabled"] as? Bool ?? true,
      checkMode: plist["EXUpdatesCheckOnLaunch"] as? String ?? ""
    )
  }()

  private struct EmbeddedManifest: Decodable {
    let id: UUID
  }

  private static let embeddedUpdateID: UUID? = {
    guard let bundle = Bundle.main.url(forResource: "EXUpdates", withExtension: "bundle"),
      let data = try? Data(contentsOf: bundle.appendingPathComponent("app.manifest")),
      let manifest = try? JSONDecoder().decode(EmbeddedManifest.self, from: data)
    else { return nil }
    return manifest.id
  }()

  static let isAvailable =
    Bundle.main.object(forInfoDictionaryKey: "T3CustomAppUpdatesEnabled") as? Bool == true
    && bundled.enabled && bundled.url != nil && embeddedUpdateID != nil

  private struct Preferences: Equatable {
    var url = ""
    var channel = ""
    var autoCheck = true

    var dictionary: [String: Any] {
      ["url": url, "channel": channel, "autoCheck": autoCheck]
    }

    static func custom(url: String, channel: String, autoCheck: Bool) -> Self? {
      let channel = channel.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let components = URLComponents(string: url.trimmingCharacters(in: .whitespacesAndNewlines)),
        components.scheme?.lowercased() == "https", let host = components.host, !host.isEmpty,
        components.user == nil, components.password == nil, components.fragment == nil,
        let url = components.url,
        channel.range(of: #"\A[A-Za-z0-9._-]+\z"#, options: .regularExpression) != nil
      else { return nil }
      return Self(url: url.absoluteString, channel: channel, autoCheck: autoCheck)
    }
  }

  private static let defaults = Preferences(
    autoCheck: !["NEVER", "ERROR_RECOVERY_ONLY"].contains(bundled.checkMode)
  )

  private static var saved: Preferences {
    guard let values = UserDefaults.standard.dictionary(forKey: key),
      let url = values["url"] as? String,
      let channel = values["channel"] as? String,
      let autoCheck = values["autoCheck"] as? Bool
    else { return defaults }
    if url.isEmpty { return Preferences(autoCheck: autoCheck) }
    return Preferences.custom(url: url, channel: channel, autoCheck: autoCheck) ?? defaults
  }

  private static let atLaunch = saved

  public static func configurationOverride() -> [String: Any]? {
    guard isAvailable, let embeddedUpdateID, atLaunch != defaults else { return nil }
    var overrides: [String: Any] = [:]
    if !atLaunch.url.isEmpty {
      overrides["EXUpdatesURL"] = atLaunch.url
      overrides["EXUpdatesRequestHeaders"] = [channelHeader: atLaunch.channel]
      // Expo can launch a cached update before contacting the server, even after an IPA upgrade.
      overrides["EXUpdatesScopeKey"] =
        "t3-custom:\(atLaunch.url)\n\(atLaunch.channel)\n\(embeddedUpdateID.uuidString.lowercased())"
    }
    if atLaunch.autoCheck != defaults.autoCheck {
      overrides["EXUpdatesCheckOnLaunch"] = atLaunch.autoCheck ? "ALWAYS" : "ERROR_RECOVERY_ONLY"
    }
    return overrides
  }

  static func settings() -> [String: Any] {
    let preferences = saved
    return [
      "preferences": preferences.dictionary,
      "defaultURL": bundled.url ?? "",
      "defaultChannel": bundled.channel,
      "restartNeeded": atLaunch != preferences,
      "sourceChanged": atLaunch.url != preferences.url || atLaunch.channel != preferences.channel,
    ]
  }

  static func save(custom: Bool, url: String, channel: String, autoCheck: Bool) -> [String: Any]? {
    guard isAvailable,
      let preferences = custom ? Preferences.custom(url: url, channel: channel, autoCheck: autoCheck)
        : Preferences(autoCheck: autoCheck)
    else { return nil }
    UserDefaults.standard.set(preferences.dictionary, forKey: key)
    return settings()
  }

  static func reset() -> [String: Any] {
    if isAvailable { UserDefaults.standard.removeObject(forKey: key) }
    return settings()
  }
}
