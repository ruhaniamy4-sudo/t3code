import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import type { WebSelectorEntryMode } from "./hierarchicalModelSelector.logic";
import type { ModelEsque } from "./providerIconUtils";
import { ProviderModelPicker } from "./ProviderModelPicker";

const antigravityPrimaryId = ProviderInstanceId.make("antigravity");
const antigravityStudioId = ProviderInstanceId.make("antigravity_studio");
const codexId = ProviderInstanceId.make("codex");

const thinkingCaps = createModelCapabilities({
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Thinking",
      type: "select",
      role: "reasoning",
      currentValue: "medium",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
      ],
    },
  ],
});

const providers: ReadonlyArray<ServerProvider> = [
  {
    instanceId: antigravityPrimaryId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Anayet_Primary",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "primary@antigravity.test" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
      {
        slug: "orchestrator-hydrogen",
        name: "Orchestrator (Hydrogen)",
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: antigravityStudioId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Anayet_Studio",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "studio@antigravity.test" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
    ],
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gpt-6-sol",
        name: "GPT-6-Sol",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
    ],
    slashCommands: [],
    skills: [],
  },
];

const entries = deriveProviderInstanceEntries(providers);
const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>(
  entries.map((entry) => [
    entry.instanceId,
    entry.models.map((model) => ({
      slug: model.slug,
      name: model.name,
      ...(model.isDefault ? { isDefault: true } : {}),
    })),
  ]),
);

function Harness(props: {
  readonly entryMode: WebSelectorEntryMode;
  readonly hasActiveTurn?: boolean;
}) {
  const [committed, setCommitted] = useState<{
    instanceId: ProviderInstanceId;
    model: string;
    options: ReadonlyArray<ProviderOptionSelection>;
  }>({
    instanceId: antigravityPrimaryId,
    model: "gemini-4-neon",
    options: [{ id: "reasoningEffort", value: "medium" }],
  });

  return (
    <div>
      <output aria-label="Committed state">
        {`${committed.instanceId}:${committed.model}:${JSON.stringify(committed.options)}`}
      </output>
      <ProviderModelPicker
        environmentId={null}
        isComposerOwned
        activeInstanceId={committed.instanceId}
        model={committed.model}
        lockedProvider={
          props.entryMode === "existing-thread" ? ProviderDriverKind.make("antigravity") : null
        }
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        triggerAriaLabel="Model selector trigger"
        onInstanceModelChange={() => {}}
        hierarchical={{
          entryMode: props.entryMode,
          activeModelOptions: committed.options,
          hasActiveTurn: props.hasActiveTurn,
          onCommit: ({ instanceId, model, options }) => {
            setCommitted({ instanceId, model, options });
          },
        }}
      />
    </div>
  );
}

it("walks Provider -> Account -> Model -> Thinking in a compact anchored popover on new threads and commits atomically", async () => {
  await using screen = await render(<Harness entryMode="new-thread" />);
  await page.getByRole("button", { name: "Model selector trigger" }).click();

  const popover = page.getByTestId("web-hierarchical-model-selector");
  await expect.element(popover).toBeVisible();
  expect(popover.element().getAttribute("data-step")).toBe("providers");
  // Compact popover width (never full-screen takeover)
  expect(popover.element().getBoundingClientRect().width).toBeLessThan(480);

  await expect.element(page.getByText("Select Provider")).toBeVisible();
  await expect.element(page.getByText("2 accounts · 2 models")).toBeVisible();

  await page.getByRole("button", { name: /Antigravity, 2 accounts/ }).click();
  expect(popover.element().getAttribute("data-step")).toBe("detail");
  await expect
    .element(page.getByRole("tab", { name: "Account" }))
    .toHaveAttribute("aria-selected", "true");

  // Pick second connected account -> moves to Model tab
  await page.getByRole("radio", { name: /Anayet_Studio/ }).click();
  await expect
    .element(page.getByRole("tab", { name: "Model" }))
    .toHaveAttribute("aria-selected", "true");

  // Open Thinking tab and stage High -> still uncommitted before CTA click
  await page.getByRole("tab", { name: "Thinking" }).click();
  await page.getByRole("radio", { name: /High/ }).click();
  await expect
    .element(screen.getByRole("status", { name: "Committed state" }))
    .toHaveTextContent('antigravity:gemini-4-neon:[{"id":"reasoningEffort","value":"medium"}]');

  // Atomic CTA commit
  await page.getByRole("button", { name: "Use Gemini 4 Neon" }).click();
  await expect.element(popover).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Committed state" }))
    .toHaveTextContent(
      'antigravity_studio:gemini-4-neon:[{"id":"reasoningEffort","value":"high"}]',
    );
});

it("opens existing thread at Model step, cancels cleanly via Escape/X with zero mutation, and guards active turns", async () => {
  await using screen = await render(<Harness entryMode="existing-thread" hasActiveTurn />);
  await page.getByRole("button", { name: "Model selector trigger" }).click();

  const popover = page.getByTestId("web-hierarchical-model-selector");
  expect(popover.element().getAttribute("data-step")).toBe("detail");
  await expect
    .element(page.getByRole("tab", { name: "Model" }))
    .toHaveAttribute("aria-selected", "true");

  // Stage Orchestrator (Hydrogen) -> Thinking tab disabled because model has null capabilities
  await page.getByRole("radio", { name: /Orchestrator \(Hydrogen\)/ }).click();
  await expect.element(page.getByRole("tab", { name: "Thinking" })).toBeDisabled();

  // First CTA press while active turn is running asks confirmation without mutating
  await page.getByRole("button", { name: "Use Orchestrator (Hydrogen)" }).click();
  await expect
    .element(page.getByText("Active turn running. Apply this selection to the next turn?"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("status", { name: "Committed state" }))
    .toHaveTextContent('antigravity:gemini-4-neon:[{"id":"reasoningEffort","value":"medium"}]');

  // Back arrow returns to Select Provider
  await page.getByRole("button", { name: "Back to providers" }).click();
  expect(popover.element().getAttribute("data-step")).toBe("providers");

  // Pressing Escape cancels cleanly with ZERO partial mutation
  await userEvent.keyboard("{Escape}");
  await expect.element(popover).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Committed state" }))
    .toHaveTextContent('antigravity:gemini-4-neon:[{"id":"reasoningEffort","value":"medium"}]');
});
