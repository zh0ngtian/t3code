import {
  AuthEnvironmentMaintainScope,
  sessionGrantsScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import {
  CLI_RELEASES_PAGE_URL,
  cliReleaseChannelOf,
  cliReleaseIndexPageUrl,
  newestCliReleaseVersion,
} from "@t3tools/shared/cliRelease";
import { compareSemverVersions } from "@t3tools/shared/semver";
import { getMessages, msg } from "gt-react-native";
import * as Schema from "effect/Schema";

export function canMaintainEnvironment(session: AuthSessionState | null, connected: boolean) {
  return (
    connected &&
    session?.authenticated === true &&
    sessionGrantsScope(session, AuthEnvironmentMaintainScope)
  );
}

const Release = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
});
const decodeRelease = Schema.decodeUnknownSync(Release);
const decodeReleases = Schema.decodeUnknownSync(Schema.Array(Release));

async function fetchReleases(url: string, accept: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, headers: { Accept: accept } });
  if (!response.ok) {
    throw new Error(
      (await getMessages())(
        msg`Could not check releases (${{ status: response.status }}). Try again.`,
      ),
    );
  }
  return response;
}

const U4_SERVER_RELEASE_REPOSITORY = "zh0ngtian/t3code";
const U4_SERVER_VERSION_PATTERN = /^\d+\.\d+\.\d+-u4\.\d+$/;
const RELEASE_INDEX_MAX_PAGES = 10;

function isU4ServerVersion(version: string): boolean {
  return U4_SERVER_VERSION_PATTERN.test(version);
}

function newestU4ServerReleaseVersion(
  releases: ReadonlyArray<{
    readonly tag_name: string;
    readonly draft?: boolean | undefined;
  }>,
): string | undefined {
  let newest: string | undefined;
  for (const release of releases) {
    if (release.draft) continue;
    const version = /^v(\d+\.\d+\.\d+-u4\.\d+)$/.exec(release.tag_name)?.[1];
    if (version === undefined) continue;
    if (newest === undefined || compareSemverVersions(version, newest) > 0) {
      newest = version;
    }
  }
  return newest;
}

export async function findEnvironmentUpdate(currentVersion: string, signal: AbortSignal) {
  const channel = cliReleaseChannelOf(currentVersion);
  if (isU4ServerVersion(currentVersion)) {
    let version: string | undefined;
    for (let page = 1; page <= RELEASE_INDEX_MAX_PAGES && version === undefined; page++) {
      const response = await fetchReleases(
        cliReleaseIndexPageUrl(page, 100, U4_SERVER_RELEASE_REPOSITORY),
        "application/vnd.github+json",
        signal,
      );
      const releases = decodeReleases(await response.json());
      version = newestU4ServerReleaseVersion(releases);
      if (releases.length < 100) break;
    }
    if (version === undefined)
      throw new Error((await getMessages())(msg`No ${{ channel }} release was found.`));
    return compareSemverVersions(version, currentVersion) > 0 ? version : null;
  }
  // Public release pages avoid the anonymous API quota shared by devices on the same network.
  const response = await fetchReleases(
    channel === "stable" ? `${CLI_RELEASES_PAGE_URL}/latest` : `${CLI_RELEASES_PAGE_URL}.atom`,
    channel === "stable" ? "application/json" : "application/atom+xml",
    signal,
  );
  const releases =
    channel === "stable"
      ? [decodeRelease(await response.json())]
      : Array.from(
          (await response.text()).matchAll(
            /<id>tag:github\.com,2008:Repository\/\d+\/([^<]+)<\/id>/g,
          ),
          ([, tag_name = ""]) => ({ tag_name }),
        );
  let version = newestCliReleaseVersion(releases, channel);

  // The feed only includes ten releases, so later nightlies can displace a published preview.
  for (let page = 1; version === undefined; page++) {
    const response = await fetchReleases(
      cliReleaseIndexPageUrl(page),
      "application/vnd.github+json",
      signal,
    );
    const releases = decodeReleases(await response.json());
    version = newestCliReleaseVersion(releases, channel);
    if (releases.length < 100) break;
  }

  if (version === undefined)
    throw new Error((await getMessages())(msg`No ${{ channel }} release was found.`));
  return compareSemverVersions(version, currentVersion) > 0 ? version : null;
}
