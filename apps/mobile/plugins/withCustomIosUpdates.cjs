const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

const imports = "internal import EXUpdates\ninternal import T3AppUpdateSettings";
const factory = "    let delegate = ReactNativeDelegate()";
const override = `    if let configuration = T3AppUpdateSettings.configurationOverride() {
      AppController.overrideConfiguration(configuration: configuration)
    }
`;

module.exports = function withCustomIosUpdates(config) {
  config = withInfoPlist(config, (next) => {
    next.modResults.T3CustomAppUpdatesEnabled = true;
    return next;
  });
  return withAppDelegate(config, (next) => {
    const appDelegate = next.modResults;
    if (appDelegate.contents.includes(override)) return next;
    if (appDelegate.language !== "swift" || !appDelegate.contents.includes(factory)) {
      throw new Error("Custom OTA updates require the Expo Swift AppDelegate launch entry point.");
    }
    appDelegate.contents = `${imports}\n${appDelegate.contents.replace(factory, override + factory)}`;
    return next;
  });
};
