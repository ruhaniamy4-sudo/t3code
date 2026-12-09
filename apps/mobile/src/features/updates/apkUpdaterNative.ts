import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface ApkDownloadProgressEvent {
  readonly downloadId: string;
  readonly bytesWritten: number;
  readonly totalBytes: number;
  readonly progress: number;
}

export interface NativeApkDownloadResult {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export type NativeApkInstallResult =
  | { readonly status: "launched" }
  | { readonly status: "needs-permission"; readonly message?: string | undefined }
  | {
      readonly status: "error";
      readonly code?: "unavailable" | "empty-artifact" | "installer-error" | undefined;
      readonly message?: string | undefined;
    };

export interface ApkUpdaterNativeBridge {
  getApkCacheDir(): string | null;
  canRequestPackageInstalls(): boolean;
  openUnknownAppSourcesSettings(): boolean;
  cancelDownload(downloadId: string): boolean;
  cleanupStaleApks(keepFilePath?: string | null): number;
  downloadApk(
    downloadId: string,
    url: string,
    fileName: string,
    expectedSha256?: string | null,
  ): Promise<NativeApkDownloadResult>;
  installApk(filePath: string): NativeApkInstallResult;
  addListener?(
    eventName: "onDownloadProgress",
    listener: (event: ApkDownloadProgressEvent) => void,
  ): { remove(): void };
}

let cachedNativeModule: ApkUpdaterNativeBridge | null | undefined;

export function getApkUpdaterNativeBridge(): ApkUpdaterNativeBridge | null {
  if (Platform.OS !== "android") return null;
  if (cachedNativeModule === undefined) {
    cachedNativeModule = requireOptionalNativeModule<ApkUpdaterNativeBridge>("T3ApkUpdater");
  }
  return cachedNativeModule;
}
