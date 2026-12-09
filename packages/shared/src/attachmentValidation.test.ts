import { describe, expect, it } from "vite-plus/test";

import {
  classifyAttachmentReadError,
  computeAttachmentContentFingerprint,
  createAttachmentIdempotencyKey,
  dedupeAttachmentsForIngest,
  dedupeAttachmentsForSend,
  normalizeAttachmentDisplayName,
  normalizeAttachmentUri,
  resolveAttachmentMimeType,
  sniffMimeTypeFromBytes,
  validateAttachmentPayload,
  validateUploadAcknowledgment,
} from "./attachmentValidation.ts";

describe("attachmentValidation MIME sniffing & URI normalization", () => {
  it("sniffs real MIME types from magic bytes and overrides generic MIME headers", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const heicBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    ]);

    expect(sniffMimeTypeFromBytes(pngBytes)).toBe("image/png");
    expect(sniffMimeTypeFromBytes(jpgBytes)).toBe("image/jpeg");
    expect(sniffMimeTypeFromBytes(pdfBytes)).toBe("application/pdf");
    expect(sniffMimeTypeFromBytes(heicBytes)).toBe("image/heic");

    expect(
      resolveAttachmentMimeType({
        name: "photo.bin",
        declaredMimeType: "application/octet-stream",
        bytes: jpgBytes,
      }),
    ).toBe("image/jpeg");

    expect(
      resolveAttachmentMimeType({
        name: "image.png",
        declaredMimeType: "image/png; charset=binary",
      }),
    ).toBe("image/png");

    expect(
      resolveAttachmentMimeType({
        name: "report.pdf",
        declaredMimeType: "",
      }),
    ).toBe("application/pdf");
  });

  it("normalizes content://, file://, data:, and rejects unsafe or empty URIs", () => {
    expect(
      normalizeAttachmentUri("content://com.android.providers.media.documents/document/image%3A42"),
    ).toEqual({
      ok: true,
      scheme: "content",
      uri: "content://com.android.providers.media.documents/document/image%3A42",
    });

    expect(normalizeAttachmentUri("file:///data/user/0/app/cache/photo.png")).toEqual({
      ok: true,
      scheme: "file",
      uri: "file:///data/user/0/app/cache/photo.png",
    });

    const dataResult = normalizeAttachmentUri("data:image/png;base64,iVBORw0KGgo=");
    expect(dataResult.ok).toBe(true);
    if (dataResult.ok && dataResult.scheme === "data") {
      expect(dataResult.mimeType).toBe("image/png");
      expect(dataResult.estimatedBytes).toBeGreaterThan(0);
    }

    // Empty / 0-byte data URI rejected loudly
    expect(normalizeAttachmentUri("data:image/png;base64,").ok).toBe(false);
    // Path traversal rejected
    expect(normalizeAttachmentUri("file:///tmp/../etc/passwd").ok).toBe(false);
    // Unsafe schemes rejected
    expect(normalizeAttachmentUri("javascript:alert(1)").ok).toBe(false);
    // Malformed content URI rejected
    expect(normalizeAttachmentUri("content://").ok).toBe(false);
    // Empty URI rejected
    expect(normalizeAttachmentUri("   ").ok).toBe(false);
  });

  it("preserves Unicode filenames while removing path separators and control characters", () => {
    expect(normalizeAttachmentDisplayName("স্ক্রিনশট ২০২৬.png")).toBe("স্ক্রিনশট ২০২৬.png");
    expect(normalizeAttachmentDisplayName("foo/bar\\baz\u0000.jpg")).toBe("foo-bar-baz.jpg");
    expect(normalizeAttachmentDisplayName("   ", "image")).toBe("image");
  });
});

describe("attachmentValidation empty-payload guard, upload ack, errors, and dedup", () => {
  it("rejects 0-byte / empty blobs, oversize files, and unsupported image MIME types", () => {
    expect(
      validateAttachmentPayload({
        kind: "image",
        name: "empty.png",
        mimeType: "image/png",
        sizeBytes: 0,
      }),
    ).toMatchObject({ ok: false, code: "empty" });

    expect(
      validateAttachmentPayload({
        kind: "file",
        name: "zero.pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        bytes: new Uint8Array(0),
      }),
    ).toMatchObject({ ok: false, code: "empty" });

    expect(
      validateAttachmentPayload({
        kind: "image",
        name: "huge.png",
        mimeType: "image/png",
        sizeBytes: 11 * 1024 * 1024,
      }),
    ).toMatchObject({ ok: false, code: "too-large" });

    expect(
      validateAttachmentPayload({
        kind: "image",
        name: "raw.bmp",
        mimeType: "image/bmp",
        sizeBytes: 1200,
      }),
    ).toMatchObject({ ok: false, code: "unsupported-mime" });

    expect(
      validateAttachmentPayload({
        kind: "image",
        name: "photo.heic",
        mimeType: "image/heic",
        sizeBytes: 1200,
        allowConvertibleImageMime: true,
      }),
    ).toMatchObject({ ok: true, mimeType: "image/heic", sizeBytes: 1200 });
  });

  it("validates HTTP upload acknowledgment and retryability", () => {
    expect(
      validateUploadAcknowledgment({
        status: 200,
        attachmentId: "att_123",
        responseText: JSON.stringify({ ok: true }),
      }),
    ).toEqual({ ok: true, attachmentId: "att_123" });

    expect(
      validateUploadAcknowledgment({
        status: 200,
        attachmentId: "   ",
      }),
    ).toMatchObject({ ok: false, retryable: true });

    expect(
      validateUploadAcknowledgment({
        status: 200,
        attachmentId: "att_123",
        responseText: JSON.stringify({ ok: false, error: "Disk full" }),
      }),
    ).toMatchObject({ ok: false, retryable: true, reason: "Disk full" });

    expect(
      validateUploadAcknowledgment({
        status: 503,
        attachmentId: "att_123",
      }),
    ).toMatchObject({ ok: false, retryable: true });

    expect(
      validateUploadAcknowledgment({
        status: 413,
        attachmentId: "att_123",
      }),
    ).toMatchObject({ ok: false, retryable: false });
  });

  it("classifies expired permissions and missing local files into actionable errors", () => {
    expect(
      classifyAttachmentReadError(
        new Error("java.lang.SecurityException: Permission Denial"),
        "shot.png",
      ),
    ).toMatchObject({ code: "permission-expired", retryable: false });

    expect(classifyAttachmentReadError(new Error("ENOENT: no such file"), "doc.pdf")).toMatchObject(
      {
        code: "not-found",
        retryable: false,
      },
    );
  });

  it("deduplicates ingest batches and send payloads by fingerprint, URI, and attachment ID", () => {
    const aBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const bBytes = new Uint8Array([9, 8, 7, 6, 5]);
    const fpA = computeAttachmentContentFingerprint(aBytes);
    const fpB = computeAttachmentContentFingerprint(bBytes);
    expect(fpA).not.toBe(fpB);

    const ingest = dedupeAttachmentsForIngest(
      [
        { name: "a.png", mimeType: "image/png", sizeBytes: 5, contentFingerprint: fpA },
        { name: "a-copy.png", mimeType: "image/png", sizeBytes: 5, contentFingerprint: fpA },
        { name: "b.png", mimeType: "image/png", sizeBytes: 5, contentFingerprint: fpB },
      ],
      [{ name: "existing.png", mimeType: "image/png", sizeBytes: 5, contentFingerprint: fpB }],
    );
    expect(ingest.accepted).toHaveLength(1);
    expect(ingest.accepted[0]?.name).toBe("a.png");
    expect(ingest.duplicateCount).toBe(2);

    const sendDeduped = dedupeAttachmentsForSend([
      { id: "att-1", name: "a.png" },
      { id: "att-1", name: "a.png" },
      { id: "att-2", name: "b.png" },
    ]);
    expect(sendDeduped.map((a) => a.id)).toEqual(["att-1", "att-2"]);

    expect(
      createAttachmentIdempotencyKey({
        environmentId: "env-1",
        attachmentId: "att-1",
        contentFingerprint: fpA,
      }),
    ).toBe(`env-1:att-1:${fpA}`);
  });
});
