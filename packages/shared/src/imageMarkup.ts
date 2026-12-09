export type ImageMarkupTool = "pen" | "arrow" | "rect" | "text" | "crop" | "pan";

export type ImageOrientation = 0 | 90 | 180 | 270;

export type CropHandle = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

export interface MarkupPoint {
  readonly x: number;
  readonly y: number;
}

export interface MarkupSize {
  readonly width: number;
  readonly height: number;
}

export interface MarkupRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MarkupViewportTransform {
  readonly container: MarkupSize;
  readonly image: MarkupSize;
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
  readonly orientation?: ImageOrientation;
}

export interface FittedImageFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly orientedImage: MarkupSize;
}

export interface PenMarkupItem {
  readonly kind: "pen";
  readonly id: number;
  readonly color: string;
  readonly width: number;
  readonly points: ReadonlyArray<MarkupPoint>;
  readonly bounds: MarkupRect;
}

export interface ArrowMarkupItem {
  readonly kind: "arrow";
  readonly id: number;
  readonly color: string;
  readonly width: number;
  readonly from: MarkupPoint;
  readonly to: MarkupPoint;
}

export interface RectMarkupItem {
  readonly kind: "rect";
  readonly id: number;
  readonly color: string;
  readonly width: number;
  readonly rect: MarkupRect;
}

export interface TextMarkupItem {
  readonly kind: "text";
  readonly id: number;
  readonly color: string;
  readonly outline: string;
  readonly size: number;
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly bounds: MarkupRect;
}

export type MarkupItem = PenMarkupItem | ArrowMarkupItem | RectMarkupItem | TextMarkupItem;

export type MarkupItemInput =
  | Omit<PenMarkupItem, "id" | "bounds">
  | Omit<ArrowMarkupItem, "id">
  | Omit<RectMarkupItem, "id">
  | Omit<TextMarkupItem, "id">;

export interface ImageMarkupSnapshot {
  readonly marks: ReadonlyArray<MarkupItem>;
  readonly crop: MarkupRect | null;
}

export interface ImageMarkupState {
  readonly imageSize: MarkupSize;
  readonly tool: ImageMarkupTool;
  readonly color: string;
  readonly strokeWidth: number;
  readonly marks: ReadonlyArray<MarkupItem>;
  readonly crop: MarkupRect | null;
  readonly past: ReadonlyArray<ImageMarkupSnapshot>;
  readonly future: ReadonlyArray<ImageMarkupSnapshot>;
  readonly nextId: number;
}

export interface NormalizedMarkupRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NormalizedMarkupAnnotation {
  readonly kind: MarkupItem["kind"];
  readonly color: string;
  readonly bounds: NormalizedMarkupRect;
  readonly text?: string;
}

export interface NormalizedImageMarkupMetadata {
  readonly version: 1;
  readonly sourceSize: MarkupSize;
  readonly outputSize: MarkupSize;
  readonly crop: NormalizedMarkupRect | null;
  readonly annotations: ReadonlyArray<NormalizedMarkupAnnotation>;
  readonly originalName?: string;
}

export const IMAGE_MARKUP_MIN_ZOOM = 1;
export const IMAGE_MARKUP_MAX_ZOOM = 6;
export const IMAGE_MARKUP_DEFAULT_MIN_CROP_PX = 16;
export const IMAGE_MARKUP_PRIMARY_BLUE = "#3b82f6";

export const IMAGE_MARKUP_PALETTE = [
  { id: "blue", value: IMAGE_MARKUP_PRIMARY_BLUE, label: "Blue" },
  { id: "red", value: "#ef4444", label: "Red" },
  { id: "amber", value: "#f59e0b", label: "Amber" },
  { id: "green", value: "#22c55e", label: "Green" },
  { id: "white", value: "#ffffff", label: "White" },
  { id: "black", value: "#000000", label: "Black" },
] as const;

const roundTenth = (value: number): number => Math.round(value * 10) / 10;

const clampNumber = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function orientedImageSize(size: MarkupSize, orientation: ImageOrientation = 0): MarkupSize {
  if (orientation === 90 || orientation === 270) {
    return { width: size.height, height: size.width };
  }
  return { width: size.width, height: size.height };
}

export function computeFittedImageFrame(
  container: MarkupSize,
  image: MarkupSize,
  orientation: ImageOrientation = 0,
): FittedImageFrame {
  const oriented = orientedImageSize(image, orientation);
  if (
    container.width <= 0 ||
    container.height <= 0 ||
    oriented.width <= 0 ||
    oriented.height <= 0
  ) {
    return {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      scale: 1,
      orientedImage: oriented,
    };
  }
  const scale = Math.min(container.width / oriented.width, container.height / oriented.height);
  const width = oriented.width * scale;
  const height = oriented.height * scale;
  const left = (container.width - width) / 2;
  const top = (container.height - height) / 2;
  return { left, top, width, height, scale, orientedImage: oriented };
}

export function clampMarkupZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return IMAGE_MARKUP_MIN_ZOOM;
  return clampNumber(zoom, IMAGE_MARKUP_MIN_ZOOM, IMAGE_MARKUP_MAX_ZOOM);
}

export function clampPanOffset(transform: MarkupViewportTransform): {
  readonly panX: number;
  readonly panY: number;
} {
  const zoom = clampMarkupZoom(transform.zoom);
  const frame = computeFittedImageFrame(
    transform.container,
    transform.image,
    transform.orientation,
  );
  if (zoom <= 1 || frame.width <= 0 || frame.height <= 0) {
    return { panX: 0, panY: 0 };
  }
  const scaledWidth = frame.width * zoom;
  const scaledHeight = frame.height * zoom;
  const maxPanX = Math.max(0, (scaledWidth - transform.container.width) / 2);
  const maxPanY = Math.max(0, (scaledHeight - transform.container.height) / 2);
  return {
    panX: clampNumber(transform.panX, -maxPanX, maxPanX),
    panY: clampNumber(transform.panY, -maxPanY, maxPanY),
  };
}

/**
 * Maps a screen-space pointer/touch coordinate inside `container` into exact pixel coordinates
 * in the oriented image's natural pixel space, accounting for contain-letterboxing, zoom around
 * the container center, and pan translation.
 */
export function screenToImagePoint(
  screenPoint: MarkupPoint,
  transform: MarkupViewportTransform,
  options?: { readonly clamp?: boolean },
): MarkupPoint {
  const frame = computeFittedImageFrame(
    transform.container,
    transform.image,
    transform.orientation,
  );
  const zoom = clampMarkupZoom(transform.zoom);
  if (frame.width <= 0 || frame.height <= 0) {
    return { x: 0, y: 0 };
  }
  const centerX = transform.container.width / 2;
  const centerY = transform.container.height / 2;
  // Forward projection: screen = center + (fittedPos - center) * zoom + pan
  // Inverse: fittedPos = center + (screen - center - pan) / zoom
  const fittedX = centerX + (screenPoint.x - centerX - transform.panX) / zoom;
  const fittedY = centerY + (screenPoint.y - centerY - transform.panY) / zoom;
  const rawX = (fittedX - frame.left) / frame.scale;
  const rawY = (fittedY - frame.top) / frame.scale;
  const clamp = options?.clamp ?? true;
  const x = clamp ? clampNumber(rawX, 0, frame.orientedImage.width) : rawX;
  const y = clamp ? clampNumber(rawY, 0, frame.orientedImage.height) : rawY;
  return { x: roundTenth(x), y: roundTenth(y) };
}

/** Exact inverse of `screenToImagePoint`: maps an image pixel coordinate to screen space. */
export function imageToScreenPoint(
  imagePoint: MarkupPoint,
  transform: MarkupViewportTransform,
): MarkupPoint {
  const frame = computeFittedImageFrame(
    transform.container,
    transform.image,
    transform.orientation,
  );
  const zoom = clampMarkupZoom(transform.zoom);
  if (frame.width <= 0 || frame.height <= 0) {
    return { x: 0, y: 0 };
  }
  const centerX = transform.container.width / 2;
  const centerY = transform.container.height / 2;
  const fittedX = frame.left + imagePoint.x * frame.scale;
  const fittedY = frame.top + imagePoint.y * frame.scale;
  return {
    x: roundTenth(centerX + (fittedX - centerX) * zoom + transform.panX),
    y: roundTenth(centerY + (fittedY - centerY) * zoom + transform.panY),
  };
}

/** Maps a point from display-oriented image coordinates back to raw unrotated source pixels. */
export function mapOrientedPointToSource(
  point: MarkupPoint,
  rawSourceSize: MarkupSize,
  orientation: ImageOrientation,
): MarkupPoint {
  switch (orientation) {
    case 0:
      return point;
    case 90:
      return { x: roundTenth(point.y), y: roundTenth(rawSourceSize.height - point.x) };
    case 180:
      return {
        x: roundTenth(rawSourceSize.width - point.x),
        y: roundTenth(rawSourceSize.height - point.y),
      };
    case 270:
      return { x: roundTenth(rawSourceSize.width - point.y), y: roundTenth(point.x) };
  }
}

export function normalizeRect(
  start: MarkupPoint,
  end: MarkupPoint,
  bounds?: MarkupSize,
): MarkupRect {
  let x1 = Math.min(start.x, end.x);
  let y1 = Math.min(start.y, end.y);
  let x2 = Math.max(start.x, end.x);
  let y2 = Math.max(start.y, end.y);
  if (bounds) {
    x1 = clampNumber(x1, 0, bounds.width);
    y1 = clampNumber(y1, 0, bounds.height);
    x2 = clampNumber(x2, 0, bounds.width);
    y2 = clampNumber(y2, 0, bounds.height);
  }
  return {
    x: roundTenth(x1),
    y: roundTenth(y1),
    width: roundTenth(Math.max(0, x2 - x1)),
    height: roundTenth(Math.max(0, y2 - y1)),
  };
}

export function clampCropRect(
  rect: MarkupRect,
  image: MarkupSize,
  minSize = IMAGE_MARKUP_DEFAULT_MIN_CROP_PX,
): MarkupRect {
  if (image.width <= 0 || image.height <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const minW = Math.min(minSize, image.width);
  const minH = Math.min(minSize, image.height);
  const width = clampNumber(rect.width, minW, image.width);
  const height = clampNumber(rect.height, minH, image.height);
  const x = clampNumber(rect.x, 0, Math.max(0, image.width - width));
  const y = clampNumber(rect.y, 0, Math.max(0, image.height - height));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(Math.min(width, image.width - Math.round(x))),
    height: Math.round(Math.min(height, image.height - Math.round(y))),
  };
}

export function isFullImageCrop(crop: MarkupRect | null, image: MarkupSize): boolean {
  if (!crop) return true;
  return (
    crop.x <= 0.5 &&
    crop.y <= 0.5 &&
    crop.width >= image.width - 0.5 &&
    crop.height >= image.height - 0.5
  );
}

export function applyCropHandleDrag(
  crop: MarkupRect,
  handle: CropHandle,
  delta: MarkupPoint,
  image: MarkupSize,
  minSize = IMAGE_MARKUP_DEFAULT_MIN_CROP_PX,
): MarkupRect {
  if (image.width <= 0 || image.height <= 0) return crop;
  const minW = Math.min(minSize, image.width);
  const minH = Math.min(minSize, image.height);

  if (handle === "move") {
    return clampCropRect(
      {
        x: crop.x + delta.x,
        y: crop.y + delta.y,
        width: crop.width,
        height: crop.height,
      },
      image,
      minSize,
    );
  }

  let left = crop.x;
  let top = crop.y;
  let right = crop.x + crop.width;
  let bottom = crop.y + crop.height;

  if (handle.includes("w")) {
    left = clampNumber(left + delta.x, 0, right - minW);
  }
  if (handle.includes("e")) {
    right = clampNumber(right + delta.x, left + minW, image.width);
  }
  if (handle.includes("n")) {
    top = clampNumber(top + delta.y, 0, bottom - minH);
  }
  if (handle.includes("s")) {
    bottom = clampNumber(bottom + delta.y, top + minH, image.height);
  }

  return clampCropRect(
    {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    },
    image,
    minSize,
  );
}

export function computePenBounds(points: ReadonlyArray<MarkupPoint>, width: number): MarkupRect {
  if (points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = points[0]!.x;
  let minY = points[0]!.y;
  let maxX = points[0]!.x;
  let maxY = points[0]!.y;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = width + 3;
  return {
    x: roundTenth(minX - pad),
    y: roundTenth(minY - pad),
    width: roundTenth(maxX - minX + pad * 2),
    height: roundTenth(maxY - minY + pad * 2),
  };
}

export function buildPenSvgPath(points: ReadonlyArray<MarkupPoint>): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  if (points.length === 1) {
    return `M ${first.x} ${first.y} L ${first.x} ${first.y}`;
  }
  let path = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    if (i === 1 && points.length === 2) {
      path += ` L ${curr.x} ${curr.y}`;
    } else {
      const midX = roundTenth((prev.x + curr.x) / 2);
      const midY = roundTenth((prev.y + curr.y) / 2);
      path += ` Q ${prev.x} ${prev.y} ${midX} ${midY}`;
    }
  }
  const last = points[points.length - 1]!;
  if (points.length > 2) {
    path += ` L ${last.x} ${last.y}`;
  }
  return path;
}

export interface ArrowGeometry {
  readonly tip: MarkupPoint;
  readonly left: MarkupPoint;
  readonly right: MarkupPoint;
  readonly svgPath: string;
}

export function buildArrowGeometry(
  from: MarkupPoint,
  to: MarkupPoint,
  width: number,
  bounds?: MarkupSize,
): ArrowGeometry | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fraction = bounds
    ? Math.min(
        1,
        dx === 0 ? 1 : ((dx > 0 ? bounds.width : 0) - from.x) / dx,
        dy === 0 ? 1 : ((dy > 0 ? bounds.height : 0) - from.y) / dy,
      )
    : 1;
  const clampedFraction = Math.max(0, fraction);
  const length = Math.hypot(dx, dy) * clampedFraction;
  if (length < Math.max(width, 2)) return null;
  const tip: MarkupPoint = {
    x: roundTenth(from.x + dx * clampedFraction),
    y: roundTenth(from.y + dy * clampedFraction),
  };
  const angle = Math.atan2(dy, dx);
  const head = Math.min(width * 4.5, length * 0.65);
  const headPoint = (theta: number): MarkupPoint => ({
    x: roundTenth(tip.x - head * Math.cos(theta)),
    y: roundTenth(tip.y - head * Math.sin(theta)),
  });
  const left = headPoint(angle - Math.PI / 7);
  const right = headPoint(angle + Math.PI / 7);
  const svgPath = `M ${from.x} ${from.y} L ${tip.x} ${tip.y} M ${left.x} ${left.y} L ${tip.x} ${tip.y} L ${right.x} ${right.y}`;
  return { tip, left, right, svgPath };
}

export function buildRectSvgPath(rect: MarkupRect): string {
  const x = roundTenth(rect.x);
  const y = roundTenth(rect.y);
  const x2 = roundTenth(rect.x + rect.width);
  const y2 = roundTenth(rect.y + rect.height);
  return `M ${x} ${y} L ${x2} ${y} L ${x2} ${y2} L ${x} ${y2} Z`;
}

export function labelOutlineColor(color: string): string {
  const normalized = color.trim().toLowerCase();
  return normalized === "#000000" ||
    normalized === "#000" ||
    normalized === IMAGE_MARKUP_PRIMARY_BLUE
    ? "rgba(255,255,255,0.88)"
    : "rgba(0,0,0,0.68)";
}

export function createInitialImageMarkupState(
  imageSize: MarkupSize,
  options?: {
    readonly tool?: ImageMarkupTool;
    readonly color?: string;
    readonly strokeWidth?: number;
  },
): ImageMarkupState {
  return {
    imageSize,
    tool: options?.tool ?? "pen",
    color: options?.color ?? IMAGE_MARKUP_PRIMARY_BLUE,
    strokeWidth: options?.strokeWidth ?? 4,
    marks: [],
    crop: null,
    past: [],
    future: [],
    nextId: 1,
  };
}

function snapshotOf(state: ImageMarkupState): ImageMarkupSnapshot {
  return {
    marks: state.marks,
    crop: state.crop,
  };
}

export function setMarkupTool(state: ImageMarkupState, tool: ImageMarkupTool): ImageMarkupState {
  if (state.tool === tool) return state;
  return { ...state, tool };
}

export function setMarkupColor(state: ImageMarkupState, color: string): ImageMarkupState {
  if (state.color === color) return state;
  return { ...state, color };
}

export function commitMarkupMark(
  state: ImageMarkupState,
  input: MarkupItemInput,
): ImageMarkupState {
  const id = state.nextId;
  const mark: MarkupItem =
    input.kind === "pen"
      ? {
          ...input,
          id,
          bounds: computePenBounds(input.points, input.width),
        }
      : { ...input, id };
  return {
    ...state,
    marks: [...state.marks, mark],
    past: [...state.past, snapshotOf(state)],
    future: [],
    nextId: id + 1,
  };
}

export function removeMarkupMark(state: ImageMarkupState, markId: number): ImageMarkupState {
  const nextMarks = state.marks.filter((mark) => mark.id !== markId);
  if (nextMarks.length === state.marks.length) return state;
  return {
    ...state,
    marks: nextMarks,
    past: [...state.past, snapshotOf(state)],
    future: [],
  };
}

export function setMarkupCrop(state: ImageMarkupState, crop: MarkupRect | null): ImageMarkupState {
  const normalized = crop === null ? null : clampCropRect(crop, state.imageSize);
  const effective = isFullImageCrop(normalized, state.imageSize) ? null : normalized;
  if (
    state.crop === effective ||
    (state.crop !== null &&
      effective !== null &&
      state.crop.x === effective.x &&
      state.crop.y === effective.y &&
      state.crop.width === effective.width &&
      state.crop.height === effective.height)
  ) {
    return state;
  }
  return {
    ...state,
    crop: effective,
    past: [...state.past, snapshotOf(state)],
    future: [],
  };
}

export function undoMarkup(state: ImageMarkupState): ImageMarkupState {
  const previous = state.past.at(-1);
  if (!previous) return state;
  return {
    ...state,
    marks: previous.marks,
    crop: previous.crop,
    past: state.past.slice(0, -1),
    future: [snapshotOf(state), ...state.future],
  };
}

export function redoMarkup(state: ImageMarkupState): ImageMarkupState {
  const next = state.future[0];
  if (!next) return state;
  return {
    ...state,
    marks: next.marks,
    crop: next.crop,
    past: [...state.past, snapshotOf(state)],
    future: state.future.slice(1),
  };
}

export function clearMarkup(state: ImageMarkupState): ImageMarkupState {
  if (state.marks.length === 0 && state.crop === null) return state;
  return {
    ...state,
    marks: [],
    crop: null,
    past: [...state.past, snapshotOf(state)],
    future: [],
  };
}

export function isMarkupDirty(state: ImageMarkupState): boolean {
  return state.marks.length > 0 || !isFullImageCrop(state.crop, state.imageSize);
}

export function canUndoMarkup(state: ImageMarkupState): boolean {
  return state.past.length > 0;
}

export function canRedoMarkup(state: ImageMarkupState): boolean {
  return state.future.length > 0;
}

function pointToSegmentDistance(p: MarkupPoint, a: MarkupPoint, b: MarkupPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clampNumber(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitTestMarkupMark(
  marks: ReadonlyArray<MarkupItem>,
  point: MarkupPoint,
  tolerance = 8,
): MarkupItem | null {
  for (let i = marks.length - 1; i >= 0; i -= 1) {
    const mark = marks[i]!;
    if (mark.kind === "text" || mark.kind === "pen") {
      const { bounds } = mark;
      if (
        point.x >= bounds.x - tolerance &&
        point.x <= bounds.x + bounds.width + tolerance &&
        point.y >= bounds.y - tolerance &&
        point.y <= bounds.y + bounds.height + tolerance
      ) {
        return mark;
      }
    } else if (mark.kind === "rect") {
      const { rect } = mark;
      const band = mark.width / 2 + tolerance;
      const inOuter =
        point.x >= rect.x - band &&
        point.x <= rect.x + rect.width + band &&
        point.y >= rect.y - band &&
        point.y <= rect.y + rect.height + band;
      const inInner =
        point.x > rect.x + band &&
        point.x < rect.x + rect.width - band &&
        point.y > rect.y + band &&
        point.y < rect.y + rect.height - band;
      if (inOuter && !inInner) return mark;
    } else if (mark.kind === "arrow") {
      if (pointToSegmentDistance(point, mark.from, mark.to) <= mark.width / 2 + tolerance) {
        return mark;
      }
    }
  }
  return null;
}

/** Shifts all marks into the coordinate space of a cropped derivative image. */
export function transformMarksForCrop(
  marks: ReadonlyArray<MarkupItem>,
  crop: MarkupRect | null,
): ReadonlyArray<MarkupItem> {
  if (!crop) return marks;
  const dx = crop.x;
  const dy = crop.y;
  return marks.map((mark) => {
    switch (mark.kind) {
      case "pen": {
        const points = mark.points.map((p) => ({
          x: roundTenth(p.x - dx),
          y: roundTenth(p.y - dy),
        }));
        return {
          ...mark,
          points,
          bounds: computePenBounds(points, mark.width),
        };
      }
      case "arrow":
        return {
          ...mark,
          from: { x: roundTenth(mark.from.x - dx), y: roundTenth(mark.from.y - dy) },
          to: { x: roundTenth(mark.to.x - dx), y: roundTenth(mark.to.y - dy) },
        };
      case "rect":
        return {
          ...mark,
          rect: {
            x: roundTenth(mark.rect.x - dx),
            y: roundTenth(mark.rect.y - dy),
            width: mark.rect.width,
            height: mark.rect.height,
          },
        };
      case "text":
        return {
          ...mark,
          x: roundTenth(mark.x - dx),
          y: roundTenth(mark.y - dy),
          bounds: {
            ...mark.bounds,
            x: roundTenth(mark.bounds.x - dx),
            y: roundTenth(mark.bounds.y - dy),
          },
        };
    }
  });
}

function markupItemBounds(mark: MarkupItem): MarkupRect {
  switch (mark.kind) {
    case "pen":
    case "text":
      return mark.bounds;
    case "rect":
      return mark.rect;
    case "arrow":
      return normalizeRect(mark.from, mark.to);
  }
}

function normalizeRectToUnit(rect: MarkupRect, container: MarkupSize): NormalizedMarkupRect {
  if (container.width <= 0 || container.height <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const round4 = (n: number) => Math.round(clampNumber(n, 0, 1) * 10_000) / 10_000;
  return {
    x: round4(rect.x / container.width),
    y: round4(rect.y / container.height),
    width: round4(rect.width / container.width),
    height: round4(rect.height / container.height),
  };
}

export function exportNormalizedMarkupMetadata(
  state: Pick<ImageMarkupState, "imageSize" | "marks" | "crop">,
  originalName?: string,
): NormalizedImageMarkupMetadata {
  const effectiveCrop = isFullImageCrop(state.crop, state.imageSize) ? null : state.crop;
  const outputSize: MarkupSize = effectiveCrop
    ? { width: effectiveCrop.width, height: effectiveCrop.height }
    : state.imageSize;
  const shiftedMarks = transformMarksForCrop(state.marks, effectiveCrop);
  return {
    version: 1,
    sourceSize: state.imageSize,
    outputSize,
    crop: effectiveCrop ? normalizeRectToUnit(effectiveCrop, state.imageSize) : null,
    annotations: shiftedMarks.map((mark) => ({
      kind: mark.kind,
      color: mark.color,
      bounds: normalizeRectToUnit(markupItemBounds(mark), outputSize),
      ...(mark.kind === "text" ? { text: mark.text } : {}),
    })),
    ...(originalName ? { originalName } : {}),
  };
}

/**
 * Generates a non-destructive derivative filename (`<stem>-annotated.<ext>`) so saving edits
 * never collides with or mutates the original file name.
 */
export function createAnnotatedDerivativeFileName(
  originalName: string,
  outputMimeType: string,
): string {
  const trimmed = originalName.trim() || "image";
  const ext =
    outputMimeType === "image/jpeg" ? "jpg" : outputMimeType === "image/webp" ? "webp" : "png";
  const dotIndex = trimmed.lastIndexOf(".");
  const rawStem = dotIndex > 0 ? trimmed.slice(0, dotIndex) : trimmed;
  const stem = rawStem.endsWith("-annotated") ? rawStem : `${rawStem}-annotated`;
  return `${stem}.${ext}`;
}
