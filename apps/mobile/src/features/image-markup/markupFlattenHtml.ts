import {
  buildArrowGeometry,
  buildPenSvgPath,
  isFullImageCrop,
  transformMarksForCrop,
  type MarkupItem,
  type MarkupRect,
  type MarkupSize,
} from "@t3tools/shared/imageMarkup";

export interface MarkupRasterizerPayload {
  readonly dataUrl: string;
  readonly sourceSize: MarkupSize;
  readonly crop: MarkupRect | null;
  readonly marks: ReadonlyArray<
    | {
        readonly kind: "pen";
        readonly color: string;
        readonly width: number;
        readonly path: string;
      }
    | {
        readonly kind: "arrow";
        readonly color: string;
        readonly width: number;
        readonly path: string;
      }
    | {
        readonly kind: "rect";
        readonly color: string;
        readonly width: number;
        readonly x: number;
        readonly y: number;
        readonly rectWidth: number;
        readonly rectHeight: number;
      }
    | {
        readonly kind: "text";
        readonly color: string;
        readonly outline: string;
        readonly size: number;
        readonly x: number;
        readonly y: number;
        readonly text: string;
      }
  >;
  readonly outputMimeType: "image/png" | "image/jpeg" | "image/webp";
  readonly quality: number;
}

export function normalizeRasterOutputMimeType(
  mimeType: string,
): "image/png" | "image/jpeg" | "image/webp" {
  const lower = mimeType.split(";", 1)[0]?.trim().toLowerCase();
  if (lower === "image/jpeg" || lower === "image/jpg") return "image/jpeg";
  if (lower === "image/webp") return "image/webp";
  return "image/png";
}

export function buildMarkupRasterizerPayload(input: {
  readonly dataUrl: string;
  readonly sourceSize: MarkupSize;
  readonly marks: ReadonlyArray<MarkupItem>;
  readonly crop: MarkupRect | null;
  readonly mimeType: string;
  readonly quality?: number;
}): MarkupRasterizerPayload {
  const effectiveCrop = isFullImageCrop(input.crop, input.sourceSize) ? null : input.crop;
  const shiftedMarks = transformMarksForCrop(input.marks, effectiveCrop);
  const outputSize = effectiveCrop
    ? { width: effectiveCrop.width, height: effectiveCrop.height }
    : input.sourceSize;
  const serializedMarks: Array<MarkupRasterizerPayload["marks"][number]> = [];
  for (const mark of shiftedMarks) {
    if (mark.kind === "pen") {
      const path = buildPenSvgPath(mark.points);
      if (path) {
        serializedMarks.push({
          kind: "pen",
          color: mark.color,
          width: mark.width,
          path,
        });
      }
    } else if (mark.kind === "arrow") {
      const arrow = buildArrowGeometry(mark.from, mark.to, mark.width, outputSize);
      if (arrow) {
        serializedMarks.push({
          kind: "arrow",
          color: mark.color,
          width: mark.width,
          path: arrow.svgPath,
        });
      }
    } else if (mark.kind === "rect") {
      serializedMarks.push({
        kind: "rect",
        color: mark.color,
        width: mark.width,
        x: mark.rect.x,
        y: mark.rect.y,
        rectWidth: mark.rect.width,
        rectHeight: mark.rect.height,
      });
    } else {
      serializedMarks.push({
        kind: "text",
        color: mark.color,
        outline: mark.outline,
        size: mark.size,
        x: mark.x,
        y: mark.y,
        text: mark.text,
      });
    }
  }
  return {
    dataUrl: input.dataUrl,
    sourceSize: input.sourceSize,
    crop: effectiveCrop,
    marks: serializedMarks,
    outputMimeType: normalizeRasterOutputMimeType(input.mimeType),
    quality: input.quality ?? 0.92,
  };
}

/**
 * Minimal self-contained HTML document that composites image pixels + crop + vector marks
 * on an offscreen HTML5 Canvas inside WebView and posts back base64 output.
 */
export function buildMarkupRasterizerHtml(payload: MarkupRasterizerPayload): string {
  const serialized = JSON.stringify(payload).replaceAll("<", "\\u003c");
  // oxlint-disable-next-line t3code/no-untranslated-copy -- self-contained HTML5 canvas rasterizer script, not user-facing copy
  return `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
(function () {
  var payload = ${serialized};
  function send(msg) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    }
  }
  var img = new Image();
  img.onload = function () {
    try {
      var natW = img.naturalWidth || payload.sourceSize.width;
      var natH = img.naturalHeight || payload.sourceSize.height;
      var scaleX = payload.sourceSize.width > 0 ? natW / payload.sourceSize.width : 1;
      var scaleY = payload.sourceSize.height > 0 ? natH / payload.sourceSize.height : 1;
      var crop = payload.crop;
      var sx = crop ? Math.max(0, Math.round(crop.x * scaleX)) : 0;
      var sy = crop ? Math.max(0, Math.round(crop.y * scaleY)) : 0;
      var outW = crop ? Math.max(1, Math.min(natW - sx, Math.round(crop.width * scaleX))) : natW;
      var outH = crop ? Math.max(1, Math.min(natH - sy, Math.round(crop.height * scaleY))) : natH;
      var canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      var ctx = canvas.getContext("2d");
      if (!ctx) {
        send({ ok: false, error: "Canvas 2D context unavailable." });
        return;
      }
      ctx.drawImage(img, sx, sy, outW, outH, 0, 0, outW, outH);
      ctx.scale(scaleX, scaleY);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (var i = 0; i < payload.marks.length; i++) {
        var m = payload.marks[i];
        if (m.kind === "text") {
          ctx.font = "600 " + m.size + "px system-ui, sans-serif";
          ctx.direction = "ltr";
          ctx.textAlign = "left";
          ctx.lineWidth = Math.max(1, m.size / 7);
          ctx.strokeStyle = m.outline;
          ctx.fillStyle = m.color;
          ctx.strokeText(m.text, m.x, m.y);
          ctx.fillText(m.text, m.x, m.y);
        } else if (m.kind === "rect") {
          ctx.strokeStyle = m.color;
          ctx.lineWidth = m.width;
          ctx.strokeRect(m.x, m.y, m.rectWidth, m.rectHeight);
        } else {
          ctx.strokeStyle = m.color;
          ctx.lineWidth = m.width;
          ctx.stroke(new Path2D(m.path));
        }
      }
      var dataUrl = canvas.toDataURL(payload.outputMimeType, payload.quality);
      var comma = dataUrl.indexOf(",");
      var base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
      if (!base64) {
        send({ ok: false, error: "Flattened image output was empty." });
        return;
      }
      send({
        ok: true,
        base64: base64,
        mimeType: payload.outputMimeType,
        width: outW,
        height: outH
      });
    } catch (err) {
      send({ ok: false, error: err && err.message ? String(err.message) : "Rasterization failed." });
    }
  };
  img.onerror = function () {
    send({ ok: false, error: "Could not decode image for annotation." });
  };
  img.src = payload.dataUrl;
})();
</script>
</body>
</html>`;
}
