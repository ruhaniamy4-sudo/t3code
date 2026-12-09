import { GENERIC_MIME_TYPES, imageMimeType, imageMimeTypeFromBytes } from "./image.ts";

export const DEFAULT_MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_FILE_ATTACHMENT_BYTES = 50 * 1024 * 1024;

export type NormalizedAttachmentUri =
  | {
      readonly ok: true;
      readonly scheme: "file" | "content" | "blob" | "http" | "https";
      readonly uri: string;
    }
  | {
      readonly ok: true;
      readonly scheme: "data";
      readonly uri: string;
      readonly mimeType: string;
      readonly isBase64: boolean;
      readonly estimatedBytes: number;
    }
  | { readonly ok: false; readonly reason: string };

export type AttachmentPayloadValidationResult =
  | {
      readonly ok: true;
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
    }
  | {
      readonly ok: false;
      readonly code: "empty" | "too-large" | "unsupported-mime" | "invalid-uri";
      readonly reason: string;
    };

export type AttachmentUploadAckValidationResult =
  | { readonly ok: true; readonly attachmentId: string }
  | { readonly ok: false; readonly retryable: boolean; readonly reason: string };

const EXTENSION_MIME_MAP = new Map<string, string>([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["heic", "image/heic"],
  ["heif", "image/heif"],
  ["svg", "image/svg+xml"],
  ["bmp", "image/bmp"],
  ["tif", "image/tiff"],
  ["tiff", "image/tiff"],
  ["pdf", "application/pdf"],
  ["txt", "text/plain"],
  ["md", "text/markdown"],
  ["json", "application/json"],
  ["csv", "text/csv"],
  ["mp4", "video/mp4"],
  ["mov", "video/quicktime"],
  ["webm", "video/webm"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["zip", "application/zip"],
]);

const SUPPORTED_PROVIDER_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

function startsWithBytes(bytes: Uint8Array, signature: ReadonlyArray<number>, offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

/** Sniffs real MIME type from file magic bytes (images, HEIC/HEIF, PDF, MP4, WebM, ZIP). */
export function sniffMimeTypeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return null;
  const standardImage = imageMimeTypeFromBytes(bytes);
  if (standardImage !== null) return standardImage;

  // BMP ("BM")
  if (startsWithBytes(bytes, [0x42, 0x4d])) return "image/bmp";
  // TIFF (II*\0 or MM\0*)
  if (
    startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return "image/tiff";
  }
  // PDF ("%PDF-")
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  // ISO BMFF (`....ftyp<brand>`) for HEIC/HEIF/MP4/MOV
  if (bytes.byteLength >= 12 && startsWithBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!).toLowerCase();
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx") {
      return "image/heic";
    }
    if (brand === "mif1" || brand === "msf1" || brand === "heif") {
      return "image/heif";
    }
    if (brand === "qt  ") return "video/quicktime";
    if (brand === "isom" || brand === "mp41" || brand === "mp42" || brand === "avc1") {
      return "video/mp4";
    }
  }
  // WebM / Matroska EBML header
  if (startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  // ZIP archive
  if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) return "application/zip";
  return null;
}

export function normalizeMimeTypeValue(mimeType: string | null | undefined): string {
  if (!mimeType) return "";
  return mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

export function inferMimeTypeFromFileName(name: string): string | null {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return null;
  const ext = trimmed.slice(dot + 1).toLowerCase();
  return EXTENSION_MIME_MAP.get(ext) ?? null;
}

/** Resolves real MIME type by magic bytes, then non-generic declared MIME, then file extension. */
export function resolveAttachmentMimeType(input: {
  readonly name: string;
  readonly declaredMimeType?: string | null | undefined;
  readonly bytes?: Uint8Array | null | undefined;
}): string {
  const sniffed =
    input.bytes && input.bytes.byteLength > 0 ? sniffMimeTypeFromBytes(input.bytes) : null;
  if (sniffed !== null) return sniffed;

  const declared = normalizeMimeTypeValue(input.declaredMimeType);
  if (declared && !GENERIC_MIME_TYPES.has(declared)) {
    return declared;
  }

  const fromImageHelper = imageMimeType({ name: input.name, mimeType: declared });
  if (fromImageHelper !== null) return fromImageHelper;

  const fromExt = inferMimeTypeFromFileName(input.name);
  if (fromExt !== null) return fromExt;

  return declared || "application/octet-stream";
}

/** Preserves readable Unicode filenames while stripping control chars and path separators. */
export function normalizeAttachmentDisplayName(
  name: string | null | undefined,
  fallback = "attachment",
): string {
  if (!name) return fallback;
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[/\\]+/g, "-")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 255) : fallback;
}

/** Estimates decoded byte length from a base64 payload without allocating a decoded buffer. */
export function estimateBase64DecodedByteLength(base64Payload: string): number {
  const compact = base64Payload.replace(/\s+/g, "");
  if (compact.length === 0) return 0;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(compact)) return 0;
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((compact.length * 3) / 4) - padding);
}

/**
 * Validates and normalizes `file://`, `content://`, `data:`, `blob:`, or `http(s)://` URIs.
 * Rejects empty URIs, unsafe schemes (`javascript:`, `vbscript:`), null bytes, path traversal,
 * and empty/malformed `data:` URLs.
 */
export function normalizeAttachmentUri(
  rawUri: string | null | undefined,
  options?: { readonly allowHttp?: boolean },
): NormalizedAttachmentUri {
  const uri = rawUri?.trim() ?? "";
  if (uri.length === 0) {
    return { ok: false, reason: "Attachment URI is empty." };
  }
  if (uri.includes("\0")) {
    return { ok: false, reason: "Attachment URI contains invalid characters." };
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(uri);
  const scheme = schemeMatch?.[1]?.toLowerCase();
  if (!scheme) {
    return { ok: false, reason: "Attachment URI must include a valid scheme." };
  }

  if (scheme === "data") {
    const commaIndex = uri.indexOf(",");
    if (commaIndex < 0) {
      return { ok: false, reason: "Data URI is malformed." };
    }
    const meta = uri.slice(5, commaIndex);
    const payload = uri.slice(commaIndex + 1);
    const parts = meta.split(";").map((part) => part.trim());
    const isBase64 = parts.some((part) => part.toLowerCase() === "base64");
    const rawMime =
      parts[0] && !parts[0].includes("=") && parts[0].toLowerCase() !== "base64"
        ? parts[0].toLowerCase()
        : "text/plain";
    let estimatedBytes = 0;
    if (isBase64) {
      estimatedBytes = estimateBase64DecodedByteLength(payload);
    } else {
      try {
        estimatedBytes = new TextEncoder().encode(decodeURIComponent(payload)).byteLength;
      } catch {
        return { ok: false, reason: "Data URI encoding is invalid." };
      }
    }
    if (estimatedBytes <= 0) {
      return { ok: false, reason: "Attachment data payload is empty (0 bytes)." };
    }
    return {
      ok: true,
      scheme: "data",
      uri,
      mimeType: rawMime,
      isBase64,
      estimatedBytes,
    };
  }

  if (scheme === "file") {
    try {
      const rawBody = uri.slice("file:".length);
      const rawDecoded = decodeURIComponent(rawBody);
      if (
        rawDecoded.includes("\0") ||
        rawDecoded.includes("\\") ||
        rawDecoded.split("/").includes("..")
      ) {
        return { ok: false, reason: "File URI contains disallowed path traversal." };
      }
      const parsed = new URL(uri);
      const decodedPath = decodeURIComponent(parsed.pathname);
      if (decodedPath.includes("\0") || decodedPath.split("/").includes("..")) {
        return { ok: false, reason: "File URI contains disallowed path traversal." };
      }
      if (!decodedPath || decodedPath === "/") {
        return { ok: false, reason: "File URI does not point to a file." };
      }
      return { ok: true, scheme: "file", uri: parsed.href };
    } catch {
      return { ok: false, reason: "File URI is malformed." };
    }
  }

  if (scheme === "content") {
    if (!/^content:\/\/[^/\s]+\/.+/.test(uri)) {
      return { ok: false, reason: "Android content URI is incomplete or malformed." };
    }
    return { ok: true, scheme: "content", uri };
  }

  if (scheme === "blob") {
    return { ok: true, scheme: "blob", uri };
  }

  if ((scheme === "http" || scheme === "https") && options?.allowHttp) {
    try {
      const parsed = new URL(uri);
      return { ok: true, scheme, uri: parsed.href };
    } catch {
      return { ok: false, reason: "URL is malformed." };
    }
  }

  return { ok: false, reason: `Unsupported attachment URI scheme '${scheme}:'.` };
}

/** Hard guard rejecting 0-byte / empty blobs, oversized files, and unsupported image types. */
export function validateAttachmentPayload(input: {
  readonly kind: "image" | "file";
  readonly name: string;
  readonly mimeType?: string | null | undefined;
  readonly sizeBytes: number | null | undefined;
  readonly bytes?: Uint8Array | null | undefined;
  readonly maxBytes?: number | undefined;
  readonly allowConvertibleImageMime?: boolean | undefined;
}): AttachmentPayloadValidationResult {
  const name = normalizeAttachmentDisplayName(
    input.name,
    input.kind === "image" ? "image" : "file",
  );
  const measuredBytes = input.bytes ? input.bytes.byteLength : input.sizeBytes;
  if (
    measuredBytes === null ||
    measuredBytes === undefined ||
    !Number.isFinite(measuredBytes) ||
    measuredBytes <= 0
  ) {
    return {
      ok: false,
      code: "empty",
      reason: `'${name}' is empty (0 bytes) or could not be read.`,
    };
  }

  const maxBytes =
    input.maxBytes ??
    (input.kind === "image"
      ? DEFAULT_MAX_IMAGE_ATTACHMENT_BYTES
      : DEFAULT_MAX_FILE_ATTACHMENT_BYTES);
  if (measuredBytes > maxBytes) {
    return {
      ok: false,
      code: "too-large",
      reason: `'${name}' exceeds the attachment size limit.`,
    };
  }

  const mimeType = resolveAttachmentMimeType({
    name,
    declaredMimeType: input.mimeType,
    bytes: input.bytes,
  });

  if (input.kind === "image") {
    const convertible =
      input.allowConvertibleImageMime === true &&
      (mimeType === "image/heic" || mimeType === "image/heif");
    if (!SUPPORTED_PROVIDER_IMAGE_MIMES.has(mimeType) && !convertible) {
      return {
        ok: false,
        code: "unsupported-mime",
        reason: `'${name}' has unsupported image type '${mimeType}'.`,
      };
    }
  }

  return {
    ok: true,
    name,
    mimeType,
    sizeBytes: Math.trunc(measuredBytes),
  };
}

/** Verifies an HTTP upload response truly acknowledged the upload with a non-empty attachment ID. */
export function validateUploadAcknowledgment(input: {
  readonly status: number;
  readonly attachmentId: string | null | undefined;
  readonly responseText?: string | null | undefined;
}): AttachmentUploadAckValidationResult {
  if (input.status < 200 || input.status >= 300) {
    const retryable =
      input.status === 0 || input.status === 408 || input.status === 429 || input.status >= 500;
    return {
      ok: false,
      retryable,
      reason: `Upload was rejected by the server (HTTP ${input.status}).`,
    };
  }
  const attachmentId = input.attachmentId?.trim() ?? "";
  if (attachmentId.length === 0) {
    return {
      ok: false,
      retryable: true,
      reason: "Server did not return an attachment upload acknowledgment ID.",
    };
  }
  const trimmedBody = input.responseText?.trim() ?? "";
  if (trimmedBody.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmedBody) as Record<string, unknown>;
      if (parsed.ok === false || typeof parsed.error === "string") {
        return {
          ok: false,
          retryable: true,
          reason:
            typeof parsed.error === "string" && parsed.error.trim().length > 0
              ? parsed.error.trim()
              : "Server reported an upload persistence failure.",
        };
      }
    } catch {
      // Non-JSON or truncated body is ignored when HTTP 2xx + valid minted attachmentId succeeded.
    }
  }
  return { ok: true, attachmentId };
}

/** Classifies permission/missing-file errors from Android content providers or local filesystems. */
export function classifyAttachmentReadError(
  error: unknown,
  name: string,
): {
  readonly code: "permission-expired" | "not-found" | "empty" | "unknown";
  readonly retryable: boolean;
  readonly message: string;
} {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const lower = raw.toLowerCase();
  if (
    lower.includes("securityexception") ||
    lower.includes("permission denial") ||
    lower.includes("eacces") ||
    lower.includes("eperm") ||
    lower.includes("permission")
  ) {
    return {
      code: "permission-expired",
      retryable: false,
      message: `Access permission for '${name}' expired. Select or share the file again.`,
    };
  }
  if (
    lower.includes("enoent") ||
    lower.includes("filenotfound") ||
    lower.includes("no such file") ||
    lower.includes("not found")
  ) {
    return {
      code: "not-found",
      retryable: false,
      message: `'${name}' is no longer available on this device. Attach it again.`,
    };
  }
  if (lower.includes("0 bytes") || lower.includes("empty")) {
    return {
      code: "empty",
      retryable: false,
      message: `'${name}' is empty (0 bytes) or could not be read.`,
    };
  }
  return {
    code: "unknown",
    retryable: true,
    message: raw.trim() || `Could not read '${name}'. Retry or attach it again.`,
  };
}

/** Synchronous deterministic 64-bit-ish content fingerprint (cyrb53) for attachment deduplication. */
export function computeAttachmentContentFingerprint(bytes: Uint8Array): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const byte = bytes[i]!;
    h1 = Math.imul(h1 ^ byte, 2654435761);
    h2 = Math.imul(h2 ^ byte, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${bytes.byteLength}:${h2 >>> 0}:${h1 >>> 0}`;
}

export interface DeduplicableAttachment {
  readonly id?: string;
  readonly uri?: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly contentFingerprint?: string;
}

export function attachmentDeduplicationKey(item: DeduplicableAttachment): string {
  if (item.contentFingerprint) {
    return `fp:${item.contentFingerprint}`;
  }
  if (item.uri) {
    return `uri:${item.uri}`;
  }
  return `meta:${normalizeMimeTypeValue(item.mimeType)}\u0000${item.sizeBytes}\u0000${item.name}`;
}

/** Drops duplicates within a batch and against already-staged attachments. */
export function dedupeAttachmentsForIngest<T extends DeduplicableAttachment>(
  incoming: ReadonlyArray<T>,
  existing: ReadonlyArray<DeduplicableAttachment> = [],
): {
  readonly accepted: ReadonlyArray<T>;
  readonly duplicateCount: number;
} {
  const seen = new Set<string>(existing.map(attachmentDeduplicationKey));
  const accepted: T[] = [];
  let duplicateCount = 0;
  for (const item of incoming) {
    const key = attachmentDeduplicationKey(item);
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    accepted.push(item);
  }
  return { accepted, duplicateCount };
}

/** Ensures a turn send payload never submits duplicate uploaded attachment IDs. */
export function dedupeAttachmentsForSend<T extends { readonly id: string }>(
  attachments: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const attachment of attachments) {
    if (seen.has(attachment.id)) continue;
    seen.add(attachment.id);
    unique.push(attachment);
  }
  return unique;
}

export function createAttachmentIdempotencyKey(input: {
  readonly environmentId: string;
  readonly attachmentId: string;
  readonly contentFingerprint?: string;
}): string {
  return input.contentFingerprint
    ? `${input.environmentId}:${input.attachmentId}:${input.contentFingerprint}`
    : `${input.environmentId}:${input.attachmentId}`;
}
