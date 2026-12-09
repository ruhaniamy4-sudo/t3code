import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";
import {
  classifyAttachmentReadError,
  normalizeAttachmentUri,
  resolveAttachmentMimeType,
  validateAttachmentPayload,
} from "@t3tools/shared/attachmentValidation";
import {
  createAnnotatedDerivativeFileName,
  type MarkupRect,
  type NormalizedImageMarkupMetadata,
} from "@t3tools/shared/imageMarkup";

import { COMPOSER_ATTACHMENT_DIRECTORY } from "../../lib/composerAttachmentFiles";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
} from "../../lib/composerImages";
import { uuidv4 } from "../../lib/uuid";
import { normalizeRasterOutputMimeType } from "./markupFlattenHtml";

export interface SavedMarkupDerivative {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly metadata: NormalizedImageMarkupMetadata;
}

function safeStorageBasename(name: string): string {
  return name.replace(/[^\w. -]/g, "-") || "annotated-image.png";
}

/**
 * Reads an image from `file://`, `content://`, `data:`, or `http(s)://` as a `data:` URL
 * without mutating the source file.
 */
export async function readMarkupSourceAsDataUrl(input: {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string;
}): Promise<{ readonly dataUrl: string; readonly mimeType: string }> {
  const normalized = normalizeAttachmentUri(input.uri, { allowHttp: true });
  if (!normalized.ok) {
    throw new Error(normalized.reason);
  }
  if (normalized.scheme === "data") {
    return {
      dataUrl: normalized.uri,
      mimeType: resolveAttachmentMimeType({
        name: input.name,
        declaredMimeType: normalized.mimeType,
      }),
    };
  }
  const { File, Paths } = await import("expo-file-system");
  let tempDownload: InstanceType<typeof File> | null = null;
  try {
    let readableUri = normalized.uri;
    if (normalized.scheme === "http" || normalized.scheme === "https") {
      tempDownload = new File(Paths.cache, `t3-markup-src-${uuidv4()}.bin`);
      await File.downloadFileAsync(normalized.uri, tempDownload);
      readableUri = tempDownload.uri;
    }
    const file = new File(readableUri);
    const base64 = await file.base64();
    if (!base64 || base64.length === 0) {
      throw new Error(`'${input.name}' is empty (0 bytes) or could not be read.`);
    }
    const headerSample = Uint8Array.from(atob(base64.slice(0, 32)), (c) => c.charCodeAt(0));
    const resolvedMime = resolveAttachmentMimeType({
      name: input.name,
      declaredMimeType: input.mimeType ?? file.type,
      bytes: headerSample,
    });
    return {
      dataUrl: `data:${resolvedMime};base64,${base64}`,
      mimeType: resolvedMime,
    };
  } catch (error) {
    const classified = classifyAttachmentReadError(error, input.name);
    throw new Error(classified.message, { cause: error });
  } finally {
    try {
      if (tempDownload?.exists) tempDownload.delete();
    } catch {}
  }
}

/**
 * Fast non-destructive crop using `expo-image-manipulator` when no vector strokes are present.
 * Writes a brand-new owned derivative file and leaves the original file completely untouched.
 */
export async function cropOnlyImageDerivative(input: {
  readonly sourceUri: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly crop: MarkupRect;
  readonly metadata: NormalizedImageMarkupMetadata;
}): Promise<SavedMarkupDerivative> {
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  const { File } = await import("expo-file-system");
  const outputMime = normalizeRasterOutputMimeType(input.mimeType);
  const format =
    outputMime === "image/jpeg"
      ? SaveFormat.JPEG
      : outputMime === "image/webp"
        ? SaveFormat.WEBP
        : SaveFormat.PNG;
  const context = ImageManipulator.manipulate(input.sourceUri);
  try {
    context.crop({
      originX: Math.max(0, Math.round(input.crop.x)),
      originY: Math.max(0, Math.round(input.crop.y)),
      width: Math.max(1, Math.round(input.crop.width)),
      height: Math.max(1, Math.round(input.crop.height)),
    });
    const rendered = await context.renderAsync();
    try {
      const saved = await rendered.saveAsync({ format, compress: 0.92 });
      const derivativeName = createAnnotatedDerivativeFileName(input.originalName, outputMime);
      const persistedUri = await persistComposerAttachmentFile(
        saved.uri,
        derivativeName,
        PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      );
      try {
        const sizeBytes = new File(persistedUri).size;
        const validated = validateAttachmentPayload({
          kind: "image",
          name: derivativeName,
          mimeType: outputMime,
          sizeBytes,
          maxBytes: PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
        });
        if (!validated.ok) {
          throw new Error(validated.reason);
        }
        return {
          uri: persistedUri,
          name: validated.name,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          metadata: input.metadata,
        };
      } catch (error) {
        await removePersistedComposerAttachmentFile(persistedUri);
        throw error;
      } finally {
        try {
          const temp = new File(saved.uri);
          if (temp.exists && temp.uri !== input.sourceUri) temp.delete();
        } catch {}
      }
    } finally {
      rendered.release();
    }
  } finally {
    context.release();
  }
}

/**
 * Persists a rasterized annotated image base64 payload into a brand-new file inside
 * `t3-composer-attachments`, validating non-empty bytes and leaving the original untouched.
 */
export async function writeAnnotatedImageDerivative(input: {
  readonly base64: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly metadata: NormalizedImageMarkupMetadata;
}): Promise<SavedMarkupDerivative> {
  if (!input.base64 || input.base64.trim().length === 0) {
    throw new Error(`'${input.originalName}' produced an empty annotated image.`);
  }
  const outputMime = normalizeRasterOutputMimeType(input.mimeType);
  const derivativeName = createAnnotatedDerivativeFileName(input.originalName, outputMime);
  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.document, COMPOSER_ATTACHMENT_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  const destination = new File(
    directory,
    `${uuidv4()}-${safeStorageBasename(derivativeName).slice(-180)}`,
  );
  try {
    destination.create();
    await destination.write(input.base64, { encoding: "base64" });
    const sizeBytes = destination.size;
    const validated = validateAttachmentPayload({
      kind: "image",
      name: derivativeName,
      mimeType: outputMime,
      sizeBytes,
      maxBytes: PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
    });
    if (!validated.ok) {
      throw new Error(validated.reason);
    }
    return {
      uri: destination.uri,
      name: validated.name,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      metadata: input.metadata,
    };
  } catch (error) {
    try {
      if (destination.exists) destination.delete();
    } catch {}
    throw error;
  }
}
