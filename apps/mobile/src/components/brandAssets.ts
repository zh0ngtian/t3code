import Constants from "expo-constants";

import { isU4IosBuild } from "../lib/mobileBranding";

const appVariant = Constants.expoConfig?.extra?.appVariant;

export const U4_ICON_SOURCE = require("../../assets/u4/icon.png");
export const U4_WORDMARK_SOURCE = require("../../assets/u4/wordmark.png");

export const APP_BRAND_MARK_SOURCE = isU4IosBuild
  ? U4_ICON_SOURCE
  : appVariant === "development"
    ? require("../../../../assets/dev/blueprint-web-apple-touch-180.png")
    : appVariant === "preview"
      ? require("../../../../assets/nightly/nightly-web-apple-touch-180.png")
      : require("../../../../assets/prod/t3-black-web-apple-touch-180.png");
