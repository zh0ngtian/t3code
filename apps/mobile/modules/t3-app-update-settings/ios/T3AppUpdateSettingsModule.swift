import ExpoModulesCore

@ExpoModule("T3AppUpdateSettings")
public final class T3AppUpdateSettingsModule: Module {
  public func definition() -> ModuleDefinition {
    Constants { ["isAvailable": T3AppUpdateSettings.isAvailable] }
    Function("getSettings") { T3AppUpdateSettings.settings() }
    Function("save") { (custom: Bool, url: String, channel: String, autoCheck: Bool) in
      T3AppUpdateSettings.save(custom: custom, url: url, channel: channel, autoCheck: autoCheck)
    }
    Function("reset") { T3AppUpdateSettings.reset() }
  }
}
