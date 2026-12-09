import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  cancelActiveApkDownload,
  canInstallDownloadedApk,
  checkForGithubApkUpdate,
  downloadGithubApkRelease,
  formatApkByteCount,
  installDownloadedApk,
  isAndroidApkUpdaterSupported,
  openUnknownAppSourcesSettings,
  type ApkUpdateProgress,
  type DownloadedApkArtifact,
} from "./apkUpdater";
import type { GithubApkReleaseInfo } from "./githubApkReleases";

type ApkSectionState =
  | { readonly phase: "idle" }
  | { readonly phase: "checking" }
  | { readonly phase: "up-to-date"; readonly version: string }
  | { readonly phase: "no-release" }
  | { readonly phase: "update-available"; readonly release: GithubApkReleaseInfo }
  | {
      readonly phase: "downloading";
      readonly release: GithubApkReleaseInfo;
      readonly downloadId: string;
      readonly progress: ApkUpdateProgress;
    }
  | {
      readonly phase: "needs-permission";
      readonly release: GithubApkReleaseInfo;
      readonly artifact: DownloadedApkArtifact;
    }
  | {
      readonly phase: "ready";
      readonly release: GithubApkReleaseInfo;
      readonly artifact: DownloadedApkArtifact;
    }
  | {
      readonly phase: "error";
      readonly message: string;
      readonly release?: GithubApkReleaseInfo | undefined;
    };

function summarizeReleaseNotes(notes: string): string {
  const firstLines = notes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.toLowerCase().startsWith("sha256"))
    .slice(0, 3)
    .join("\n");
  if (firstLines.length <= 220) return firstLines;
  return `${firstLines.slice(0, 217)}...`;
}

function errorToMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

export function ApkUpdateSection() {
  const gt = useGT();
  const [state, setState] = useState<ApkSectionState>({ phase: "idle" });
  const activeDownloadIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels an in-flight native APK download handle if the screen unmounts
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const pendingId = activeDownloadIdRef.current;
      if (pendingId) {
        cancelActiveApkDownload(pendingId);
        activeDownloadIdRef.current = null;
      }
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Android AppState foreground resume after visiting Unknown App Sources settings
  useEffect(() => {
    if (state.phase !== "needs-permission") return;
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "active" && canInstallDownloadedApk()) {
        setState((current) =>
          current.phase === "needs-permission"
            ? { phase: "ready", release: current.release, artifact: current.artifact }
            : current,
        );
      }
    });
    return () => subscription.remove();
  }, [state.phase]);

  if (Platform.OS !== "android" || !isAndroidApkUpdaterSupported()) {
    return null;
  }

  function applyDownloadedArtifact(release: GithubApkReleaseInfo, artifact: DownloadedApkArtifact) {
    const result = installDownloadedApk(artifact);
    if (!mountedRef.current) return;
    if (result.status === "needs-permission") {
      setState({ phase: "needs-permission", release, artifact });
      return;
    }
    if (result.status === "error") {
      const errorMessage =
        result.code === "unavailable"
          ? gt`Native Android APK updater is unavailable in this build.`
          : result.code === "empty-artifact"
            ? gt`Downloaded APK file is empty or missing.`
            : (result.message ?? gt`Could not launch the Android installer.`);
      setState({
        phase: "error",
        message: errorMessage,
        release,
      });
      return;
    }
    setState({ phase: "ready", release, artifact });
  }

  function handleCheckForUpdate() {
    if (state.phase === "checking" || state.phase === "downloading") return;
    setState({ phase: "checking" });
    void checkForGithubApkUpdate().then(
      (result) => {
        if (!mountedRef.current) return;
        if (result.status === "update-available") {
          setState({ phase: "update-available", release: result.release });
        } else if (result.status === "up-to-date") {
          setState({ phase: "up-to-date", version: result.currentVersion });
        } else if (result.status === "no-release") {
          setState({ phase: "no-release" });
        } else {
          setState({ phase: "error", message: result.reason });
        }
      },
      (error: unknown) => {
        if (!mountedRef.current) return;
        setState({
          phase: "error",
          message: errorToMessage(error, gt`Could not check GitHub Releases for updates.`),
        });
      },
    );
  }

  function handleStartDownload(release: GithubApkReleaseInfo) {
    if (state.phase === "downloading") return;
    const downloadId = `apk-${Date.now()}`;
    activeDownloadIdRef.current = downloadId;
    setState({
      phase: "downloading",
      release,
      downloadId,
      progress: { bytesWritten: 0, totalBytes: release.asset.sizeBytes, progress: 0 },
    });

    void downloadGithubApkRelease(release, {
      downloadId,
      onProgress: (progress) => {
        if (!mountedRef.current || activeDownloadIdRef.current !== downloadId) return;
        setState((current) =>
          current.phase === "downloading" && current.downloadId === downloadId
            ? { ...current, progress }
            : current,
        );
      },
    }).then(
      (artifact) => {
        if (activeDownloadIdRef.current === downloadId) {
          activeDownloadIdRef.current = null;
        }
        if (!mountedRef.current) return;
        applyDownloadedArtifact(release, artifact);
      },
      (error: unknown) => {
        if (activeDownloadIdRef.current === downloadId) {
          activeDownloadIdRef.current = null;
        }
        if (!mountedRef.current) return;
        setState({
          phase: "error",
          message: errorToMessage(error, gt`APK download failed.`),
          release,
        });
      },
    );
  }

  function handleCancelDownload(downloadId: string, release: GithubApkReleaseInfo) {
    cancelActiveApkDownload(downloadId);
    activeDownloadIdRef.current = null;
    setState({ phase: "update-available", release });
  }

  function handleOpenPermissionSettings() {
    openUnknownAppSourcesSettings();
  }

  const releaseNotes =
    state.phase === "update-available" ||
    state.phase === "downloading" ||
    state.phase === "ready" ||
    state.phase === "needs-permission"
      ? summarizeReleaseNotes(state.release.notes)
      : "";

  const progressPercent =
    state.phase === "downloading" && state.progress.progress !== null
      ? Math.round(state.progress.progress * 100)
      : null;

  return (
    <SettingsSection
      title={gt`Android APK updates`}
      footer={gt`Downloads signed releases from GitHub and installs in place while keeping your sign-in and pairing.`}
    >
      {state.phase === "idle" ? (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Check for APK updates`}
          description={gt`Check GitHub Releases for a newer Android APK`}
          onPress={handleCheckForUpdate}
        />
      ) : null}

      {state.phase === "checking" ? (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Checking for updates`}
          description={gt`Contacting GitHub Releases`}
          loading
          onPress={handleCheckForUpdate}
        />
      ) : null}

      {state.phase === "up-to-date" ? (
        <ListActionRow
          icon="checkmark.circle"
          label={gt`APK is up to date`}
          description={gt`Installed version ${{ version: state.version }} matches the latest release`}
          onPress={handleCheckForUpdate}
        />
      ) : null}

      {state.phase === "no-release" ? (
        <ListActionRow
          icon="info.circle"
          label={gt`No APK releases yet`}
          description={gt`Tap to check GitHub Releases again`}
          onPress={handleCheckForUpdate}
        />
      ) : null}

      {state.phase === "update-available" ? (
        <>
          <ListActionRow
            icon="arrow.down.circle"
            label={gt`Download v${{ version: state.release.version }}`}
            description={gt`APK size ${{ size: formatApkByteCount(state.release.asset.sizeBytes) }}`}
            onPress={() => handleStartDownload(state.release)}
          />
          {releaseNotes ? (
            <View className="border-t border-border/60 bg-grouped-card px-4 py-3">
              <Text textRole="footnote" className="text-foreground-muted">
                {releaseNotes}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}

      {state.phase === "downloading" ? (
        <>
          <View className="gap-2 bg-grouped-card px-4 py-3.5">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="text-base text-foreground">
                {gt`Downloading v${{ version: state.release.version }}`}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {progressPercent !== null ? `${progressPercent}%` : gt`In progress`}
              </Text>
            </View>
            <View className="h-1.5 overflow-hidden rounded-full bg-subtle-strong">
              <View
                className="h-full rounded-full bg-accent"
                style={{ width: `${progressPercent ?? 15}%` }}
              />
            </View>
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`${{ downloaded: formatApkByteCount(state.progress.bytesWritten) }} of ${{ total: formatApkByteCount(state.progress.totalBytes) }}`}
            </Text>
          </View>
          <ListActionRow
            icon="xmark"
            tone="danger"
            label={gt`Cancel download`}
            onPress={() => handleCancelDownload(state.downloadId, state.release)}
          />
        </>
      ) : null}

      {state.phase === "needs-permission" ? (
        <>
          <ListActionRow
            icon="gearshape"
            label={gt`Allow installing updates`}
            description={gt`Enable installing unknown apps for T3 Code in Android settings`}
            onPress={handleOpenPermissionSettings}
          />
          <ListActionRow
            icon="arrow.down.circle"
            label={gt`Install v${{ version: state.release.version }}`}
            description={gt`APK downloaded and ready to install`}
            onPress={() => applyDownloadedArtifact(state.release, state.artifact)}
          />
        </>
      ) : null}

      {state.phase === "ready" ? (
        <ListActionRow
          icon="checkmark.circle"
          label={gt`Install v${{ version: state.release.version }}`}
          description={gt`Tap to open the Android installer`}
          onPress={() => applyDownloadedArtifact(state.release, state.artifact)}
        />
      ) : null}

      {state.phase === "error" ? (
        <>
          <ListActionRow
            icon="exclamationmark.triangle"
            label={state.release ? gt`Retry download` : gt`Try again`}
            description={state.message}
            onPress={() => {
              if (state.release) {
                handleStartDownload(state.release);
              } else {
                handleCheckForUpdate();
              }
            }}
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
