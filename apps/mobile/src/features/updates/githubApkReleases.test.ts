import { describe, expect, it, vi } from "vite-plus/test";

import {
  compareApkVersions,
  fetchLatestGithubApkRelease,
  isNewerApkVersion,
  isTrustedGithubDownloadUrl,
  parseApkSemver,
  parseGithubApkRelease,
  parseSha256ChecksumText,
  selectAndroidApkAsset,
  selectLatestApkRelease,
  type GithubReleasePayload,
} from "./githubApkReleases";

const VALID_SHA256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_SHA256 = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function makeReleasePayload(overrides: Partial<GithubReleasePayload> = {}): GithubReleasePayload {
  return {
    tag_name: "v1.4.0",
    name: "T3 Code v1.4.0",
    body: `Release notes\n${VALID_SHA256}  t3code-1.4.0-arm64-v8a-release.apk`,
    draft: false,
    prerelease: false,
    published_at: "2026-12-09T02:00:00Z",
    html_url: "https://github.com/ruhaniamy4-sudo/t3code/releases/tag/v1.4.0",
    assets: [
      {
        name: "t3code-1.4.0-arm64-v8a-release.apk",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-1.4.0-arm64-v8a-release.apk",
        size: 52_428_800,
        content_type: "application/vnd.android.package-archive",
      },
    ],
    ...overrides,
  };
}

describe("githubApkReleases", () => {
  it("parses and compares semantic versions including v prefix, prereleases, and build metadata", () => {
    expect(parseApkSemver("v1.2.3")?.normalized).toBe("1.2.3");
    expect(parseApkSemver("2.0")?.normalized).toBe("2.0.0");
    expect(parseApkSemver("1.2.3-rc.2+build.45")?.normalized).toBe("1.2.3-rc.2");
    expect(parseApkSemver("not-a-version")).toBeNull();

    expect(compareApkVersions("1.4.0", "1.3.9")).toBe(1);
    expect(compareApkVersions("1.4.0", "1.4.0-rc.1")).toBe(1);
    expect(compareApkVersions("1.4.0-beta.2", "1.4.0-beta.10")).toBe(-1);
    expect(compareApkVersions("v1.4.0+99", "1.4.0")).toBe(0);

    expect(isNewerApkVersion("v1.4.0", "1.3.5")).toBe(true);
    expect(isNewerApkVersion("1.4.0", "1.4.0")).toBe(false);
    expect(isNewerApkVersion("1.3.9", "1.4.0")).toBe(false);
    expect(isNewerApkVersion("invalid", "1.4.0")).toBe(false);
  });

  it("enforces HTTPS GitHub release hosts for downloads", () => {
    expect(
      isTrustedGithubDownloadUrl(
        "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.0.0/app.apk",
      ),
    ).toBe(true);
    expect(
      isTrustedGithubDownloadUrl(
        "https://objects.githubusercontent.com/github-production-release/a.apk",
      ),
    ).toBe(true);
    expect(
      isTrustedGithubDownloadUrl(
        "http://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.0.0/app.apk",
      ),
    ).toBe(false);
    expect(isTrustedGithubDownloadUrl("https://evil.example.com/app.apk")).toBe(false);
    expect(isTrustedGithubDownloadUrl("https://evilgithub.com/app.apk")).toBe(false);
  });

  it("selects the best release APK asset and ignores empty, debug-inferior, and untrusted assets", () => {
    const selected = selectAndroidApkAsset([
      {
        name: "t3code-empty.apk",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/empty.apk",
        size: 0,
      },
      {
        name: "t3code-untrusted.apk",
        browser_download_url: "https://evil.example.com/t3code.apk",
        size: 40_000_000,
      },
      {
        name: "t3code-x86_64-debug.apk",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/debug.apk",
        size: 60_000_000,
      },
      {
        name: "t3code-universal-release.apk",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-universal-release.apk",
        size: 55_000_000,
      },
      {
        name: "t3code-arm64-v8a-release.apk",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-arm64-v8a-release.apk",
        size: 48_000_000,
      },
      {
        name: "t3code-arm64-v8a-release.apk.sha256",
        browser_download_url:
          "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-arm64-v8a-release.apk.sha256",
        size: 96,
      },
    ]);

    expect(selected?.asset.name).toBe("t3code-arm64-v8a-release.apk");
    expect(selected?.checksumAsset?.name).toBe("t3code-arm64-v8a-release.apk.sha256");
  });

  it("extracts SHA-256 digests from sha256sum lines, asset-prefixed text, and asset digest fields", () => {
    expect(
      parseSha256ChecksumText(
        `${OTHER_SHA256}  other.apk\n${VALID_SHA256} *t3code-1.4.0.apk`,
        "t3code-1.4.0.apk",
      ),
    ).toBe(VALID_SHA256);

    expect(
      parseSha256ChecksumText(
        `t3code-1.4.0.apk: sha256:${VALID_SHA256.toUpperCase()}`,
        "t3code-1.4.0.apk",
      ),
    ).toBe(VALID_SHA256);

    expect(parseSha256ChecksumText(VALID_SHA256, "t3code-1.4.0.apk")).toBe(VALID_SHA256);

    const parsedFromAssetDigest = parseGithubApkRelease(
      makeReleasePayload({
        body: "No checksum in body",
        assets: [
          {
            name: "t3code-1.4.0.apk",
            browser_download_url:
              "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-1.4.0.apk",
            size: 42_000_000,
            digest: `sha256:${OTHER_SHA256}`,
          },
        ],
      }),
    );
    expect(parsedFromAssetDigest?.expectedSha256).toBe(OTHER_SHA256);
  });

  it("filters drafts and prereleases unless opted in, picking highest valid APK release", () => {
    const releases: GithubReleasePayload[] = [
      makeReleasePayload({ tag_name: "v1.5.0", draft: true }),
      makeReleasePayload({ tag_name: "v1.4.5-rc.1", prerelease: true }),
      makeReleasePayload({ tag_name: "v1.4.2", assets: [] }),
      makeReleasePayload({ tag_name: "v1.4.1" }),
      makeReleasePayload({ tag_name: "v1.3.9" }),
    ];

    expect(selectLatestApkRelease(releases)?.version).toBe("1.4.1");
    expect(selectLatestApkRelease(releases, { includePrereleases: true })?.version).toBe(
      "1.4.5-rc.1",
    );
  });

  it("falls back to /releases list when /releases/latest has no APK and resolves sidecar .sha256", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/releases/latest")) {
        return new Response(
          JSON.stringify(
            makeReleasePayload({
              tag_name: "v1.5.0",
              assets: [
                {
                  name: "t3code-desktop.exe",
                  browser_download_url:
                    "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.5.0/t3code-desktop.exe",
                  size: 80_000_000,
                },
              ],
            }),
          ),
          { status: 200 },
        );
      }
      if (url.includes("/releases?per_page=10")) {
        return new Response(
          JSON.stringify([
            makeReleasePayload({
              tag_name: "v1.4.0",
              body: "Android release",
              assets: [
                {
                  name: "t3code-1.4.0.apk",
                  browser_download_url:
                    "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-1.4.0.apk",
                  size: 51_000_000,
                },
                {
                  name: "t3code-1.4.0.apk.sha256",
                  browser_download_url:
                    "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.4.0/t3code-1.4.0.apk.sha256",
                  size: 86,
                },
              ],
            }),
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith("t3code-1.4.0.apk.sha256")) {
        return new Response(`${VALID_SHA256}  t3code-1.4.0.apk\n`, { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const release = await fetchLatestGithubApkRelease({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(release?.version).toBe("1.4.0");
    expect(release?.asset.name).toBe("t3code-1.4.0.apk");
    expect(release?.expectedSha256).toBe(VALID_SHA256);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
