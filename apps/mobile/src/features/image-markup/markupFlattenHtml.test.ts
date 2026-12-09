import { describe, expect, it } from "vite-plus/test";
import {
  commitMarkupMark,
  createInitialImageMarkupState,
  setMarkupCrop,
} from "@t3tools/shared/imageMarkup";

import {
  buildMarkupRasterizerHtml,
  buildMarkupRasterizerPayload,
  normalizeRasterOutputMimeType,
} from "./markupFlattenHtml";

describe("markupFlattenHtml", () => {
  it("normalizes output MIME types to lossless/browser-supported raster formats", () => {
    expect(normalizeRasterOutputMimeType("image/jpeg")).toBe("image/jpeg");
    expect(normalizeRasterOutputMimeType("image/webp; charset=binary")).toBe("image/webp");
    expect(normalizeRasterOutputMimeType("image/gif")).toBe("image/png");
    expect(normalizeRasterOutputMimeType("application/octet-stream")).toBe("image/png");
  });

  it("shifts pen, arrow, rect, and text marks into cropped coordinate space", () => {
    let state = createInitialImageMarkupState({ width: 1000, height: 800 });
    state = commitMarkupMark(state, {
      kind: "pen",
      color: "#ef4444",
      width: 4,
      points: [
        { x: 250, y: 150 },
        { x: 350, y: 250 },
      ],
    });
    state = commitMarkupMark(state, {
      kind: "arrow",
      color: "#3b82f6",
      width: 4,
      from: { x: 220, y: 120 },
      to: { x: 420, y: 320 },
    });
    state = commitMarkupMark(state, {
      kind: "rect",
      color: "#22c55e",
      width: 4,
      rect: { x: 300, y: 200, width: 100, height: 80 },
    });
    state = commitMarkupMark(state, {
      kind: "text",
      color: "#ffffff",
      outline: "rgba(0,0,0,0.68)",
      size: 20,
      x: 260,
      y: 180,
      text: "Fix <tag>",
      bounds: { x: 260, y: 160, width: 80, height: 24 },
    });
    state = setMarkupCrop(state, { x: 200, y: 100, width: 500, height: 400 });

    const payload = buildMarkupRasterizerPayload({
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      sourceSize: state.imageSize,
      marks: state.marks,
      crop: state.crop,
      mimeType: "image/png",
    });

    expect(payload.crop).toEqual({ x: 200, y: 100, width: 500, height: 400 });
    expect(payload.marks).toHaveLength(4);
    expect(payload.marks[2]).toMatchObject({
      kind: "rect",
      x: 100,
      y: 100,
      rectWidth: 100,
      rectHeight: 80,
    });
    expect(payload.marks[3]).toMatchObject({
      kind: "text",
      x: 60,
      y: 80,
      text: "Fix <tag>",
    });

    const html = buildMarkupRasterizerHtml(payload);
    expect(html).toContain("canvas.toDataURL");
    expect(html).toContain("\\u003ctag>");
    expect(html).not.toContain("Fix <tag>");
  });
});
