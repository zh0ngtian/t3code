"use strict";

// Precede expo-widgets so its reverse-ordered mods create and wipe the target before assets are added.

const path = require("path");
const fs = require("fs");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const { addWidgetAssetCatalog } = require("./lib/addWidgetAssetCatalog.cjs");

const TARGET_NAME = "ExpoWidgetsTarget";
const CATALOG_NAME = "Assets.xcassets";
const IMAGE_SET = "T3Mark.imageset";

const CATALOG_CONTENTS = JSON.stringify({ info: { author: "expo", version: 1 } }, null, 2) + "\n";

function withAssetFiles(config, image) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const source = path.join(cfg.modRequest.projectRoot, image);
      const filename = path.basename(source);
      const catalogDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME, CATALOG_NAME);
      const imageSetDir = path.join(catalogDir, IMAGE_SET);
      const contents = {
        images: [{ idiom: "universal", filename }],
        info: { author: "expo", version: 1 },
        properties: {
          ...(path.extname(filename) === ".svg" ? { "preserves-vector-representation": true } : {}),
          "template-rendering-intent": "template",
        },
      };
      fs.mkdirSync(imageSetDir, { recursive: true });
      fs.writeFileSync(path.join(catalogDir, "Contents.json"), CATALOG_CONTENTS);
      fs.writeFileSync(
        path.join(imageSetDir, "Contents.json"),
        JSON.stringify(contents, null, 2) + "\n",
      );
      fs.copyFileSync(source, path.join(imageSetDir, filename));
      return cfg;
    },
  ]);
}

function withAssetWiring(config) {
  return withXcodeProject(config, (cfg) => {
    addWidgetAssetCatalog(cfg.modResults, { targetName: TARGET_NAME });
    return cfg;
  });
}

module.exports = function withWidgetLogoAsset(
  config,
  { image = "./assets/widget/T3Mark.svg" } = {},
) {
  return withAssetWiring(withAssetFiles(config, image));
};
