#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const REPO_ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const SERVER_DIR = NodePath.join(REPO_ROOT, "apps", "server");
const SERVER_PKG_PATH = NodePath.join(SERVER_DIR, "package.json");
const WEB_DIST_DIR = NodePath.join(REPO_ROOT, "apps", "web", "dist");
const EXACT_VERSION_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?$/;

function parseArgs(argv) {
  const args = {
    version: "",
    outDir: "",
    repo: "zh0ngtian/t3code",
    skipWeb: false,
    publish: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") args.version = argv[++i] ?? "";
    else if (arg === "--out-dir") args.outDir = argv[++i] ?? "";
    else if (arg === "--repo") args.repo = argv[++i] ?? args.repo;
    else if (arg === "--skip-web") args.skipWeb = true;
    else if (arg === "--publish") args.publish = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!EXACT_VERSION_RE.test(args.version)) {
    throw new Error(
      `Invalid or missing --version "${args.version}". Expected semver like 0.1.16-u4.1`,
    );
  }
  return args;
}

function run(cmd, cmdArgs, cwd = REPO_ROOT) {
  const res = NodeChildProcess.spawnSync(cmd, cmdArgs, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: `${NodePath.join(REPO_ROOT, "node_modules", ".bin")}:${process.env.PATH ?? ""}`,
    },
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${cmdArgs.join(" ")}`);
  }
}

const LAUNCHER_WRAPPER = `#!/bin/sh
set -e
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ ! -e "$DIR/node_modules" ] && [ -d /opt/t3/node_modules ]; then
  ln -s /opt/t3/node_modules "$DIR/node_modules" 2>/dev/null || true
fi
if [ ! -e "$DIR/resource-monitor" ] && [ -e /opt/t3/resource-monitor ]; then
  ln -s /opt/t3/resource-monitor "$DIR/resource-monitor" 2>/dev/null || true
fi
NODE_BIN="/opt/node/bin/node"
if [ ! -x "$NODE_BIN" ]; then
  NODE_BIN=$(command -v node)
fi
exec "$NODE_BIN" "$DIR/dist/bin.mjs" "$@"
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = args.outDir
    ? NodePath.resolve(args.outDir)
    : NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `t3-linux-arm64-${args.version}-`));
  NodeFS.mkdirSync(outDir, { recursive: true });

  if (!args.skipWeb || !NodeFS.existsSync(NodePath.join(WEB_DIST_DIR, "index.html"))) {
    console.log("Building @t3tools/web...");
    run("vp", ["run", "--filter", "@t3tools/web", "build"]);
  }

  const originalPkgText = NodeFS.readFileSync(SERVER_PKG_PATH, "utf8");
  const pkg = JSON.parse(originalPkgText);
  pkg.version = args.version;

  try {
    NodeFS.writeFileSync(SERVER_PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`);
    console.log(`Building t3 server bundle (${args.version})...`);
    run("vp", ["run", "--filter", "t3", "build:bundle"]);
  } finally {
    NodeFS.writeFileSync(SERVER_PKG_PATH, originalPkgText);
  }

  const dirName = `t3-${args.version}-linux-arm64`;
  const stageParent = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-stage-"));
  const stageDir = NodePath.join(stageParent, dirName);
  NodeFS.mkdirSync(stageDir, { recursive: true });

  try {
    NodeFS.cpSync(NodePath.join(SERVER_DIR, "dist"), NodePath.join(stageDir, "dist"), {
      recursive: true,
      filter: (src) => !src.endsWith(".map"),
    });
    NodeFS.cpSync(WEB_DIST_DIR, NodePath.join(stageDir, "dist", "client"), {
      recursive: true,
      filter: (src) => !src.endsWith(".map"),
    });
    NodeFS.writeFileSync(
      NodePath.join(stageDir, "package.json"),
      `${JSON.stringify(
        {
          name: "t3",
          version: args.version,
          type: "module",
          bin: { t3: "./dist/bin.mjs" },
        },
        null,
        2,
      )}\n`,
    );
    const launcherPath = NodePath.join(stageDir, "t3");
    NodeFS.writeFileSync(launcherPath, LAUNCHER_WRAPPER, { mode: 0o755 });
    NodeFS.chmodSync(launcherPath, 0o755);

    const archiveName = `${dirName}.tar.gz`;
    const archivePath = NodePath.join(outDir, archiveName);
    run("tar", ["-czf", archivePath, "-C", stageParent, dirName]);

    const sha256 = NodeCrypto.createHash("sha256")
      .update(NodeFS.readFileSync(archivePath))
      .digest("hex");
    const checksumsPath = NodePath.join(outDir, "SHA256SUMS");
    NodeFS.writeFileSync(checksumsPath, `${sha256}  ${archiveName}\n`);

    console.log(`Archive: ${archivePath}`);
    console.log(`SHA-256: ${sha256}`);

    if (args.publish) {
      const tag = `v${args.version}`;
      const view = NodeChildProcess.spawnSync("gh", ["release", "view", tag, "--repo", args.repo], {
        stdio: "ignore",
      });
      if (view.status === 0) {
        run("gh", [
          "release",
          "upload",
          tag,
          archivePath,
          checksumsPath,
          "--repo",
          args.repo,
          "--clobber",
        ]);
      } else {
        run("gh", [
          "release",
          "create",
          tag,
          archivePath,
          checksumsPath,
          "--repo",
          args.repo,
          "--title",
          `T3 Linux ARM64 Server ${tag}`,
          "--notes",
          `Custom T3 Linux ARM64 server bundle for Termux/Linux auto-update (version \`${args.version}\`).`,
          "--latest=false",
        ]);
      }
      console.log(`Published release ${tag} to ${args.repo} (--latest=false)`);
    }
  } finally {
    NodeFS.rmSync(stageParent, { recursive: true, force: true });
  }
}

main();
