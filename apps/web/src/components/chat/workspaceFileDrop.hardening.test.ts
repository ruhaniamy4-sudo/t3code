import { describe, expect, it, vi } from "vite-plus/test";

import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "./composerAttachmentFiles";
import { makeWorkspaceFileDropHandlers, splitTransferredFiles } from "./workspaceFileDrop";

describe("web paste & OS drag-and-drop attachment ingest hardening", () => {
  it("falls back to dataTransfer.files when dataTransfer.items yields no entries", () => {
    const screenshot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "screenshot.png", {
      type: "image/png",
    });
    const result = splitTransferredFiles({
      files: [screenshot],
      items: [],
    });
    expect(result.files).toEqual([screenshot]);
    expect(result.folders).toEqual([]);
    expect(result.unreadyImages).toBe(0);
  });

  it("toggles drag feedback and dispatches dropped files on OS drag-and-drop", () => {
    const setDragActive = vi.fn();
    const addFiles = vi.fn();
    const addFolders = vi.fn();
    const handlers = makeWorkspaceFileDropHandlers({ setDragActive, addFiles, addFolders });
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "spec.pdf", {
      type: "application/pdf",
    });
    const container = { contains: () => false };
    const dataTransfer = {
      types: ["Files"],
      files: [pdf],
      items: [],
      dropEffect: "",
    };

    handlers.onDragEnter({
      dataTransfer,
      relatedTarget: null,
      currentTarget: container,
      preventDefault: vi.fn(),
    });
    expect(setDragActive).toHaveBeenLastCalledWith(true);

    handlers.onDrop({
      dataTransfer,
      relatedTarget: null,
      currentTarget: container,
      preventDefault: vi.fn(),
    });
    expect(setDragActive).toHaveBeenLastCalledWith(false);
    expect(addFiles).toHaveBeenCalledWith([pdf]);
    expect(addFolders).not.toHaveBeenCalled();
  });

  it("handles clipboard screenshot paste and normalizes generic image MIME types", () => {
    const clipboardShot = new File([new Uint8Array([1, 2, 3, 4])], "স্ক্রিনশট.png", {
      type: "application/octet-stream",
    });
    expect(classifyComposerAttachmentFile(clipboardShot)).toBe("image");
    const normalized = normalizeComposerImageFileMimeType(clipboardShot);
    expect(normalized.type).toBe("image/png");
    expect(
      shouldHandleComposerAttachmentPaste({
        files: [normalized],
        plainText: "",
      }),
    ).toBe(true);
  });
});
