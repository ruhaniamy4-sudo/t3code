import Constants from "expo-constants";
import { Platform } from "react-native";

import {
  getApkUpdaterNativeBridge,
  type ApkDownloadProgressEvent,
  type ApkUpdaterNativeBridge,
  type NativeApkInstallResult,
} from "./apkUpdaterNative";
import {
  DEFAULT_GITHUB_APK_REPO,
  fetchLatestGithubApkRelease,
  isNewerApkVersion,
  isTrustedGithubDownloadUrl,
  type GithubApkReleaseInfo,
} from "./githubApkReleases";

export interface ApkUpdateProgress {
  readonly bytesWritten: number;
  readonly totalBytes: number;
  readonly progress: number | null;
}

export interface DownloadedApkArtifact {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly version: string;
  readonly fileName: string;
}

export type ApkUpdateCheckResult =
  | { readonly status: "unsupported"; readonly reason: string }
  | { readonly status: "no-release"; readonly currentVersion: string }
  | {
      readonly status: "up-to-date";
      readonly currentVersion: string;
      readonly latestVersion: string;
      readonly release: GithubApkReleaseInfo;
    }
  | {
      readonly status: "update-available";
      readonly currentVersion: string;
      readonly release: GithubApkReleaseInfo;
    };

export interface ApkUpdaterDependencies {
  readonly platformOs?: string | undefined;
  readonly currentVersion?: string | undefined;
  readonly repo?: string | undefined;
  readonly includePrereleases?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly nativeBridge?: ApkUpdaterNativeBridge | null | undefined;
  readonly signal?: AbortSignal | undefined;
}

let nextDownloadSequence = 0;

function resolveBridge(deps?: ApkUpdaterDependencies): ApkUpdaterNativeBridge | null {
  if (deps && "nativeBridge" in deps) {
    return deps.nativeBridge ?? null;
  }
  return getApkUpdaterNativeBridge();
}

function resolvePlatformOs(deps?: ApkUpdaterDependencies): string {
  return deps?.platformOs ?? Platform.OS;
}

export function getInstalledApkVersion(
  deps?: Pick<ApkUpdaterDependencies, "currentVersion">,
): string {
  const explicit = deps?.currentVersion?.trim();
  if (explicit) return explicit;
  return Constants.expoConfig?.version ?? "0.0.0";
}

export function isAndroidApkUpdaterSupported(deps?: ApkUpdaterDependencies): boolean {
  return resolvePlatformOs(deps) === "android" && resolveBridge(deps) !== null;
}

export async function checkForGithubApkUpdate(
  deps: ApkUpdaterDependencies = {},
): Promise<ApkUpdateCheckResult> {
  if (resolvePlatformOs(deps) !== "android") {
    return { status: "unsupported", reason: "APK updates are only available on Android." };
  }
  if (!resolveBridge(deps)) {
    return {
      status: "unsupported",
      reason: "Native Android APK installer module is not linked in this build.",
    };
  }

  const currentVersion = getInstalledApkVersion(deps);
  const release = await fetchLatestGithubApkRelease({
    repo: deps.repo ?? DEFAULT_GITHUB_APK_REPO,
    includePrereleases: deps.includePrereleases,
    fetchImpl: deps.fetchImpl,
    signal: deps.signal,
  });

  if (!release) {
    return { status: "no-release", currentVersion };
  }

  if (isNewerApkVersion(release.version, currentVersion)) {
    return { status: "update-available", currentVersion, release };
  }

  return {
    status: "up-to-date",
    currentVersion,
    latestVersion: release.version,
    release,
  };
}

export async function downloadGithubApkRelease(
  release: GithubApkReleaseInfo,
  options: {
    readonly downloadId?: string | undefined;
    readonly onProgress?: ((progress: ApkUpdateProgress) => void) | undefined;
    readonly deps?: ApkUpdaterDependencies | undefined;
  } = {},
): Promise<DownloadedApkArtifact> {
  const bridge = resolveBridge(options.deps);
  if (!bridge) {
    throw new Error("Native Android APK updater is unavailable.");
  }
  if (!isTrustedGithubDownloadUrl(release.asset.downloadUrl)) {
    throw new Error("Refusing to download APK from an untrusted URL.");
  }
  if (release.asset.sizeBytes <= 0) {
    throw new Error("Release APK asset is empty.");
  }

  nextDownloadSequence += 1;
  const downloadId = options.downloadId ?? `apk-${Date.now()}-${nextDownloadSequence}`;
  const subscription = bridge.addListener?.(
    "onDownloadProgress",
    (event: ApkDownloadProgressEvent) => {
      if (event.downloadId !== downloadId) return;
      const totalBytes = event.totalBytes > 0 ? event.totalBytes : release.asset.sizeBytes;
      const progress =
        event.progress >= 0 && event.progress <= 1
          ? event.progress
          : totalBytes > 0
            ? Math.min(1, Math.max(0, event.bytesWritten / totalBytes))
            : null;
      options.onProgress?.({
        bytesWritten: Math.max(0, event.bytesWritten),
        totalBytes: Math.max(0, totalBytes),
        progress,
      });
    },
  );

  try {
    const result = await bridge.downloadApk(
      downloadId,
      release.asset.downloadUrl,
      release.asset.name,
      release.expectedSha256,
    );
    if (!result.filePath || result.sizeBytes <= 0) {
      throw new Error("Downloaded APK file is empty or missing.");
    }
    if (
      release.expectedSha256 &&
      result.sha256.trim().toLowerCase() !== release.expectedSha256.trim().toLowerCase()
    ) {
      bridge.cleanupStaleApks(null);
      throw new Error("Downloaded APK SHA-256 verification failed.");
    }
    return {
      filePath: result.filePath,
      sizeBytes: result.sizeBytes,
      sha256: result.sha256.trim().toLowerCase(),
      version: release.version,
      fileName: release.asset.name,
    };
  } finally {
    subscription?.remove();
  }
}

export function canInstallDownloadedApk(deps?: ApkUpdaterDependencies): boolean {
  const bridge = resolveBridge(deps);
  return bridge ? bridge.canRequestPackageInstalls() : false;
}

export function openUnknownAppSourcesSettings(deps?: ApkUpdaterDependencies): boolean {
  const bridge = resolveBridge(deps);
  return bridge ? bridge.openUnknownAppSourcesSettings() : false;
}

export function installDownloadedApk(
  artifact: Pick<DownloadedApkArtifact, "filePath" | "sizeBytes">,
  deps?: ApkUpdaterDependencies,
): NativeApkInstallResult {
  const bridge = resolveBridge(deps);
  if (!bridge) {
    return { status: "error", code: "unavailable" };
  }
  if (!artifact.filePath || artifact.sizeBytes <= 0) {
    return { status: "error", code: "empty-artifact" };
  }
  if (!bridge.canRequestPackageInstalls()) {
    return { status: "needs-permission" };
  }
  return bridge.installApk(artifact.filePath);
}

export function cancelActiveApkDownload(
  downloadId: string,
  deps?: ApkUpdaterDependencies,
): boolean {
  const bridge = resolveBridge(deps);
  return bridge ? bridge.cancelDownload(downloadId) : false;
}

export function cleanupStaleApkDownloads(
  keepFilePath?: string | null,
  deps?: ApkUpdaterDependencies,
): number {
  const bridge = resolveBridge(deps);
  return bridge ? bridge.cleanupStaleApks(keepFilePath) : 0;
}

export function formatApkByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}
