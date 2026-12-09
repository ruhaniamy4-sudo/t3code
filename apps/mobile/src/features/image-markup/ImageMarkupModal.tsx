import {
  applyCropHandleDrag,
  buildArrowGeometry,
  buildPenSvgPath,
  canRedoMarkup,
  canUndoMarkup,
  clampCropRect,
  clampMarkupZoom,
  clampPanOffset,
  clearMarkup,
  commitMarkupMark,
  computeFittedImageFrame,
  createInitialImageMarkupState,
  exportNormalizedMarkupMetadata,
  IMAGE_MARKUP_PALETTE,
  isFullImageCrop,
  isMarkupDirty,
  labelOutlineColor,
  normalizeRect,
  redoMarkup,
  screenToImagePoint,
  setMarkupColor,
  setMarkupCrop,
  setMarkupTool,
  undoMarkup,
  type CropHandle,
  type ImageMarkupState,
  type ImageMarkupTool,
  type MarkupPoint,
  type MarkupRect,
  type MarkupSize,
  type MarkupViewportTransform,
} from "@t3tools/shared/imageMarkup";
import IconArrowBackUp from "@tabler/icons-react-native/IconArrowBackUp";
import IconArrowForwardUp from "@tabler/icons-react-native/IconArrowForwardUp";
import IconArrowUpRight from "@tabler/icons-react-native/IconArrowUpRight";
import IconCrop from "@tabler/icons-react-native/IconCrop";
import IconHandMove from "@tabler/icons-react-native/IconHandMove";
import IconLetterT from "@tabler/icons-react-native/IconLetterT";
import IconMinus from "@tabler/icons-react-native/IconMinus";
import IconPencil from "@tabler/icons-react-native/IconPencil";
import IconPlus from "@tabler/icons-react-native/IconPlus";
import IconSquare from "@tabler/icons-react-native/IconSquare";
import IconTrash from "@tabler/icons-react-native/IconTrash";
import { msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { G, Path, Rect, Text as SvgText } from "react-native-svg";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import {
  cropOnlyImageDerivative,
  readMarkupSourceAsDataUrl,
  writeAnnotatedImageDerivative,
  type SavedMarkupDerivative,
} from "./imageMarkupExport";
import { buildMarkupRasterizerHtml, buildMarkupRasterizerPayload } from "./markupFlattenHtml";

export interface ImageMarkupModalProps {
  readonly visible: boolean;
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly onCancel: () => void;
  readonly onSave: (result: SavedMarkupDerivative) => Promise<void> | void;
}

interface ActiveTouchDrag {
  readonly mode: "draw" | "pan" | "pinch" | "crop";
  readonly startScreen: MarkupPoint;
  readonly startImage: MarkupPoint;
  readonly startPan: { readonly panX: number; readonly panY: number };
  readonly startZoom: number;
  readonly startPinchDistance: number;
  readonly cropHandle?: CropHandle | "new";
  readonly startCrop?: MarkupRect;
}

interface TextPlacementDraft {
  readonly anchor: MarkupPoint;
  readonly value: string;
}

function pinchDistance(event: GestureResponderEvent): number {
  const touches = event.nativeEvent.touches;
  if (touches.length < 2) return 0;
  const a = touches[0]!;
  const b = touches[1]!;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

function cropHandleNearPoint(
  crop: MarkupRect,
  point: MarkupPoint,
  hitRadius: number,
): CropHandle | null {
  const corners: ReadonlyArray<{
    readonly handle: CropHandle;
    readonly x: number;
    readonly y: number;
  }> = [
    { handle: "nw", x: crop.x, y: crop.y },
    { handle: "ne", x: crop.x + crop.width, y: crop.y },
    { handle: "sw", x: crop.x, y: crop.y + crop.height },
    { handle: "se", x: crop.x + crop.width, y: crop.y + crop.height },
  ];
  for (const corner of corners) {
    if (Math.hypot(point.x - corner.x, point.y - corner.y) <= hitRadius) {
      return corner.handle;
    }
  }
  if (
    point.x >= crop.x &&
    point.x <= crop.x + crop.width &&
    point.y >= crop.y &&
    point.y <= crop.y + crop.height
  ) {
    return "move";
  }
  return null;
}

export function ImageMarkupModal(props: ImageMarkupModalProps) {
  if (!props.visible) return null;
  return <ImageMarkupEditorSession key={props.uri} {...props} />;
}

function ImageMarkupEditorSession(props: ImageMarkupModalProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [containerSize, setContainerSize] = useState<MarkupSize>({ width: 0, height: 0 });
  const [imageSize, setImageSize] = useState<MarkupSize>({ width: 0, height: 0 });
  const [editor, setEditor] = useState<ImageMarkupState>(() =>
    createInitialImageMarkupState({ width: 0, height: 0 }),
  );
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ panX: 0, panY: 0 });
  const [livePoints, setLivePoints] = useState<ReadonlyArray<MarkupPoint> | null>(null);
  const [liveShape, setLiveShape] = useState<{
    readonly start: MarkupPoint;
    readonly end: MarkupPoint;
  } | null>(null);
  const [liveCrop, setLiveCrop] = useState<MarkupRect | null>(null);
  const [textDraft, setTextDraft] = useState<TextPlacementDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [rasterizerHtml, setRasterizerHtml] = useState<string | null>(null);
  const dragRef = useRef<ActiveTouchDrag | null>(null);

  const transform: MarkupViewportTransform = {
    container: containerSize,
    image: imageSize,
    zoom,
    panX: pan.panX,
    panY: pan.panY,
  };
  const frame = computeFittedImageFrame(containerSize, imageSize);
  const displayWidth = frame.width * zoom;
  const displayHeight = frame.height * zoom;
  const displayLeft =
    containerSize.width / 2 + (frame.left - containerSize.width / 2) * zoom + pan.panX;
  const displayTop =
    containerSize.height / 2 + (frame.top - containerSize.height / 2) * zoom + pan.panY;
  const strokeImageWidth = frame.scale > 0 ? Math.max(2, 4 / (frame.scale * zoom)) : 4;
  const textImageSize = frame.scale > 0 ? Math.max(14, 20 / (frame.scale * zoom)) : 24;

  const updateZoom = (nextZoomRaw: number) => {
    const nextZoom = clampMarkupZoom(nextZoomRaw);
    setZoom(nextZoom);
    setPan((current) =>
      clampPanOffset({
        container: containerSize,
        image: imageSize,
        zoom: nextZoom,
        panX: current.panX,
        panY: current.panY,
      }),
    );
  };

  const commitTextDraft = () => {
    if (!textDraft) return;
    const text = textDraft.value.trim();
    setTextDraft(null);
    if (!text || imageSize.width <= 0 || imageSize.height <= 0) return;
    const approxWidth = Math.min(imageSize.width, text.length * textImageSize * 0.62);
    const approxHeight = textImageSize * 1.25;
    const x = Math.max(4, Math.min(textDraft.anchor.x, Math.max(4, imageSize.width - approxWidth)));
    const y = Math.max(
      approxHeight,
      Math.min(textDraft.anchor.y + textImageSize * 0.4, imageSize.height - 4),
    );
    setEditor((current) =>
      commitMarkupMark(current, {
        kind: "text",
        color: current.color,
        outline: labelOutlineColor(current.color),
        size: textImageSize,
        x,
        y,
        text,
        bounds: {
          x,
          y: Math.max(0, y - textImageSize),
          width: approxWidth,
          height: approxHeight,
        },
      }),
    );
  };

  const onResponderGrant = (event: GestureResponderEvent) => {
    if (saving || imageSize.width <= 0 || containerSize.width <= 0) return;
    if (textDraft) commitTextDraft();
    const touches = event.nativeEvent.touches;
    const screenPoint: MarkupPoint = {
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
    };
    const imagePoint = screenToImagePoint(screenPoint, transform);
    if (touches.length >= 2) {
      dragRef.current = {
        mode: "pinch",
        startScreen: screenPoint,
        startImage: imagePoint,
        startPan: pan,
        startZoom: zoom,
        startPinchDistance: Math.max(1, pinchDistance(event)),
      };
      setLivePoints(null);
      setLiveShape(null);
      setLiveCrop(null);
      return;
    }
    if (editor.tool === "pan") {
      dragRef.current = {
        mode: "pan",
        startScreen: screenPoint,
        startImage: imagePoint,
        startPan: pan,
        startZoom: zoom,
        startPinchDistance: 0,
      };
      return;
    }
    if (editor.tool === "text") {
      setTextDraft({ anchor: imagePoint, value: "" });
      return;
    }
    if (editor.tool === "crop") {
      const hitRadius = frame.scale > 0 ? 26 / (frame.scale * zoom) : 24;
      const existingCrop = editor.crop;
      const handle = existingCrop ? cropHandleNearPoint(existingCrop, imagePoint, hitRadius) : null;
      dragRef.current = {
        mode: "crop",
        startScreen: screenPoint,
        startImage: imagePoint,
        startPan: pan,
        startZoom: zoom,
        startPinchDistance: 0,
        cropHandle: handle ?? "new",
        startCrop: existingCrop ?? { x: 0, y: 0, width: imageSize.width, height: imageSize.height },
      };
      if (!handle) setLiveCrop({ x: imagePoint.x, y: imagePoint.y, width: 0, height: 0 });
      return;
    }
    dragRef.current = {
      mode: "draw",
      startScreen: screenPoint,
      startImage: imagePoint,
      startPan: pan,
      startZoom: zoom,
      startPinchDistance: 0,
    };
    if (editor.tool === "pen") {
      setLivePoints([imagePoint]);
    } else {
      setLiveShape({ start: imagePoint, end: imagePoint });
    }
  };

  const onResponderMove = (event: GestureResponderEvent) => {
    const drag = dragRef.current;
    if (!drag || saving) return;
    if (event.nativeEvent.touches.length >= 2) {
      const dist = pinchDistance(event);
      if (drag.mode !== "pinch") {
        dragRef.current = {
          ...drag,
          mode: "pinch",
          startZoom: zoom,
          startPinchDistance: Math.max(1, dist),
        };
        setLivePoints(null);
        setLiveShape(null);
        setLiveCrop(null);
        return;
      }
      if (dist > 0) {
        updateZoom(drag.startZoom * (dist / drag.startPinchDistance));
      }
      return;
    }
    const screenPoint: MarkupPoint = {
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
    };
    if (drag.mode === "pan") {
      const nextPan = clampPanOffset({
        container: containerSize,
        image: imageSize,
        zoom,
        panX: drag.startPan.panX + (screenPoint.x - drag.startScreen.x),
        panY: drag.startPan.panY + (screenPoint.y - drag.startScreen.y),
      });
      setPan(nextPan);
      return;
    }
    const imagePoint = screenToImagePoint(screenPoint, transform);
    if (drag.mode === "crop") {
      if (drag.cropHandle === "new" || !drag.cropHandle || !drag.startCrop) {
        setLiveCrop(normalizeRect(drag.startImage, imagePoint, imageSize));
      } else {
        setLiveCrop(
          applyCropHandleDrag(
            drag.startCrop,
            drag.cropHandle,
            { x: imagePoint.x - drag.startImage.x, y: imagePoint.y - drag.startImage.y },
            imageSize,
          ),
        );
      }
      return;
    }
    if (drag.mode === "draw") {
      if (editor.tool === "pen") {
        setLivePoints((current) =>
          current ? [...current, imagePoint] : [drag.startImage, imagePoint],
        );
      } else {
        setLiveShape({ start: drag.startImage, end: imagePoint });
      }
    }
  };

  const onResponderRelease = (event: GestureResponderEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || saving) return;
    const screenPoint: MarkupPoint = {
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
    };
    const imagePoint = screenToImagePoint(screenPoint, transform);
    if (drag.mode === "crop") {
      const candidate =
        drag.cropHandle === "new" || !drag.cropHandle || !drag.startCrop
          ? normalizeRect(drag.startImage, imagePoint, imageSize)
          : applyCropHandleDrag(
              drag.startCrop,
              drag.cropHandle,
              { x: imagePoint.x - drag.startImage.x, y: imagePoint.y - drag.startImage.y },
              imageSize,
            );
      setLiveCrop(null);
      if (candidate.width >= 12 && candidate.height >= 12) {
        const clamped = clampCropRect(candidate, imageSize);
        setEditor((current) =>
          setMarkupCrop(current, isFullImageCrop(clamped, imageSize) ? null : clamped),
        );
      }
      return;
    }
    if (drag.mode === "draw") {
      if (editor.tool === "pen") {
        const pts =
          livePoints && livePoints.length >= 2 ? livePoints : [drag.startImage, imagePoint];
        setLivePoints(null);
        if (pts.length >= 2) {
          setEditor((current) =>
            commitMarkupMark(current, {
              kind: "pen",
              color: current.color,
              width: strokeImageWidth,
              points: pts,
            }),
          );
        }
      } else if (editor.tool === "arrow") {
        setLiveShape(null);
        if (buildArrowGeometry(drag.startImage, imagePoint, strokeImageWidth, imageSize)) {
          setEditor((current) =>
            commitMarkupMark(current, {
              kind: "arrow",
              color: current.color,
              width: strokeImageWidth,
              from: drag.startImage,
              to: imagePoint,
            }),
          );
        }
      } else if (editor.tool === "rect") {
        setLiveShape(null);
        const rect = normalizeRect(drag.startImage, imagePoint, imageSize);
        if (rect.width >= strokeImageWidth && rect.height >= strokeImageWidth) {
          setEditor((current) =>
            commitMarkupMark(current, {
              kind: "rect",
              color: current.color,
              width: strokeImageWidth,
              rect,
            }),
          );
        }
      }
    }
  };

  const handleSave = async () => {
    if (saving || imageSize.width <= 0 || imageSize.height <= 0) return;
    if (textDraft) commitTextDraft();
    if (!isMarkupDirty(editor)) {
      props.onCancel();
      return;
    }
    setSaving(true);
    const cropOnly =
      editor.marks.length === 0 && editor.crop !== null && !isFullImageCrop(editor.crop, imageSize)
        ? editor.crop
        : null;
    const metadata = exportNormalizedMarkupMetadata(editor, props.name);
    try {
      // Crop-only fast path uses native expo-image-manipulator directly.
      if (cropOnly !== null) {
        const result = await cropOnlyImageDerivative({
          sourceUri: props.uri,
          originalName: props.name,
          mimeType: props.mimeType,
          crop: cropOnly,
          metadata,
        });
        await props.onSave(result);
        setSaving(false);
        return;
      }
      const source = await readMarkupSourceAsDataUrl({
        uri: props.uri,
        name: props.name,
        mimeType: props.mimeType,
      });
      const payload = buildMarkupRasterizerPayload({
        dataUrl: source.dataUrl,
        sourceSize: imageSize,
        marks: editor.marks,
        crop: editor.crop,
        mimeType: source.mimeType,
      });
      setRasterizerHtml(buildMarkupRasterizerHtml(payload));
    } catch (error) {
      setSaving(false);
      Dialog.alert(
        m(msg("Could not save annotated image")),
        error instanceof Error ? error.message : m(msg("Try again.")),
      );
    }
  };

  const handleRasterizerMessage = async (event: WebViewMessageEvent) => {
    setRasterizerHtml(null);
    let parsed:
      | { readonly ok: true; readonly base64: string; readonly mimeType: string }
      | { readonly ok: false; readonly error: string };
    try {
      parsed = JSON.parse(event.nativeEvent.data) as
        | { readonly ok: true; readonly base64: string; readonly mimeType: string }
        | { readonly ok: false; readonly error: string };
    } catch (error) {
      setSaving(false);
      Dialog.alert(
        m(msg("Could not save annotated image")),
        error instanceof Error ? error.message : m(msg("Try again.")),
      );
      return;
    }
    if (!parsed.ok) {
      setSaving(false);
      Dialog.alert(
        m(msg("Could not save annotated image")),
        parsed.error || m(msg("Could not save annotated image.")),
      );
      return;
    }
    try {
      const metadata = exportNormalizedMarkupMetadata(editor, props.name);
      const saved = await writeAnnotatedImageDerivative({
        base64: parsed.base64,
        originalName: props.name,
        mimeType: parsed.mimeType,
        metadata,
      });
      await props.onSave(saved);
    } catch (error) {
      Dialog.alert(
        m(msg("Could not save annotated image")),
        error instanceof Error ? error.message : m(msg("Try again.")),
      );
    }
    setSaving(false);
  };

  const visibleCrop = liveCrop ?? editor.crop;
  const handleSize = Math.max(10, imageSize.width * 0.02);
  const tools: ReadonlyArray<{
    readonly id: ImageMarkupTool;
    readonly label: string;
    readonly renderIcon: (color: string) => React.ReactNode;
  }> = [
    { id: "pen", label: gt`Pen`, renderIcon: (c) => <IconPencil size={18} color={c} /> },
    { id: "arrow", label: gt`Arrow`, renderIcon: (c) => <IconArrowUpRight size={18} color={c} /> },
    { id: "rect", label: gt`Rectangle`, renderIcon: (c) => <IconSquare size={18} color={c} /> },
    { id: "text", label: gt`Text`, renderIcon: (c) => <IconLetterT size={18} color={c} /> },
    { id: "crop", label: gt`Crop`, renderIcon: (c) => <IconCrop size={18} color={c} /> },
    { id: "pan", label: gt`Pan`, renderIcon: (c) => <IconHandMove size={18} color={c} /> },
  ];

  const liveArrow =
    editor.tool === "arrow" && liveShape
      ? buildArrowGeometry(liveShape.start, liveShape.end, strokeImageWidth, imageSize)
      : null;
  const liveRect =
    editor.tool === "rect" && liveShape
      ? normalizeRect(liveShape.start, liveShape.end, imageSize)
      : null;

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (!saving) props.onCancel();
      }}
    >
      <KeyboardAvoidingView
        className="flex-1 bg-black"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View
          className="flex-row items-center justify-between border-b border-white/10 bg-black/90 px-3 pb-2"
          style={{ paddingTop: insets.top + 8 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel`}
            disabled={saving}
            onPress={props.onCancel}
            className="min-h-[44px] justify-center px-2"
          >
            <AppText className="text-sm font-t3-medium text-white/90">{gt`Cancel`}</AppText>
          </Pressable>
          <View className="flex-row items-center gap-1">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Undo`}
              disabled={!canUndoMarkup(editor) || saving}
              onPress={() => setEditor((current) => undoMarkup(current))}
              className="size-11 items-center justify-center rounded-lg"
              style={{ opacity: canUndoMarkup(editor) && !saving ? 1 : 0.35 }}
            >
              <IconArrowBackUp size={20} color="#ffffff" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Redo`}
              disabled={!canRedoMarkup(editor) || saving}
              onPress={() => setEditor((current) => redoMarkup(current))}
              className="size-11 items-center justify-center rounded-lg"
              style={{ opacity: canRedoMarkup(editor) && !saving ? 1 : 0.35 }}
            >
              <IconArrowForwardUp size={20} color="#ffffff" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Clear annotations`}
              disabled={!isMarkupDirty(editor) || saving}
              onPress={() => setEditor((current) => clearMarkup(current))}
              className="size-11 items-center justify-center rounded-lg"
              style={{ opacity: isMarkupDirty(editor) && !saving ? 1 : 0.35 }}
            >
              <IconTrash size={19} color="#ffffff" />
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Save annotated image`}
            disabled={saving}
            onPress={() => void handleSave()}
            className="min-h-[38px] min-w-[68px] items-center justify-center rounded-lg bg-primary px-3.5"
          >
            {saving ? (
              <AppActivityIndicator />
            ) : (
              <AppText className="text-sm font-t3-semibold text-white">{gt`Save`}</AppText>
            )}
          </Pressable>
        </View>

        <View
          className="relative flex-1 overflow-hidden bg-black"
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            if (width !== containerSize.width || height !== containerSize.height) {
              setContainerSize({ width, height });
            }
          }}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={onResponderGrant}
          onResponderMove={onResponderMove}
          onResponderRelease={onResponderRelease}
          onResponderTerminate={onResponderRelease}
        >
          <Image
            source={{ uri: props.uri }}
            resizeMode="contain"
            onLoad={({ nativeEvent: { source } }) => {
              if (source.width > 0 && source.height > 0) {
                const nextSize = { width: source.width, height: source.height };
                setImageSize(nextSize);
                setEditor((current) =>
                  current.imageSize.width === 0 ? createInitialImageMarkupState(nextSize) : current,
                );
              }
            }}
            style={
              displayWidth > 0 && displayHeight > 0
                ? {
                    position: "absolute",
                    left: displayLeft,
                    top: displayTop,
                    width: displayWidth,
                    height: displayHeight,
                  }
                : StyleSheet.absoluteFill
            }
          />
          {imageSize.width > 0 && displayWidth > 0 && displayHeight > 0 ? (
            <Svg
              pointerEvents="none"
              viewBox={`0 0 ${imageSize.width} ${imageSize.height}`}
              style={{
                position: "absolute",
                left: displayLeft,
                top: displayTop,
                width: displayWidth,
                height: displayHeight,
              }}
            >
              {editor.marks.map((mark) => {
                if (mark.kind === "pen") {
                  return (
                    <Path
                      key={mark.id}
                      d={buildPenSvgPath(mark.points)}
                      stroke={mark.color}
                      strokeWidth={mark.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  );
                }
                if (mark.kind === "arrow") {
                  const arrow = buildArrowGeometry(mark.from, mark.to, mark.width, imageSize);
                  return arrow ? (
                    <Path
                      key={mark.id}
                      d={arrow.svgPath}
                      stroke={mark.color}
                      strokeWidth={mark.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  ) : null;
                }
                if (mark.kind === "rect") {
                  return (
                    <Rect
                      key={mark.id}
                      x={mark.rect.x}
                      y={mark.rect.y}
                      width={mark.rect.width}
                      height={mark.rect.height}
                      stroke={mark.color}
                      strokeWidth={mark.width}
                      fill="none"
                    />
                  );
                }
                return (
                  <G key={mark.id}>
                    <SvgText
                      x={mark.x}
                      y={mark.y}
                      fontSize={mark.size}
                      fontWeight="600"
                      stroke={mark.outline}
                      strokeWidth={Math.max(1, mark.size / 7)}
                      fill="none"
                    >
                      {mark.text}
                    </SvgText>
                    <SvgText
                      x={mark.x}
                      y={mark.y}
                      fontSize={mark.size}
                      fontWeight="600"
                      fill={mark.color}
                    >
                      {mark.text}
                    </SvgText>
                  </G>
                );
              })}

              {livePoints && livePoints.length > 1 ? (
                <Path
                  d={buildPenSvgPath(livePoints)}
                  stroke={editor.color}
                  strokeWidth={strokeImageWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              ) : null}
              {liveArrow ? (
                <Path
                  d={liveArrow.svgPath}
                  stroke={editor.color}
                  strokeWidth={strokeImageWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              ) : null}
              {liveRect && liveRect.width > 0 && liveRect.height > 0 ? (
                <Rect
                  x={liveRect.x}
                  y={liveRect.y}
                  width={liveRect.width}
                  height={liveRect.height}
                  stroke={editor.color}
                  strokeWidth={strokeImageWidth}
                  fill="none"
                />
              ) : null}
              {visibleCrop && visibleCrop.width > 0 && visibleCrop.height > 0 ? (
                <G>
                  <Path
                    fill="rgba(0,0,0,0.55)"
                    fillRule="evenodd"
                    d={`M 0 0 H ${imageSize.width} V ${imageSize.height} H 0 Z M ${visibleCrop.x} ${visibleCrop.y} H ${visibleCrop.x + visibleCrop.width} V ${visibleCrop.y + visibleCrop.height} H ${visibleCrop.x} Z`}
                  />
                  <Rect
                    x={visibleCrop.x}
                    y={visibleCrop.y}
                    width={visibleCrop.width}
                    height={visibleCrop.height}
                    stroke="#ffffff"
                    strokeWidth={Math.max(2, imageSize.width * 0.004)}
                    strokeDasharray={`${Math.max(6, imageSize.width * 0.012)},${Math.max(4, imageSize.width * 0.008)}`}
                    fill="none"
                  />
                  {[
                    { id: "nw", x: visibleCrop.x, y: visibleCrop.y },
                    { id: "ne", x: visibleCrop.x + visibleCrop.width, y: visibleCrop.y },
                    { id: "sw", x: visibleCrop.x, y: visibleCrop.y + visibleCrop.height },
                    {
                      id: "se",
                      x: visibleCrop.x + visibleCrop.width,
                      y: visibleCrop.y + visibleCrop.height,
                    },
                  ].map((corner) => (
                    <Rect
                      key={corner.id}
                      x={corner.x - handleSize / 2}
                      y={corner.y - handleSize / 2}
                      width={handleSize}
                      height={handleSize}
                      fill="#ffffff"
                      stroke="#3b82f6"
                      strokeWidth={Math.max(2, imageSize.width * 0.003)}
                    />
                  ))}
                </G>
              ) : null}
            </Svg>
          ) : null}

          {textDraft ? (
            <View className="absolute inset-x-4 top-4 flex-row items-center gap-2 rounded-xl border border-white/15 bg-black/90 p-2.5">
              <TextInput
                autoFocus
                value={textDraft.value}
                onChangeText={(value) => setTextDraft({ ...textDraft, value })}
                onSubmitEditing={commitTextDraft}
                placeholder={gt`Add annotation text`}
                placeholderTextColor="rgba(255,255,255,0.5)"
                returnKeyType="done"
                className="flex-1 px-2 py-1.5 text-sm text-white"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Add text`}
                onPress={commitTextDraft}
                className="rounded-lg bg-primary px-3 py-2"
              >
                <AppText className="text-xs font-t3-semibold text-white">{gt`Add`}</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View
          className="border-t border-white/10 bg-black/95 px-3 pt-2.5"
          style={{ paddingBottom: insets.bottom + 10 }}
        >
          <View className="mb-2.5 flex-row items-center justify-between">
            <View className="flex-row items-center gap-2">
              {IMAGE_MARKUP_PALETTE.map((swatch) => {
                const selected = editor.color === swatch.value;
                return (
                  <Pressable
                    key={swatch.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={swatch.label}
                    onPress={() => setEditor((current) => setMarkupColor(current, swatch.value))}
                    className="size-8 items-center justify-center rounded-full"
                    style={{
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? "#3b82f6" : "rgba(255,255,255,0.28)",
                    }}
                  >
                    <View
                      className="size-5 rounded-full"
                      style={{ backgroundColor: swatch.value }}
                    />
                  </Pressable>
                );
              })}
            </View>
            <View className="flex-row items-center gap-1 rounded-lg bg-white/10 px-1 py-0.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Zoom out`}
                disabled={zoom <= 1}
                onPress={() => updateZoom(zoom / 1.5)}
                className="size-8 items-center justify-center"
                style={{ opacity: zoom <= 1 ? 0.35 : 1 }}
              >
                <IconMinus size={15} color="#ffffff" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Reset zoom`}
                disabled={zoom <= 1}
                onPress={() => {
                  setZoom(1);
                  setPan({ panX: 0, panY: 0 });
                }}
                className="min-w-[44px] items-center justify-center px-1"
              >
                <AppText className="text-xs font-t3-medium text-white">{`${Math.round(zoom * 100)}%`}</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Zoom in`}
                disabled={zoom >= 6}
                onPress={() => updateZoom(zoom * 1.5)}
                className="size-8 items-center justify-center"
                style={{ opacity: zoom >= 6 ? 0.35 : 1 }}
              >
                <IconPlus size={15} color="#ffffff" />
              </Pressable>
            </View>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row items-center gap-2">
              {tools.map((item) => {
                const active = editor.tool === item.id;
                const tint = active ? "#ffffff" : "rgba(255,255,255,0.75)";
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={item.label}
                    onPress={() => setEditor((current) => setMarkupTool(current, item.id))}
                    className={`min-h-[42px] flex-row items-center gap-1.5 rounded-xl px-3 ${
                      active ? "bg-primary" : "bg-white/10"
                    }`}
                  >
                    {item.renderIcon(tint)}
                    <AppText className="text-xs font-t3-medium text-white">{item.label}</AppText>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {rasterizerHtml !== null ? (
          <View
            pointerEvents="none"
            style={{ width: 1, height: 1, opacity: 0, position: "absolute" }}
          >
            <WebView
              originWhitelist={["*"]}
              source={{ html: rasterizerHtml }}
              javaScriptEnabled
              onMessage={(event) => void handleRasterizerMessage(event)}
              onError={() => {
                setRasterizerHtml(null);
                setSaving(false);
                Dialog.alert(
                  m(msg("Could not save annotated image")),
                  m(msg("The image renderer encountered an error. Try again.")),
                );
              }}
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}
