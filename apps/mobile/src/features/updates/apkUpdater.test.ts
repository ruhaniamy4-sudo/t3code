import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "1.0.0" } },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

import {
  cancelActiveApkDownload,
  checkForGithubApkUpdate,
  cleanupStaleApkDownloads,
  downloadGithubApkRelease,
  formatApkByteCount,
  installDownloadedApk,
  openUnknownAppSourcesSettings,
  type ApkUpdateProgress,
} from "./apkUpdater";
import type { ApkDownloadProgressEvent, ApkUpdaterNativeBridge } from "./apkUpdaterNative";
import type { GithubApkReleaseInfo } from "./githubApkReleases";

const VALID_SHA256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function makeRelease(overrides: Partial<GithubApkReleaseInfo> = {}): GithubApkReleaseInfo {
  return {
    tagName: "v1.2.0",
    version: "1.2.0",
    releaseName: "T3 Code v1.2.0",
    notes: "Bug fixes and improvements",
    publishedAt: "2026-12-09T03:00:00Z",
    htmlUrl: "https://github.com/ruhaniamy4-sudo/t3code/releases/tag/v1.2.0",
    prerelease: false,
    asset: {
      name: "t3code-1.2.0-arm64-v8a-release.apk",
      downloadUrl:
        "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.2.0/t3code-1.2.0-arm64-v8a-release.apk",
      sizeBytes: 40_000_000,
      contentType: "application/vnd.android.package-archive",
    },
    expectedSha256: VALID_SHA256,
    ...overrides,
  };
}

function makeNativeBridge(overrides: Partial<ApkUpdaterNativeBridge> = {}): {
  readonly bridge: ApkUpdaterNativeBridge;
  readonly emitProgress: (event: ApkDownloadProgressEvent) => void;
  readonly listenersCount: () => number;
} {
  const listeners = new Set<(event: ApkDownloadProgressEvent) => void>();
  const bridge: ApkUpdaterNativeBridge = {
    getApkCacheDir: vi.fn(() => "/data/user/0/com.t3tools.t3code/cache/t3-apk-updates"),
    canRequestPackageInstalls: vi.fn(() => true),
    openUnknownAppSourcesSettings: vi.fn(() => true),
    cancelDownload: vi.fn(() => true),
    cleanupStaleApks: vi.fn(() => 1),
    downloadApk: vi.fn(async (downloadId) => {
      for (const listener of listeners) {
        listener({
          downloadId,
          bytesWritten: 20_000_000,
          totalBytes: 40_000_000,
          progress: 0.5,
        });
        listener({
          downloadId,
          bytesWritten: 40_000_000,
          totalBytes: 40_000_000,
          progress: 1,
        });
      }
      return {
        filePath:
          "/data/user/0/com.t3tools.t3code/cache/t3-apk-updates/t3code-1.2.0-arm64-v8a-release.apk",
        sizeBytes: 40_000_000,
        sha256: VALID_SHA256,
      };
    }),
    installApk: vi.fn(() => ({ status: "launched" as const })),
    addListener: vi.fn((_eventName, listener) => {
      listeners.add(listener);
      return {
        remove: () => {
          listeners.delete(listener);
        },
      };
    }),
    ...overrides,
  };

  return {
    bridge,
    emitProgress: (event) => {
      for (const listener of listeners) listener(event);
    },
    listenersCount: () => listeners.size,
  };
}

describe("apkUpdater", () => {
  it("reports unsupported on iOS or when native Android module is missing", async () => {
    const { bridge } = makeNativeBridge();
    const iosResult = await checkForGithubApkUpdate({
      platformOs: "ios",
      nativeBridge: bridge,
    });
    expect(iosResult.status).toBe("unsupported");

    const unlinkedResult = await checkForGithubApkUpdate({
      platformOs: "android",
      nativeBridge: null,
    });
    expect(unlinkedResult.status).toBe("unsupported");
  });

  it("detects newer GitHub APK release and reports up-to-date when already current", async () => {
    const { bridge } = makeNativeBridge();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            tag_name: "v1.2.0",
            name: "v1.2.0",
            body: `${VALID_SHA256}  t3code-1.2.0.apk`,
            draft: false,
            prerelease: false,
            assets: [
              {
                name: "t3code-1.2.0.apk",
                browser_download_url:
                  "https://github.com/ruhaniamy4-sudo/t3code/releases/download/v1.2.0/t3code-1.2.0.apk",
                size: 40_000_000,
              },
            ],
          }),
          { status: 200 },
        ),
    );

    const available = await checkForGithubApkUpdate({
      platformOs: "android",
      currentVersion: "1.1.0",
      nativeBridge: bridge,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(available.status).toBe("update-available");
    if (available.status === "update-available") {
      expect(available.release.version).toBe("1.2.0");
      expect(available.release.expectedSha256).toBe(VALID_SHA256);
    }

    const upToDate = await checkForGithubApkUpdate({
      platformOs: "android",
      currentVersion: "1.2.0",
      nativeBridge: bridge,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(upToDate.status).toBe("up-to-date");
  });

  it("streams download progress, unsubscribes listener on completion, and verifies SHA-256", async () => {
    const { bridge, listenersCount } = makeNativeBridge();
    const progressEvents: ApkUpdateProgress[] = [];

    const artifact = await downloadGithubApkRelease(makeRelease(), {
      downloadId: "dl-1",
      onProgress: (event) => progressEvents.push(event),
      deps: { platformOs: "android", nativeBridge: bridge },
    });

    expect(artifact.version).toBe("1.2.0");
    expect(artifact.sizeBytes).toBe(40_000_000);
    expect(artifact.sha256).toBe(VALID_SHA256);
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0]?.progress).toBe(0.5);
    expect(progressEvents[1]?.progress).toBe(1);
    expect(listenersCount()).toBe(0);
  });

  it("rejects untrusted URLs, empty downloads, and SHA-256 mismatches while cleaning stale files", async () => {
    const { bridge } = makeNativeBridge({
      downloadApk: vi.fn(async () => ({
        filePath: "/cache/t3-apk-updates/bad.apk",
        sizeBytes: 40_000_000,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      })),
    });

    await expect(
      downloadGithubApkRelease(
        makeRelease({
          asset: {
            ...makeRelease().asset,
            downloadUrl: "http://evil.example.com/t3code.apk",
          },
        }),
        { deps: { platformOs: "android", nativeBridge: bridge } },
      ),
    ).rejects.toThrow("untrusted URL");

    await expect(
      downloadGithubApkRelease(makeRelease(), {
        deps: { platformOs: "android", nativeBridge: bridge },
      }),
    ).rejects.toThrow("SHA-256 verification failed");
    expect(bridge.cleanupStaleApks).toHaveBeenCalledWith(null);

    const emptyBridge = makeNativeBridge({
      downloadApk: vi.fn(async () => ({
        filePath: "/cache/t3-apk-updates/empty.apk",
        sizeBytes: 0,
        sha256: VALID_SHA256,
      })),
    }).bridge;

    await expect(
      downloadGithubApkRelease(makeRelease(), {
        deps: { platformOs: "android", nativeBridge: emptyBridge },
      }),
    ).rejects.toThrow("empty or missing");
  });

  it("guides through unknown-sources permission and installs in place once granted without re-downloading", () => {
    let permissionGranted = false;
    const { bridge } = makeNativeBridge({
      canRequestPackageInstalls: vi.fn(() => permissionGranted),
    });
    const artifact = {
      filePath: "/data/user/0/com.t3tools.t3code/cache/t3-apk-updates/t3code-1.2.0.apk",
      sizeBytes: 40_000_000,
    };

    const blocked = installDownloadedApk(artifact, { nativeBridge: bridge });
    expect(blocked.status).toBe("needs-permission");
    expect(bridge.installApk).not.toHaveBeenCalled();

    expect(openUnknownAppSourcesSettings({ nativeBridge: bridge })).toBe(true);
    expect(bridge.openUnknownAppSourcesSettings).toHaveBeenCalledTimes(1);

    permissionGranted = true;
    const launched = installDownloadedApk(artifact, { nativeBridge: bridge });
    expect(launched.status).toBe("launched");
    expect(bridge.installApk).toHaveBeenCalledWith(artifact.filePath);
  });

  it("forwards cancellation, cleanup, and byte-size formatting cleanly", () => {
    const { bridge } = makeNativeBridge();
    expect(cancelActiveApkDownload("dl-9", { nativeBridge: bridge })).toBe(true);
    expect(bridge.cancelDownload).toHaveBeenCalledWith("dl-9");

    expect(cleanupStaleApkDownloads("/keep.apk", { nativeBridge: bridge })).toBe(1);
    expect(bridge.cleanupStaleApks).toHaveBeenCalledWith("/keep.apk");

    expect(formatApkByteCount(0)).toBe("0 B");
    expect(formatApkByteCount(512)).toBe("512 B");
    expect(formatApkByteCount(2_048)).toBe("2.0 KB");
    expect(formatApkByteCount(52_428_800)).toBe("50.0 MB");
  });
});
