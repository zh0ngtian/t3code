import { describe, expect, it } from "vite-plus/test";

import {
  CLI_RELEASE_BASE_URL_ENV,
  CLI_RELEASE_REPOSITORY_ENV,
  cliArchiveTarCommand,
  cliReleaseIndexPageUrl,
  newestCliReleaseVersion,
  parseChecksums,
  resolveCliReleaseBaseUrl,
  resolveCliReleaseRepository,
} from "./cliRelease.ts";

describe("cliRelease", () => {
  it("parses sha256sum output including binary-mode markers", () => {
    const checksums = parseChecksums(
      [
        `${"a".repeat(64)}  t3-1.2.3-linux-x64.tar.gz`,
        `${"B".repeat(64)} *t3-1.2.3-win32-x64.zip`,
        "not a checksum line",
        "",
      ].join("\n"),
    );
    expect(checksums.get("t3-1.2.3-linux-x64.tar.gz")).toBe("a".repeat(64));
    expect(checksums.get("t3-1.2.3-win32-x64.zip")).toBe("b".repeat(64));
    expect(checksums.size).toBe(2);
  });

  it("extracts with the System32 bsdtar on Windows and plain tar elsewhere", () => {
    expect(cliArchiveTarCommand("linux", {})).toBe("tar");
    expect(cliArchiveTarCommand("win32", { SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\tar.exe",
    );
    expect(cliArchiveTarCommand("win32", {})).toBe("C:\\Windows\\System32\\tar.exe");
  });

  it("picks the newest non-draft release on the requested channel", () => {
    const releases = [
      { tag_name: "v1.2.4-preview.20260912.9", draft: true },
      { tag_name: "v1.2.4-preview.20260912.8" },
      { tag_name: "v1.2.4-nightly.20260912.7" },
      { tag_name: "desktop-preview" },
      { tag_name: "v1.2.3" },
      { tag_name: "v1.2.3-nightly.20260911.2" },
    ];
    expect(newestCliReleaseVersion(releases, "preview")).toBe("1.2.4-preview.20260912.8");
    expect(newestCliReleaseVersion(releases, "preview", { includeDrafts: true })).toBe(
      "1.2.4-preview.20260912.9",
    );
    expect(newestCliReleaseVersion(releases, "nightly")).toBe("1.2.4-nightly.20260912.7");
    expect(newestCliReleaseVersion(releases, "stable")).toBe("1.2.3");
    expect(newestCliReleaseVersion([{ tag_name: "v1.2.3" }], "preview")).toBeUndefined();
  });

  it("supports custom release repositories and derives their download base URL", () => {
    expect(resolveCliReleaseRepository(undefined)).toBe("pingdotgg/t3code");
    expect(resolveCliReleaseRepository("not a repo")).toBe("pingdotgg/t3code");
    expect(resolveCliReleaseRepository("zh0ngtian/t3code")).toBe("zh0ngtian/t3code");
    expect(cliReleaseIndexPageUrl(1, 20, "zh0ngtian/t3code")).toBe(
      "https://api.github.com/repos/zh0ngtian/t3code/releases?per_page=20&page=1",
    );
    expect(resolveCliReleaseBaseUrl({})).toBeUndefined();
    expect(resolveCliReleaseBaseUrl({ [CLI_RELEASE_REPOSITORY_ENV]: "zh0ngtian/t3code" })).toBe(
      "https://github.com/zh0ngtian/t3code/releases/download",
    );
    expect(
      resolveCliReleaseBaseUrl({
        [CLI_RELEASE_REPOSITORY_ENV]: "zh0ngtian/t3code",
        [CLI_RELEASE_BASE_URL_ENV]: "https://mirror.example.com/releases",
      }),
    ).toBe("https://mirror.example.com/releases");
    expect(
      newestCliReleaseVersion(
        [{ tag_name: "u4-v2.6.2.8" }, { tag_name: "v0.1.16-u4.2" }, { tag_name: "v0.1.16-u4.1" }],
        "stable",
      ),
    ).toBe("0.1.16-u4.2");
  });
});
