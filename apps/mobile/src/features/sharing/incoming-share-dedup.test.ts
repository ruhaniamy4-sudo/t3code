import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../lib/composerImageFit", () => ({
  fitComposerImage: vi.fn(async () => null),
}));

import { buildIncomingShareDraft } from "./incoming-share-model";

// Minimal 1x1 PNG base64
const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("incoming-share-model hardening (dedup, wildcard MIME, empty-payload guard)", () => {
  it("deduplicates duplicate content:// URIs and identical shared images within one share intent", async () => {
    const readBase64 = vi.fn(async () => PNG_1X1_BASE64);
    const removeOwnedFile = vi.fn();

    const draft = await buildIncomingShareDraft({
      id: "share-dedup-1",
      createdAt: "2026-12-09T00:00:00.000Z",
      payloads: [
        {
          shareType: "image",
          mimeType: "image/png",
          value: "content://com.android.providers.media.documents/document/image%3A10",
          originalName: "screen.png",
        },
        // Exact duplicate URI
        {
          shareType: "image",
          mimeType: "image/png",
          value: "content://com.android.providers.media.documents/document/image%3A10",
          originalName: "screen.png",
        },
        // Different URI, identical image bytes
        {
          shareType: "image",
          mimeType: "image/png",
          value: "content://com.android.providers.media.documents/document/image%3A11",
          originalName: "screen-copy.png",
        },
      ],
      resolvedPayloads: [],
      fileReader: { readBase64, removeOwnedFile },
    });

    expect(draft.attachments).toHaveLength(1);
    expect(draft.attachments[0]?.name).toBe("screen.png");
    expect(draft.attachments[0]?.sizeBytes).toBeGreaterThan(0);
  });

  it("sniffs real image MIME type when Android Share sends wildcard image/*", async () => {
    const draft = await buildIncomingShareDraft({
      id: "share-wildcard-1",
      createdAt: "2026-12-09T00:00:00.000Z",
      payloads: [
        {
          shareType: "image",
          mimeType: "image/*",
          value: "content://media/external/images/media/42",
          originalName: "screenshot",
        },
      ],
      resolvedPayloads: [],
      fileReader: {
        readBase64: async () => PNG_1X1_BASE64,
        removeOwnedFile: () => {},
      },
    });

    expect(draft.attachments).toHaveLength(1);
    expect(draft.attachments[0]?.mimeType).toBe("image/png");
    expect(draft.warnings).toHaveLength(0);
  });

  it("rejects empty (0-byte) shared images with a clear warning", async () => {
    const draft = await buildIncomingShareDraft({
      id: "share-empty-1",
      createdAt: "2026-12-09T00:00:00.000Z",
      payloads: [
        {
          shareType: "image",
          mimeType: "image/png",
          value: "content://media/external/images/media/99",
          originalName: "broken.png",
        },
      ],
      resolvedPayloads: [],
      fileReader: {
        readBase64: async () => "",
        removeOwnedFile: () => {},
      },
    });

    expect(draft.attachments).toHaveLength(0);
    expect(draft.warnings.length).toBeGreaterThan(0);
  });
});
