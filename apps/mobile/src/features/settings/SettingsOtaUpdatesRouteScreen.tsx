import { Form, Host, Section, Text, TextField, useNativeState } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  autocorrectionDisabled,
  contentShape,
  foregroundStyle,
  frame,
  keyboardType,
  listRowInsets,
  opacity,
  shapes,
  submitLabel,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, PlatformColor } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { appUpdateSettings } from "../updates/app-update-settings";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";

const secondaryText = [foregroundStyle(PlatformColor("label")), opacity(0.65)];

export function SettingsOtaUpdatesRouteScreen() {
  return appUpdateSettings ? <UpdateAddress native={appUpdateSettings} /> : null;
}

function UpdateAddress({ native }: { native: NonNullable<typeof appUpdateSettings> }) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const [settings, setSettings] = useState(() => native.getSettings());
  const { url, channel, autoCheck } = settings.preferences;
  const address = useNativeState(url);
  const [draft, setDraft] = useState(url);
  const value = draft.trim();
  const dirty = value !== url;

  function save() {
    const next = native.save(value !== "", value, channel || "stable", autoCheck);
    if (!next) {
      Dialog.alert(gt`Invalid update configuration`, gt`Enter a valid HTTPS address.`);
      return;
    }
    Keyboard.dismiss();
    address.set(next.preferences.url);
    setDraft(next.preferences.url);
    setSettings(next);
  }

  return (
    <SettingsScreen
      title={gt`OTA updates`}
      confirm={dirty ? { label: gt`Save`, onPress: save } : undefined}
    >
      <NativeScrollViewMarker style={{ flex: 1 }}>
        <Host style={{ flex: 1 }} colorScheme={themeAppearance}>
          <Form>
            <Section
              header={<Text modifiers={secondaryText}>{gt`Server address`}</Text>}
              footer={
                <Text modifiers={secondaryText}>
                  {settings.restartNeeded && !dirty
                    ? gt`Fully quit and reopen the app to apply your update settings.`
                    : gt`Leave blank to use the built-in update source.`}
                </Text>
              }
            >
              <TextField
                text={address}
                placeholder="https://ota.example.com"
                onTextChange={setDraft}
                modifiers={[
                  frame({ minHeight: 44 }),
                  contentShape(shapes.rectangle()),
                  listRowInsets({ top: 4, bottom: 4, leading: 16, trailing: 16 }),
                  accessibilityLabel(gt`Server address`),
                  keyboardType("url"),
                  autocorrectionDisabled(),
                  textInputAutocapitalization("never"),
                  submitLabel("done"),
                ]}
              />
            </Section>
          </Form>
        </Host>
      </NativeScrollViewMarker>
    </SettingsScreen>
  );
}
