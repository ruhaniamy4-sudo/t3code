import { describe, expect, it } from "vite-plus/test";

import {
  applyCropHandleDrag,
  buildArrowGeometry,
  buildPenSvgPath,
  canRedoMarkup,
  canUndoMarkup,
  clampCropRect,
  clampPanOffset,
  clearMarkup,
  commitMarkupMark,
  computeFittedImageFrame,
  createAnnotatedDerivativeFileName,
  createInitialImageMarkupState,
  exportNormalizedMarkupMetadata,
  hitTestMarkupMark,
  IMAGE_MARKUP_PRIMARY_BLUE,
  imageToScreenPoint,
  isMarkupDirty,
  mapOrientedPointToSource,
  normalizeRect,
  orientedImageSize,
  redoMarkup,
  removeMarkupMark,
  screenToImagePoint,
  setMarkupCrop,
  transformMarksForCrop,
  undoMarkup,
  type MarkupViewportTransform,
} from "./imageMarkup.ts";

describe("imageMarkup geometry and coordinate mapping", () => {
  it("maps screen-to-image and image-to-screen accurately with letterboxing and pillarboxing", () => {
    // 1600x800 landscape image inside 400x400 square container -> fitted to 400x200 at top=100
    const landscapeTransform: MarkupViewportTransform = {
      container: { width: 400, height: 400 },
      image: { width: 1600, height: 800 },
      zoom: 1,
      panX: 0,
      panY: 0,
    };
    const frame = computeFittedImageFrame(landscapeTransform.container, landscapeTransform.image);
    expect(frame.left).toBe(0);
    expect(frame.top).toBe(100);
    expect(frame.width).toBe(400);
    expect(frame.height).toBe(200);
    expect(frame.scale).toBe(0.25);

    expect(screenToImagePoint({ x: 0, y: 100 }, landscapeTransform)).toEqual({ x: 0, y: 0 });
    expect(screenToImagePoint({ x: 200, y: 200 }, landscapeTransform)).toEqual({ x: 800, y: 400 });
    expect(screenToImagePoint({ x: 400, y: 300 }, landscapeTransform)).toEqual({ x: 1600, y: 800 });
    // Points in the letterbox clamp to image bounds by default
    expect(screenToImagePoint({ x: 200, y: 20 }, landscapeTransform)).toEqual({ x: 800, y: 0 });

    // Portrait 600x1200 inside 600x600 container -> fitted to 300x600 at left=150
    const portraitTransform: MarkupViewportTransform = {
      container: { width: 600, height: 600 },
      image: { width: 600, height: 1200 },
      zoom: 1,
      panX: 0,
      panY: 0,
    };
    expect(screenToImagePoint({ x: 150, y: 0 }, portraitTransform)).toEqual({ x: 0, y: 0 });
    expect(screenToImagePoint({ x: 300, y: 300 }, portraitTransform)).toEqual({ x: 300, y: 600 });
    expect(screenToImagePoint({ x: 450, y: 600 }, portraitTransform)).toEqual({ x: 600, y: 1200 });
  });

  it("maintains exact round-trip mapping across zoom levels and pan offsets", () => {
    const transform: MarkupViewportTransform = {
      container: { width: 500, height: 400 },
      image: { width: 2000, height: 1200 },
      zoom: 3,
      panX: -120,
      panY: 85,
    };
    const samplePoints = [
      { x: 125, y: 240 },
      { x: 1000, y: 600 },
      { x: 1842.5, y: 1011.2 },
    ];
    for (const imagePoint of samplePoints) {
      const screen = imageToScreenPoint(imagePoint, transform);
      const back = screenToImagePoint(screen, transform, { clamp: false });
      expect(Math.abs(back.x - imagePoint.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(back.y - imagePoint.y)).toBeLessThanOrEqual(0.5);
    }
  });

  it("clamps pan offsets cleanly at 1x and zoomed states", () => {
    expect(
      clampPanOffset({
        container: { width: 400, height: 400 },
        image: { width: 800, height: 800 },
        zoom: 1,
        panX: 500,
        panY: -500,
      }),
    ).toEqual({ panX: 0, panY: 0 });

    const zoomed = clampPanOffset({
      container: { width: 400, height: 400 },
      image: { width: 800, height: 800 },
      zoom: 2,
      panX: 999,
      panY: -999,
    });
    expect(zoomed).toEqual({ panX: 200, panY: -200 });
  });

  it("handles 90/180/270 orientation sizing and source pixel mapping", () => {
    const raw = { width: 1000, height: 600 };
    expect(orientedImageSize(raw, 90)).toEqual({ width: 600, height: 1000 });
    expect(orientedImageSize(raw, 180)).toEqual({ width: 1000, height: 600 });
    expect(orientedImageSize(raw, 270)).toEqual({ width: 600, height: 1000 });

    expect(mapOrientedPointToSource({ x: 100, y: 200 }, raw, 0)).toEqual({ x: 100, y: 200 });
    expect(mapOrientedPointToSource({ x: 100, y: 200 }, raw, 90)).toEqual({ x: 200, y: 500 });
    expect(mapOrientedPointToSource({ x: 100, y: 200 }, raw, 180)).toEqual({ x: 900, y: 400 });
    expect(mapOrientedPointToSource({ x: 100, y: 200 }, raw, 270)).toEqual({ x: 800, y: 100 });
  });
});

describe("imageMarkup tools, crop, undo/redo, clear, and immutability", () => {
  it("normalizes rectangles regardless of drag direction and clamps to bounds", () => {
    expect(
      normalizeRect({ x: 300, y: 250 }, { x: 100, y: 50 }, { width: 400, height: 400 }),
    ).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 200,
    });
    expect(
      normalizeRect({ x: -20, y: -10 }, { x: 500, y: 450 }, { width: 400, height: 300 }),
    ).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
  });

  it("clamps crop boxes and drags all handles safely within image bounds", () => {
    const image = { width: 1000, height: 800 };
    const initial = clampCropRect({ x: 100, y: 100, width: 400, height: 300 }, image);
    expect(initial).toEqual({ x: 100, y: 100, width: 400, height: 300 });

    const moved = applyCropHandleDrag(initial, "move", { x: 800, y: 800 }, image);
    expect(moved).toEqual({ x: 600, y: 500, width: 400, height: 300 });

    const resizedNW = applyCropHandleDrag(initial, "nw", { x: 390, y: 290 }, image, 32);
    expect(resizedNW.width).toBeGreaterThanOrEqual(32);
    expect(resizedNW.height).toBeGreaterThanOrEqual(32);

    const resizedSE = applyCropHandleDrag(initial, "se", { x: 2000, y: 2000 }, image);
    expect(resizedSE).toEqual({ x: 100, y: 100, width: 900, height: 700 });
  });

  it("builds pen paths, arrow paths, and hit-tests all mark types", () => {
    const penPath = buildPenSvgPath([
      { x: 10, y: 10 },
      { x: 30, y: 20 },
      { x: 50, y: 40 },
    ]);
    expect(penPath).toContain("M 10 10");
    expect(penPath).toContain("Q ");

    expect(
      buildArrowGeometry({ x: 10, y: 10 }, { x: 11, y: 10 }, 4, { width: 100, height: 100 }),
    ).toBeNull();
    const arrow = buildArrowGeometry({ x: 10, y: 10 }, { x: 200, y: 10 }, 4, {
      width: 100,
      height: 100,
    });
    expect(arrow).not.toBeNull();
    expect(arrow!.tip.x).toBe(100);

    let state = createInitialImageMarkupState({ width: 500, height: 500 });
    state = commitMarkupMark(state, {
      kind: "rect",
      color: "#ef4444",
      width: 4,
      rect: { x: 50, y: 50, width: 100, height: 100 },
    });
    state = commitMarkupMark(state, {
      kind: "arrow",
      color: IMAGE_MARKUP_PRIMARY_BLUE,
      width: 4,
      from: { x: 200, y: 200 },
      to: { x: 300, y: 200 },
    });
    expect(hitTestMarkupMark(state.marks, { x: 50, y: 100 })?.kind).toBe("rect");
    expect(hitTestMarkupMark(state.marks, { x: 250, y: 202 })?.kind).toBe("arrow");
    expect(hitTestMarkupMark(state.marks, { x: 100, y: 100 })).toBeNull(); // interior of rect
  });

  it("supports immutable undo, redo, clear (undoable), and cancel without mutating original state", () => {
    const initial = createInitialImageMarkupState({ width: 800, height: 600 });
    expect(isMarkupDirty(initial)).toBe(false);
    expect(canUndoMarkup(initial)).toBe(false);
    expect(canRedoMarkup(initial)).toBe(false);

    const s1 = commitMarkupMark(initial, {
      kind: "pen",
      color: "#ef4444",
      width: 4,
      points: [
        { x: 10, y: 20 },
        { x: 80, y: 90 },
      ],
    });
    const s2 = commitMarkupMark(s1, {
      kind: "text",
      color: "#ffffff",
      outline: "rgba(0,0,0,0.68)",
      size: 20,
      x: 120,
      y: 140,
      text: "Check here",
      bounds: { x: 120, y: 120, width: 100, height: 24 },
    });
    const s3 = setMarkupCrop(s2, { x: 50, y: 50, width: 400, height: 300 });

    // Original initial snapshot remains untouched (cancel immutability)
    expect(initial.marks).toHaveLength(0);
    expect(initial.crop).toBeNull();

    expect(s3.marks).toHaveLength(2);
    expect(s3.crop).toEqual({ x: 50, y: 50, width: 400, height: 300 });
    expect(isMarkupDirty(s3)).toBe(true);

    // Clear pushes to undo stack so Clear itself is undoable
    const cleared = clearMarkup(s3);
    expect(cleared.marks).toHaveLength(0);
    expect(cleared.crop).toBeNull();
    expect(isMarkupDirty(cleared)).toBe(false);
    expect(canUndoMarkup(cleared)).toBe(true);

    const afterUndoClear = undoMarkup(cleared);
    expect(afterUndoClear.marks).toHaveLength(2);
    expect(afterUndoClear.crop).toEqual({ x: 50, y: 50, width: 400, height: 300 });
    expect(canRedoMarkup(afterUndoClear)).toBe(true);

    const afterRedoClear = redoMarkup(afterUndoClear);
    expect(afterRedoClear.marks).toHaveLength(0);
    expect(afterRedoClear.crop).toBeNull();

    // Remove a single mark and undo/redo
    const removed = removeMarkupMark(s2, s2.marks[0]!.id);
    expect(removed.marks).toHaveLength(1);
    expect(undoMarkup(removed).marks).toHaveLength(2);
  });

  it("shifts marks into cropped coordinates and exports normalized metadata + derivative names", () => {
    let state = createInitialImageMarkupState({ width: 1000, height: 500 });
    state = commitMarkupMark(state, {
      kind: "rect",
      color: "#22c55e",
      width: 4,
      rect: { x: 250, y: 150, width: 200, height: 100 },
    });
    state = setMarkupCrop(state, { x: 200, y: 100, width: 500, height: 250 });

    const shifted = transformMarksForCrop(state.marks, state.crop);
    expect(shifted[0]?.kind === "rect" && shifted[0].rect).toEqual({
      x: 50,
      y: 50,
      width: 200,
      height: 100,
    });

    const meta = exportNormalizedMarkupMetadata(state, "screenshot.png");
    expect(meta.version).toBe(1);
    expect(meta.outputSize).toEqual({ width: 500, height: 250 });
    expect(meta.crop).toEqual({ x: 0.2, y: 0.2, width: 0.5, height: 0.5 });
    expect(meta.annotations[0]?.bounds).toEqual({ x: 0.1, y: 0.2, width: 0.4, height: 0.4 });

    expect(createAnnotatedDerivativeFileName("capture.png", "image/png")).toBe(
      "capture-annotated.png",
    );
    expect(createAnnotatedDerivativeFileName("capture-annotated.png", "image/jpeg")).toBe(
      "capture-annotated.jpg",
    );
    expect(createAnnotatedDerivativeFileName("ছবি-স্ক্রিনশট.webp", "image/webp")).toBe(
      "ছবি-স্ক্রিনশট-annotated.webp",
    );
  });
});
