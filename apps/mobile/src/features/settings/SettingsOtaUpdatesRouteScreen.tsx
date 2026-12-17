import { useNavigation } from "@react-navigation/native";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ConnectionFormField } from "../connection/ConnectionFormField";
import { appUpdateSettings } from "../updates/app-update-settings";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  runAppUpdateCheck,
} from "../updates/app-updates";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function SettingsAdvancedRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();

  return (
    <SettingsScreen title={gt`Advanced`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="px-5 py-4"
      >
        <SettingsSection>
          <SettingsRow
            icon="arrow.clockwise"
            label={gt`OTA updates`}
            onPress={() => navigation.navigate("SettingsOtaUpdates")}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function SettingsOtaUpdatesRouteScreen() {
  return appUpdateSettings ? <AppUpdateSettingsForm native={appUpdateSettings} /> : null;
}

type UpdateSource = "default" | "custom";

function AppUpdateSettingsForm(props: { readonly native: NonNullable<typeof appUpdateSettings> }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState(() => props.native.getSettings());
  const [draft, setDraft] = useState(settings.preferences);
  const [source, setSource] = useState<UpdateSource>(
    settings.preferences.url ? "custom" : "default",
  );
  const [checkState, setCheckState] = useState<AppUpdateCheckState>("idle");
  const checking = useRef(false);
  const custom = source === "custom";
  const saved = settings.preferences;
  const dirty =
    custom !== Boolean(saved.url) ||
    (custom && (draft.url !== saved.url || draft.channel !== saved.channel)) ||
    draft.autoCheck !== saved.autoCheck;
  const busy =
    checkState === "checking" || checkState === "downloading" || checkState === "restarting";

  function applySettings(next: typeof settings) {
    setSettings(next);
    setDraft(next.preferences);
    setSource(next.preferences.url ? "custom" : "default");
    setCheckState("idle");
    Keyboard.dismiss();
  }

  function save() {
    const next = props.native.save(custom, draft.url, draft.channel, draft.autoCheck);
    if (next) applySettings(next);
    else {
      Dialog.alert(
        gt`Invalid update configuration`,
        gt`Enter an HTTPS server address and a channel using letters, numbers, periods, underscores, or hyphens.`,
      );
    }
  }

  async function checkForUpdate() {
    if (checking.current) return;
    checking.current = true;
    await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => Dialog.alert(gt`Update failed`, message),
        onStateChange: setCheckState,
      }),
    );
    checking.current = false;
  }

  const status = {
    idle: null,
    checking: gt`Checking…`,
    downloading: gt`Downloading…`,
    ready: gt`Update ready`,
    restarting: gt`Restarting…`,
    current: gt`Up to date`,
  }[checkState];

  return (
    <SettingsScreen title={gt`OTA updates`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt`Update source`}>
          <View className="gap-3 px-4 pb-2 pt-4">
            <SegmentedControl<UpdateSource>
              options={[
                { label: gt`Build default`, value: "default" },
                { label: gt`Custom server`, value: "custom" },
              ]}
              selected={source}
              onSelect={setSource}
            />
            <ConnectionFormField
              label={gt`Server address`}
              placeholder="https://ota.example.com"
              keyboardType="url"
              value={custom ? draft.url : settings.defaultURL}
              editable={custom && !busy}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(url) => setDraft((current) => ({ ...current, url }))}
            />
            <ConnectionFormField
              label={gt`Update channel`}
              placeholder={custom ? "nightly" : gt`Build default`}
              value={custom ? draft.channel : settings.defaultChannel}
              editable={custom && !busy}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(channel) => setDraft((current) => ({ ...current, channel }))}
            />
          </View>
          <ListToggleRow
            label={gt`Automatically check for updates`}
            value={draft.autoCheck}
            disabled={busy}
            onValueChange={(autoCheck) => setDraft((current) => ({ ...current, autoCheck }))}
          />
        </SettingsSection>
        {settings.restartNeeded ? (
          <AppText accessibilityLiveRegion="polite" className="px-2 text-sm text-foreground-muted">
            {gt`Fully quit and reopen the app to apply your update settings.`}
          </AppText>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {dirty ? <Button label={gt`Save`} tone="primary" disabled={busy} onPress={save} /> : null}
          <Button
            label={gt`Check for updates`}
            tone={dirty ? "secondary" : "primary"}
            disabled={dirty || !isAppUpdateCheckAvailable()}
            loading={busy}
            onPress={() => void checkForUpdate()}
          />
          <Button
            label={gt`Restore default settings`}
            disabled={busy}
            onPress={() => applySettings(props.native.reset())}
          />
        </View>
        {status ? (
          <AppText accessibilityLiveRegion="polite" className="px-2 text-sm text-foreground-muted">
            {status}
          </AppText>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
