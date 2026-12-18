import Constants from "expo-constants";

export const isU4IosBuild = Constants.expoConfig?.extra?.u4IosBuild === true;
export const mobileAppName = isU4IosBuild ? "U4" : "T3 Code";

export type MobileStageLabel = "Dev" | "Nightly";

export function resolveMobileStageLabel(appVariant: unknown): MobileStageLabel | null {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "development") return "Dev";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- release channel names
  if (appVariant === "preview") return "Nightly";
  return null;
}
