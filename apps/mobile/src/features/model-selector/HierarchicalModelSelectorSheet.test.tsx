import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { buildModelOptions } from "../../lib/modelOptions";

const { mockRegistry, mockConfigsAtom, mockPreferencesAtom, getRegistryContext } = await vi.hoisted(
  async () => {
    const React = await import("react");
    const EffectReactivity = await import("effect/reactivity");
    const configsMap = new Map<EnvironmentId, ServerConfig>();
    const configsAtom = { key: "configs", current: configsMap };
    const prefsAtom = {
      key: "prefs",
      current: EffectReactivity.AsyncResult.success({ modelFavorites: [] }),
    };
    const registry = {
      get: (atom: { current: unknown }) => atom.current,
    };
    const ctx = React.createContext(registry);
    return {
      mockRegistry: registry,
      mockConfigsAtom: configsAtom,
      mockPreferencesAtom: prefsAtom,
      getRegistryContext: () => ctx,
    };
  },
);

const FakeRegistryContext = getRegistryContext();

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: ({
    children,
    disabled,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
    onPress?: () => void;
  }) => (
    <button
      type="button"
      disabled={disabled}
      aria-label={accessibilityLabel}
      data-role={accessibilityRole}
      data-selected={String(Boolean(accessibilityState?.selected ?? accessibilityState?.checked))}
      onClick={() => {
        if (!disabled) onPress?.();
      }}
    >
      {children}
    </button>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    value,
    placeholder,
    onChangeText,
  }: {
    value?: string;
    placeholder?: string;
    onChangeText?: (value: string) => void;
  }) => (
    <input
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
  View: ({
    children,
    style,
    ...rest
  }: {
    children?: ReactNode;
    style?: { maxHeight?: number };
    [key: string]: unknown;
  }) => (
    <div
      data-testid={rest["data-testid"] as string | undefined}
      data-step={rest["data-step"] as string | undefined}
      data-detent={rest["data-detent"] as string | undefined}
      data-max-height={style?.maxHeight !== undefined ? String(style.maxHeight) : undefined}
    >
      {children}
    </div>
  ),
  useWindowDimensions: () => ({ width: 412, height: 900 }),
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  FadeIn: { duration: () => undefined },
  LinearTransition: { duration: () => undefined },
  useReducedMotion: () => false,
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 16, left: 0 }),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: () => Promise.resolve(),
}));

vi.mock("@effect/atom-react", () => ({
  RegistryContext: getRegistryContext(),
  useAtomMount: () => {},
  useAtomValue: (atom: { current: unknown }) => atom.current,
}));

vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { provider?: string }) => <span>{provider}</span>,
  ProviderInstanceIcon: ({ displayName }: { displayName: string }) => <span>{displayName}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({
    value,
    accessibilityLabel,
    onValueChange,
  }: {
    value: boolean;
    accessibilityLabel?: string;
    onValueChange: (value: boolean) => void;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={() => onValueChange(!value)}>
      {String(value)}
    </button>
  ),
}));
vi.mock("../../lib/appState", () => ({
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: () => null,
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: mockPreferencesAtom,
}));
vi.mock("../../state/provider-workspace-snapshot-refresh", () => ({
  providerWorkspaceSnapshotRefresh: () => ({}),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: null }),
}));
vi.mock("../../state/server", () => ({
  environmentServerConfigsAtom: mockConfigsAtom,
  serverEnvironment: {
    refreshProviders: {},
    updateSettings: {},
    providerRuntimeModeLimits: () => null,
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => () => Promise.resolve(AsyncResult.success({})),
}));

import { HierarchicalModelSelectorSheet } from "./HierarchicalModelSelectorSheet";

function seedServerConfig(): { envId: EnvironmentId; config: ServerConfig } {
  const envId = EnvironmentId.make("env-test");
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
  const config = {
    environment: { capabilities: { modelCatalogRefresh: false } },
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      favorites: [],
      providerInstances: {
        ...DEFAULT_SERVER_SETTINGS.providerInstances,
        [ProviderInstanceId.make("antigravity")]: {
          driver: ProviderDriverKind.make("antigravity"),
          enabled: true,
        },
      },
    },
    providers: [
      {
        instanceId: "antigravity",
        driver: "antigravity",
        displayName: "Anayet_Main",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated", email: "main@antigravity.test" },
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isDefault: true,
            isCustom: false,
            capabilities: thinkingCaps,
          },
          {
            slug: "orchestrator-hydrogen",
            name: "Orchestrator (Hydrogen)",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: "codex",
        driver: "codex",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gpt-6-sol",
            name: "GPT-6-Sol",
            isDefault: true,
            isCustom: false,
            capabilities: thinkingCaps,
          },
        ],
      },
    ],
  } as unknown as ServerConfig;
  mockConfigsAtom.current = new Map([[envId, config]]);
  return { envId, config };
}

describe("HierarchicalModelSelectorSheet UI", () => {
  it("renders compact 45% bottom sheet at Select Provider and applies on model + thinking taps (no CTA)", async () => {
    const { envId, config } = seedServerConfig();
    const allModelOptions = buildModelOptions(config, null, undefined, null);
    const onCommit = vi.fn();
    const onClose = vi.fn();

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(
          <FakeRegistryContext value={mockRegistry}>
            <HierarchicalModelSelectorSheet
              entryMode="new-thread"
              environmentId={envId}
              projectId={null}
              cwd={null}
              allModelOptions={allModelOptions}
              selectedModel={{
                instanceId: ProviderInstanceId.make("antigravity"),
                model: "gemini-4-neon",
              }}
              prompt=""
              runtimeMode="full-access"
              onCommit={onCommit}
              onClose={onClose}
            />
          </FakeRegistryContext>,
        );
      });

      const sheetRoot = container.querySelector(
        '[data-testid="mobile-hierarchical-model-selector"]',
      );
      expect(sheetRoot?.getAttribute("data-step")).toBe("providers");
      expect(sheetRoot?.getAttribute("data-detent")).toBe("0.45");
      // 900px viewport * 0.45 = 405px compact bottom sheet
      expect(sheetRoot?.getAttribute("data-max-height")).toBe("405");
      expect(container.textContent).toContain("Select Provider");
      expect(container.textContent).toContain("1 account · 2 models");

      // Select Codex provider -> transitions to 55% Detail view (900 * 0.55 = 495px)
      const codexBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Codex"),
      )!;
      await act(() => codexBtn.click());

      expect(sheetRoot?.getAttribute("data-step")).toBe("detail");
      expect(sheetRoot?.getAttribute("data-detent")).toBe("0.55");
      expect(sheetRoot?.getAttribute("data-max-height")).toBe("495");
      expect(onCommit).not.toHaveBeenCalled();
      // The redundant bottom CTA is gone.
      expect(
        Array.from(container.querySelectorAll("button")).some((btn) =>
          btn.textContent?.includes("Use GPT-6-Sol"),
        ),
      ).toBe(false);

      // Tapping a thinking-capable model selects it and auto-advances to Thinking.
      const gptRadio = Array.from(container.querySelectorAll("button")).find(
        (btn) =>
          btn.getAttribute("data-role") === "radio" && btn.textContent?.includes("GPT-6-Sol"),
      )!;
      await act(() => gptRadio.click());
      expect(onCommit).not.toHaveBeenCalled();

      // Picking the reasoning level applies the selection and closes.
      const highOption = Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.getAttribute("data-role") === "radio" && btn.textContent?.includes("High"),
      )!;
      await act(() => highOption.click());

      expect(onCommit).toHaveBeenCalledOnce();
      expect(onCommit.mock.calls[0]?.[0].selection).toEqual({
        instanceId: "codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("opens existing thread at Model step without redundant banner/account box and applies non-thinking models on tap", async () => {
    const { envId, config } = seedServerConfig();
    const committed = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
    };
    const allModelOptions = buildModelOptions(config, committed, undefined, null);
    const onCommit = vi.fn();
    const onClose = vi.fn();

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(
          <FakeRegistryContext value={mockRegistry}>
            <HierarchicalModelSelectorSheet
              entryMode="existing-thread"
              environmentId={envId}
              projectId={null}
              cwd={null}
              allModelOptions={allModelOptions}
              allowedInstanceIds={new Set([ProviderInstanceId.make("antigravity")])}
              selectedModel={committed}
              prompt=""
              runtimeMode="full-access"
              hasActiveTurn
              onCommit={onCommit}
              onClose={onClose}
            />
          </FakeRegistryContext>,
        );
      });

      const sheetRoot = container.querySelector(
        '[data-testid="mobile-hierarchical-model-selector"]',
      );
      expect(sheetRoot?.getAttribute("data-step")).toBe("detail");
      expect(sheetRoot?.getAttribute("data-detent")).toBe("0.55");
      expect(container.textContent).not.toContain("Turn in progress");

      // Back arrow returns to Select Provider without committing
      const backBtn = container.querySelector(
        'button[aria-label="Back to providers"]',
      ) as HTMLButtonElement;
      await act(() => backBtn.click());
      expect(sheetRoot?.getAttribute("data-step")).toBe("providers");
      expect(onCommit).not.toHaveBeenCalled();

      const antigravityBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("antigravity"),
      )!;
      await act(() => antigravityBtn.click());
      expect(sheetRoot?.getAttribute("data-step")).toBe("detail");

      // Account details live on the Account tab, not in a duplicate box on the Model tab
      const accountTab = Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.getAttribute("data-role") === "tab" && btn.textContent === "Account",
      )!;
      await act(() => accountTab.click());
      expect(container.textContent).toContain("Anayet_Main");
      expect(container.textContent).toContain("main@antigravity.test");

      const modelTab = Array.from(container.querySelectorAll("button")).find(
        (btn) => btn.getAttribute("data-role") === "tab" && btn.textContent === "Model",
      )!;
      await act(() => modelTab.click());

      // Orchestrator (Hydrogen) has no thinking controls, so tapping it applies immediately
      const hydrogenRadio = Array.from(container.querySelectorAll("button")).find(
        (btn) =>
          btn.getAttribute("data-role") === "radio" &&
          btn.textContent?.includes("Orchestrator (Hydrogen)"),
      )!;
      await act(() => hydrogenRadio.click());
      expect(onCommit).toHaveBeenCalledOnce();
      expect(onCommit.mock.calls[0]?.[0].selection).toMatchObject({
        instanceId: "antigravity",
        model: "orchestrator-hydrogen",
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
