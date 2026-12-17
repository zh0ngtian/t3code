import { requireOptionalNativeModule } from "expo";

interface AppUpdatePreferences {
  readonly url: string;
  readonly channel: string;
  readonly autoCheck: boolean;
}

interface AppUpdateSettings {
  readonly preferences: AppUpdatePreferences;
  readonly defaultURL: string;
  readonly defaultChannel: string;
  readonly restartNeeded: boolean;
  readonly sourceChanged: boolean;
}

interface AppUpdateSettingsModule {
  readonly isAvailable: boolean;
  getSettings(): AppUpdateSettings;
  save(custom: boolean, url: string, channel: string, autoCheck: boolean): AppUpdateSettings | null;
  reset(): AppUpdateSettings;
}

const native = requireOptionalNativeModule<AppUpdateSettingsModule>("T3AppUpdateSettings");

export const appUpdateSettings = native?.isAvailable ? native : null;
