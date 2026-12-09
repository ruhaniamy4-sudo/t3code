import * as Notifications from "expo-notifications";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import {
  hydrateBubbleNotificationPreferences,
  setBubbleNotificationPreferences,
  useBubbleNotificationPreferences,
} from "./bubbleNotificationsPrefs";
import {
  canDrawAndroidFloatingBubble,
  hideAndroidFloatingBubble,
  requestAndroidOverlayPermission,
  supportsAndroidFloatingBubble,
  supportsAndroidLocalSmartNotifications,
} from "./nativeBridge";

export function BubbleNotificationsSettingsSection() {
  const gt = useGT();
  const prefs = useBubbleNotificationPreferences();
  const [overlayGranted, setOverlayGranted] = useState(() => canDrawAndroidFloatingBubble());
  const awaitingOverlayGrantRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates stored preferences and refreshes Android overlay permission when returning from system Settings
  useEffect(() => {
    void hydrateBubbleNotificationPreferences();
    if (Platform.OS !== "android") return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        const granted = canDrawAndroidFloatingBubble();
        setOverlayGranted(granted);
        if (granted && awaitingOverlayGrantRef.current) {
          awaitingOverlayGrantRef.current = false;
          setBubbleNotificationPreferences({ floatingBubbleEnabled: true });
        }
      }
    });
    return () => sub.remove();
  }, []);

  if (Platform.OS !== "android") {
    return null;
  }

  const localSmartSupported = supportsAndroidLocalSmartNotifications();
  const bubbleSupported = supportsAndroidFloatingBubble();

  const handleSmartNotificationsChange = async (enabled: boolean) => {
    if (enabled) {
      const current = await Notifications.getPermissionsAsync().catch(() => null);
      if (current && !current.granted) {
        const requested = await Notifications.requestPermissionsAsync().catch(() => null);
        if (!requested?.granted) {
          Dialog.alert(
            gt`Notification permission needed`,
            gt`Enable notifications in system Settings to receive local smart agent alerts.`,
            [
              { text: gt`Cancel`, style: "cancel" },
              { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
            ],
          );
          return;
        }
      }
    }
    setBubbleNotificationPreferences({ smartNotificationsEnabled: enabled });
  };

  const handleFloatingBubbleChange = (enabled: boolean) => {
    if (!enabled) {
      setBubbleNotificationPreferences({ floatingBubbleEnabled: false });
      hideAndroidFloatingBubble();
      return;
    }

    const grantedNow = canDrawAndroidFloatingBubble();
    setOverlayGranted(grantedNow);
    if (!grantedNow) {
      Dialog.alert(
        gt`Allow display over other apps`,
        gt`Grant overlay permission so the T3 floating bubble can appear over other apps while agents work in the background.`,
        [
          {
            text: gt`Cancel`,
            style: "cancel",
            onPress: () => {
              awaitingOverlayGrantRef.current = false;
            },
          },
          {
            text: gt`Open Settings`,
            onPress: () => {
              awaitingOverlayGrantRef.current = true;
              requestAndroidOverlayPermission();
            },
          },
        ],
      );
      return;
    }
    setBubbleNotificationPreferences({ floatingBubbleEnabled: true });
  };

  return (
    <SettingsSection title={gt`Smart alerts and floating bubble`}>
      <SettingsSwitchRow
        icon="bell.badge"
        label={gt`Local smart notifications`}
        subtitle={gt`Alert when tasks finish, fail, or need approval over direct connections`}
        disabled={!localSmartSupported}
        value={localSmartSupported && prefs.smartNotificationsEnabled}
        onValueChange={(enabled) => void handleSmartNotificationsChange(enabled)}
      />
      <SettingsSwitchRow
        icon="arrow.uturn.forward"
        label={gt`Notification direct reply`}
        subtitle={gt`Reply to agents and approve actions directly from the notification shade`}
        disabled={!localSmartSupported || !prefs.smartNotificationsEnabled}
        value={localSmartSupported && prefs.smartNotificationsEnabled && prefs.directReplyEnabled}
        onValueChange={(enabled) =>
          setBubbleNotificationPreferences({ directReplyEnabled: enabled })
        }
      />
      <SettingsSwitchRow
        icon="bubble.left.and.bubble.right"
        label={gt`Floating system bubble`}
        subtitle={
          overlayGranted
            ? gt`Shows a draggable T3 bubble over other apps when agents run in the background`
            : gt`Requires Android display over other apps permission`
        }
        disabled={!bubbleSupported}
        value={bubbleSupported && overlayGranted && prefs.floatingBubbleEnabled}
        onValueChange={handleFloatingBubbleChange}
      />
      {bubbleSupported ? (
        <SettingsRow
          icon="bolt.circle"
          label={gt`Overlay permission`}
          value={overlayGranted ? gt`Allowed` : gt`Off`}
          onPress={() => {
            requestAndroidOverlayPermission();
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
