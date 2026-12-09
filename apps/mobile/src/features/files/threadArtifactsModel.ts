import type {
  ChatAttachment,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { basename, isMarkdownPreviewFile, resolveWorkspaceRelativeFilePath } from "./filePath";

export type ThreadArtifactKind = "html_render" | "markdown";
export type ThreadArtifactFilter = "all" | ThreadArtifactKind;

export type ThreadArtifactSource =
  | {
      readonly kind: "html_render";
      readonly render: HtmlRenderReference;
    }
  | {
      readonly kind: "workspace_markdown";
      readonly relativePath: string;
    }
  | {
      readonly kind: "attachment_markdown";
      readonly attachmentId: string;
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
    };

export interface ThreadArtifactItem {
  readonly id: string;
  readonly kind: ThreadArtifactKind;
  readonly title: string;
  readonly subtitle: string;
  readonly createdAt: string;
  readonly source: ThreadArtifactSource;
}

function isHtmlAttachment(attachment: ChatAttachment): boolean {
  const mime = (attachment.mimeType ?? "").toLowerCase();
  return mime === "text/html" || /\.html?$/iu.test(attachment.name);
}

function isMarkdownAttachment(attachment: ChatAttachment): boolean {
  const mime = (attachment.mimeType ?? "").toLowerCase();
  return (
    mime === "text/markdown" || mime === "text/x-markdown" || isMarkdownPreviewFile(attachment.name)
  );
}

function extractMarkdownPathFromToolInput(input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  for (const key of ["path", "filePath", "file_path", "target_file", "targetFile", "Path"]) {
    const candidate = record[key];
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed.length > 0 && isMarkdownPreviewFile(trimmed)) {
        return trimmed;
      }
    }
  }
  return null;
}

function isFileWritingToolName(toolName: string | null | undefined): boolean {
  if (!toolName) return false;
  return /(?:write|create|edit|patch|save|artifact|file)/iu.test(toolName);
}

function upsertArtifact(map: Map<string, ThreadArtifactItem>, item: ThreadArtifactItem): void {
  const existing = map.get(item.id);
  if (!existing) {
    map.set(item.id, item);
    return;
  }
  const existingMs = Date.parse(existing.createdAt);
  const nextMs = Date.parse(item.createdAt);
  if (Number.isFinite(nextMs) && (!Number.isFinite(existingMs) || nextMs >= existingMs)) {
    map.set(item.id, item);
  }
}

function addWorkspaceMarkdownArtifact(
  map: Map<string, ThreadArtifactItem>,
  rawPath: string,
  cwd: string | null | undefined,
  createdAt: string,
): void {
  const trimmed = rawPath.trim();
  if (!trimmed || !isMarkdownPreviewFile(trimmed)) return;
  const relativePath = resolveWorkspaceRelativeFilePath(cwd, trimmed) ?? trimmed;
  const normalizedKey = relativePath.replaceAll("\\", "/").toLowerCase();
  const id = `md-file:${normalizedKey}`;
  upsertArtifact(map, {
    id,
    kind: "markdown",
    title: basename(relativePath),
    subtitle: relativePath,
    createdAt,
    source: {
      kind: "workspace_markdown",
      relativePath,
    },
  });
}

function collectFromTurnItem(
  map: Map<string, ThreadArtifactItem>,
  item: OrchestrationV2TurnItem,
  cwd: string | null | undefined,
  resolve: MessageResolver,
): void {
  const timestamp = DateTime.formatIso(item.updatedAt);

  if (item.type === "dynamic_tool" && item.status === "completed") {
    const render = htmlRenderFromToolItem(item);
    if (render) {
      upsertArtifact(map, {
        id: `html:${render.attachmentId}`,
        kind: "html_render",
        title: render.title,
        subtitle: resolve(msg("Interactive HTML")),
        createdAt: timestamp,
        source: {
          kind: "html_render",
          render,
        },
      });
      return;
    }

    if (isFileWritingToolName(item.toolName)) {
      const mdPath = extractMarkdownPathFromToolInput(item.input);
      if (mdPath) {
        addWorkspaceMarkdownArtifact(map, mdPath, cwd, timestamp);
      }
    }
    return;
  }

  if (item.type === "file_change") {
    const paths =
      item.changes && item.changes.length > 0
        ? item.changes.map((change) => change.path)
        : [item.fileName];
    for (const path of paths) {
      addWorkspaceMarkdownArtifact(map, path, cwd, timestamp);
    }
  }
}

/**
 * Collects all `html_render` pages and `.md` artifacts created, updated, or attached
 * anywhere in a thread so they stay pinned/accessible in the Files/Artifacts drawer
 * regardless of chat length.
 */
export function deriveThreadArtifacts(
  input: {
    readonly projection:
      | Pick<OrchestrationV2ThreadProjection, "turnItems" | "messages">
      | null
      | undefined;
    readonly cwd?: string | null | undefined;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<ThreadArtifactItem> {
  const { projection, cwd } = input;
  if (!projection) return [];

  const byId = new Map<string, ThreadArtifactItem>();

  for (const item of projection.turnItems) {
    collectFromTurnItem(byId, item, cwd, resolve);
  }

  for (const message of projection.messages) {
    const createdAt = DateTime.formatIso(message.createdAt);
    for (const attachment of message.attachments) {
      if (isHtmlAttachment(attachment)) {
        const id = `html:${attachment.id}`;
        if (!byId.has(id)) {
          byId.set(id, {
            id,
            kind: "html_render",
            title: attachment.name.replace(/\.html?$/iu, "") || attachment.name,
            subtitle: resolve(msg("HTML attachment")),
            createdAt,
            source: {
              kind: "html_render",
              render: {
                attachmentId: attachment.id,
                title: attachment.name.replace(/\.html?$/iu, "") || attachment.name,
                height: 480,
              },
            },
          });
        }
      } else if (isMarkdownAttachment(attachment)) {
        const id = `md-att:${attachment.id}`;
        upsertArtifact(byId, {
          id,
          kind: "markdown",
          title: attachment.name,
          subtitle: resolve(msg("Markdown attachment")),
          createdAt,
          source: {
            kind: "attachment_markdown",
            attachmentId: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType ?? "text/markdown",
            sizeBytes: typeof attachment.sizeBytes === "number" ? attachment.sizeBytes : 0,
          },
        });
      }
    }
  }

  return [...byId.values()].sort((left, right) => {
    const rightMs = Date.parse(right.createdAt);
    const leftMs = Date.parse(left.createdAt);
    if (Number.isFinite(rightMs) && Number.isFinite(leftMs) && rightMs !== leftMs) {
      return rightMs - leftMs;
    }
    return left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
  });
}

export function sortAndFilterThreadArtifacts(
  artifacts: ReadonlyArray<ThreadArtifactItem>,
  options: {
    readonly pinnedIds?: ReadonlySet<string> | undefined;
    readonly filterKind?: ThreadArtifactFilter | undefined;
    readonly searchQuery?: string | undefined;
  } = {},
): {
  readonly pinned: ReadonlyArray<ThreadArtifactItem>;
  readonly unpinned: ReadonlyArray<ThreadArtifactItem>;
  readonly all: ReadonlyArray<ThreadArtifactItem>;
} {
  const filterKind = options.filterKind ?? "all";
  const query = (options.searchQuery ?? "").trim().toLowerCase();
  const pinnedIds = options.pinnedIds;

  const pinned: ThreadArtifactItem[] = [];
  const unpinned: ThreadArtifactItem[] = [];

  for (const artifact of artifacts) {
    if (filterKind !== "all" && artifact.kind !== filterKind) {
      continue;
    }
    if (query.length > 0) {
      const haystack = `${artifact.title} ${artifact.subtitle} ${artifact.kind}`.toLowerCase();
      if (!haystack.includes(query)) {
        continue;
      }
    }
    if (pinnedIds?.has(artifact.id)) {
      pinned.push(artifact);
    } else {
      unpinned.push(artifact);
    }
  }

  return {
    pinned,
    unpinned,
    all: [...pinned, ...unpinned],
  };
}
