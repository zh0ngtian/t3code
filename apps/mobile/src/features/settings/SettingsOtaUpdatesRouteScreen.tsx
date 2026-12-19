import {
  Button,
  Form,
  Host,
  HStack,
  LabeledContent,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
} from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  autocorrectionDisabled,
  contentShape,
  disabled,
  foregroundStyle,
  frame,
  keyboardType,
  labelsHidden,
  listRowInsets,
  multilineTextAlignment,
  opacity,
  pickerStyle,
  scrollDismissesKeyboard,
  shapes,
  submitLabel,
  tag,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, PlatformColor } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { appUpdateSettings } from "../updates/app-update-settings";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  runAppUpdateCheck,
} from "../updates/app-updates";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsOtaUpdatesRouteScreen() {
  return appUpdateSettings ? <AppUpdateSettingsForm native={appUpdateSettings} /> : null;
}

type UpdateSource = "default" | "custom";

const secondaryText = [foregroundStyle(PlatformColor("label")), opacity(0.65)];
const fieldRow = [listRowInsets({ leading: 16, trailing: 16, top: 4, bottom: 4 })];

function AppUpdateSettingsForm(props: { readonly native: NonNullable<typeof appUpdateSettings> }) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const [settings, setSettings] = useState(() => props.native.getSettings());
  const [draft, setDraft] = useState(settings.preferences);
  const url = useNativeState(settings.preferences.url);
  const channel = useNativeState(settings.preferences.channel);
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
  const checkDisabled =
    busy || dirty || !isAppUpdateCheckAvailable(undefined, settings.sourceChanged);

  function save() {
    const next = props.native.save(custom, draft.url, draft.channel, draft.autoCheck);
    if (!next) {
      Dialog.alert(
        gt`Invalid update configuration`,
        gt`Enter an HTTPS server address and a channel using letters, numbers, periods, underscores, or hyphens.`,
      );
      return;
    }

    Keyboard.dismiss();
    url.set(next.preferences.url);
    channel.set(next.preferences.channel);
    setSettings(next);
    setDraft(next.preferences);
    setSource(next.preferences.url ? "custom" : "default");
    setCheckState("idle");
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

  const restartNote = settings.restartNeeded ? (
    <Text
      modifiers={secondaryText}
    >{gt`Fully quit and reopen the app to apply your update settings.`}</Text>
  ) : null;
  const fieldModifiers = [
    frame({ minHeight: 44 }),
    contentShape(shapes.rectangle()),
    multilineTextAlignment("trailing"),
    autocorrectionDisabled(),
    textInputAutocapitalization("never"),
    submitLabel("done"),
    disabled(busy),
  ];

  return (
    <SettingsScreen
      title={gt`OTA updates`}
      confirm={dirty ? { label: gt`Save`, onPress: save, disabled: busy } : undefined}
    >
      <NativeScrollViewMarker style={{ flex: 1 }}>
        <Host style={{ flex: 1 }} colorScheme={themeAppearance}>
          <Form modifiers={[scrollDismissesKeyboard("interactively")]}>
            <Section footer={status ? <Text modifiers={secondaryText}>{status}</Text> : null}>
              <Toggle
                label={gt`Automatically check for updates`}
                isOn={draft.autoCheck}
                onIsOnChange={(autoCheck) => setDraft((current) => ({ ...current, autoCheck }))}
                modifiers={[accessibilityElement("combine"), disabled(busy)]}
              />
              <Button onPress={() => void checkForUpdate()} modifiers={[disabled(checkDisabled)]}>
                <HStack>
                  <Text
                    modifiers={checkDisabled ? secondaryText : undefined}
                  >{gt`Check for updates`}</Text>
                  <Spacer />
                  {busy ? <ProgressView /> : null}
                </HStack>
              </Button>
            </Section>
            <Section
              header={<Text modifiers={secondaryText}>{gt`Update source`}</Text>}
              footer={custom ? null : restartNote}
            >
              <Picker<UpdateSource>
                label={gt`Update source`}
                selection={source}
                onSelectionChange={setSource}
                modifiers={[pickerStyle("inline"), labelsHidden(), disabled(busy)]}
              >
                <Text modifiers={[tag("default")]}>{gt`Build default`}</Text>
                <Text modifiers={[tag("custom")]}>{gt`Custom server`}</Text>
              </Picker>
            </Section>
            {custom ? (
              <Section
                header={<Text modifiers={secondaryText}>{gt`Server configuration`}</Text>}
                footer={
                  restartNote ?? (
                    <Text
                      modifiers={secondaryText}
                    >{gt`After saving, quit and reopen the app to use the new settings.`}</Text>
                  )
                }
              >
                <LabeledContent label={gt`Server address`} modifiers={fieldRow}>
                  <TextField
                    text={url}
                    placeholder="https://ota.example.com"
                    onTextChange={(value) => setDraft((current) => ({ ...current, url: value }))}
                    modifiers={[...fieldModifiers, keyboardType("url")]}
                  />
                </LabeledContent>
                <LabeledContent label={gt`Update channel`} modifiers={fieldRow}>
                  <TextField
                    text={channel}
                    placeholder="nightly"
                    onTextChange={(value) =>
                      setDraft((current) => ({ ...current, channel: value }))
                    }
                    modifiers={fieldModifiers}
                  />
                </LabeledContent>
              </Section>
            ) : null}
          </Form>
        </Host>
      </NativeScrollViewMarker>
    </SettingsScreen>
  );
}
