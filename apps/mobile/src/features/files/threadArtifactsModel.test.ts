import type {
  EnvironmentId,
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { deriveThreadArtifacts, sortAndFilterThreadArtifacts } from "./threadArtifactsModel";
import {
  clearThreadArtifactPinsForTests,
  getPinnedArtifactIds,
  togglePinnedArtifact,
} from "./threadArtifactsStore";

const ENV_ID = "env-1" as EnvironmentId;
const THREAD_ID = "thread-1" as ThreadId;
const T1 = DateTime.makeUnsafe("2026-12-09T06:00:00.000Z");
const T2 = DateTime.makeUnsafe("2026-12-09T06:05:00.000Z");
const T3 = DateTime.makeUnsafe("2026-12-09T06:10:00.000Z");
const T4 = DateTime.makeUnsafe("2026-12-09T06:15:00.000Z");

describe("threadArtifactsModel & pinning", () => {
  beforeEach(() => {
    clearThreadArtifactPinsForTests();
  });

  it("collects html_render and .md artifacts from turn items and message attachments, deduplicated and newest-first", () => {
    const turnItems: OrchestrationV2TurnItem[] = [
      {
        id: "item-html-1" as TurnItemId,
        type: "dynamic_tool",
        status: "completed",
        toolName: "html_render",
        input: { title: "Revenue Dashboard" },
        output: {
          htmlRender: {
            attachmentId: "att-html-1",
            title: "Revenue Dashboard",
            height: 520,
          },
        },
        updatedAt: T1,
      } as unknown as OrchestrationV2TurnItem,
      {
        id: "item-md-1" as TurnItemId,
        type: "file_change",
        status: "completed",
        fileName: "MASTER_INTEGRATION.md",
        changes: [
          { path: "E:\\dev\\t3code-final\\docs\\DESIGN_SPEC.md" },
          { path: "E:\\dev\\t3code-final\\src\\index.ts" },
        ],
        updatedAt: T2,
      } as unknown as OrchestrationV2TurnItem,
      {
        id: "item-md-tool" as TurnItemId,
        type: "dynamic_tool",
        status: "completed",
        toolName: "write_file",
        input: { path: "E:\\dev\\t3code-final\\NOTES.md" },
        output: {},
        updatedAt: T3,
      } as unknown as OrchestrationV2TurnItem,
    ];

    const messages: OrchestrationV2ConversationMessage[] = [
      {
        id: "msg-1" as MessageId,
        role: "assistant",
        text: "Attached report.",
        createdAt: T4,
        attachments: [
          {
            type: "file",
            id: "att-md-1",
            name: "release-checklist.md",
            mimeType: "text/markdown",
            sizeBytes: 2048,
          },
          {
            type: "file",
            id: "att-img-1",
            name: "preview.png",
            mimeType: "image/png",
            sizeBytes: 1024,
          },
        ],
      } as unknown as OrchestrationV2ConversationMessage,
    ];

    const artifacts = deriveThreadArtifacts({
      projection: { turnItems, messages },
      cwd: "E:\\dev\\t3code-final",
    });

    expect(artifacts.map((a) => [a.id, a.kind, a.title, a.subtitle])).toEqual([
      ["md-att:att-md-1", "markdown", "release-checklist.md", "Markdown attachment"],
      ["md-file:notes.md", "markdown", "NOTES.md", "NOTES.md"],
      ["md-file:docs/design_spec.md", "markdown", "DESIGN_SPEC.md", "docs/DESIGN_SPEC.md"],
      ["html:att-html-1", "html_render", "Revenue Dashboard", "Interactive HTML"],
    ]);
  });

  it("pins artifacts to the top and filters by kind and search query", () => {
    const artifacts = deriveThreadArtifacts({
      projection: {
        turnItems: [
          {
            id: "item-html-1" as TurnItemId,
            type: "dynamic_tool",
            status: "completed",
            toolName: "html_render",
            input: {},
            output: {
              htmlRender: {
                attachmentId: "att-html-1",
                title: "Architecture Diagram",
                height: 400,
              },
            },
            updatedAt: T1,
          } as unknown as OrchestrationV2TurnItem,
          {
            id: "item-md-1" as TurnItemId,
            type: "file_change",
            status: "completed",
            fileName: "README.md",
            changes: [{ path: "README.md" }],
            updatedAt: T2,
          } as unknown as OrchestrationV2TurnItem,
        ],
        messages: [],
      },
      cwd: "/repo",
    });

    expect(togglePinnedArtifact(ENV_ID, THREAD_ID, "html:att-html-1")).toBe(true);
    const pinnedIds = getPinnedArtifactIds(ENV_ID, THREAD_ID);

    const ordered = sortAndFilterThreadArtifacts(artifacts, { pinnedIds });
    expect(ordered.pinned.map((a) => a.id)).toEqual(["html:att-html-1"]);
    expect(ordered.unpinned.map((a) => a.id)).toEqual(["md-file:readme.md"]);
    expect(ordered.all.map((a) => a.id)).toEqual(["html:att-html-1", "md-file:readme.md"]);

    const htmlOnly = sortAndFilterThreadArtifacts(artifacts, {
      pinnedIds,
      filterKind: "html_render",
    });
    expect(htmlOnly.all.map((a) => a.id)).toEqual(["html:att-html-1"]);

    const searched = sortAndFilterThreadArtifacts(artifacts, {
      pinnedIds,
      searchQuery: "readme",
    });
    expect(searched.all.map((a) => a.id)).toEqual(["md-file:readme.md"]);

    expect(togglePinnedArtifact(ENV_ID, THREAD_ID, "html:att-html-1")).toBe(false);
    expect(getPinnedArtifactIds(ENV_ID, THREAD_ID).size).toBe(0);
  });
});
