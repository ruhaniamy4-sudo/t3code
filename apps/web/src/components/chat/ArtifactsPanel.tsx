import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react";
import { ShapesIcon } from "lucide-react";

import { useRightPanelStore } from "../../rightPanelStore";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { HtmlRenderFrame } from "./HtmlRenderFrame";

export function ArtifactsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  /** The thread's loaded renders, oldest first. */
  readonly htmlRenders: ReadonlyArray<HtmlRenderReference>;
  readonly selected: HtmlRenderReference | undefined;
}) {
  const gt = useGT();
  const newestFirst = props.htmlRenders.toReversed();
  const shown = props.selected ?? newestFirst[0];
  if (shown === undefined) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShapesIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No artifacts yet</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>
                Pages an agent renders in this thread, such as charts, diagrams and mockups, show
                here.
              </T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }
  // A render opened from a side chat is not among this thread's own.
  const options = newestFirst.some((render) => render.attachmentId === shown.attachmentId)
    ? newestFirst
    : [shown, ...newestFirst];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center border-b border-border/60 px-2 py-1.5">
        <Select
          value={shown.attachmentId}
          onValueChange={(attachmentId) => {
            const render = options.find((option) => option.attachmentId === attachmentId);
            if (render) useRightPanelStore.getState().openHtmlRender(props.threadRef, render);
          }}
        >
          <SelectTrigger
            aria-label={gt`Artifact`}
            size="compact"
            variant="ghost"
            className="w-auto max-w-full min-w-0"
          >
            <SelectValue>
              <span className="truncate">{shown.title}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            {options.map((render) => (
              <SelectItem key={render.attachmentId} value={render.attachmentId}>
                <span className="truncate">{render.title}</span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        <HtmlRenderFrame
          key={shown.attachmentId}
          environmentId={props.environmentId}
          htmlRender={shown}
          threadRef={props.threadRef}
          eager
        />
      </div>
    </div>
  );
}
