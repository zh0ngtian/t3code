import type {
  ProviderOptionSelection,
  ProviderOptionSelectionValue,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SymbolView } from "../../components/ui/AppSymbol";

export function LinkedThreadModelPickerModal(props: {
  readonly visible: boolean;
  readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability>;
  readonly currentSelection: ModelSelection | null;
  readonly saving: boolean;
  readonly onSelect: (selection: ModelSelection) => Promise<void>;
  readonly onClose: () => void;
}) {
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      {props.visible ? <LinkedThreadModelPickerBody {...props} /> : null}
    </Modal>
  );
}

function LinkedThreadModelPickerBody(props: {
  readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability>;
  readonly currentSelection: ModelSelection | null;
  readonly saving: boolean;
  readonly onSelect: (selection: ModelSelection) => Promise<void>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const initialProviderId =
    props.currentSelection?.instanceId ?? props.providers[0]?.providerInstanceId ?? null;
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(initialProviderId);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(
    props.currentSelection?.model ?? null,
  );
  const [optionValues, setOptionValues] = useState<Record<string, ProviderOptionSelectionValue>>(
    () => {
      const initial: Record<string, ProviderOptionSelectionValue> = {};
      for (const opt of props.currentSelection?.options ?? []) {
        initial[opt.id] = opt.value;
      }
      return initial;
    },
  );

  const activeProvider =
    props.providers.find((p) => p.providerInstanceId === selectedProviderId) ??
    props.providers[0] ??
    null;
  const activeModel =
    activeProvider?.models.find((m) => m.id === selectedModelId) ??
    activeProvider?.models[0] ??
    null;
  const modelOptions = activeModel?.options ?? [];

  const handleConfirm = async () => {
    if (!activeProvider || !activeModel) return;
    const selections: ProviderOptionSelection[] = [];
    for (const descriptor of modelOptions) {
      const value = optionValues[descriptor.id] ?? descriptor.default;
      if (value !== undefined) {
        selections.push({ id: descriptor.id, value });
      }
    }
    await props.onSelect({
      instanceId: activeProvider.providerInstanceId,
      model: activeModel.id,
      ...(selections.length > 0 ? { options: selections } : {}),
    });
  };

  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: 18, paddingBottom: Math.max(insets.bottom, 14) }}
    >
      <View className="flex-row items-center justify-between border-b border-border-subtle px-4 pb-3">
        <Text className="font-t3-semibold text-base text-foreground">{gt`Model & Options`}</Text>
        <Button size="compact" tone="text" label={gt`Close`} onPress={props.onClose} />
      </View>
      {props.providers.length === 0 ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-foreground-muted">
            {gt`No provider catalog available from this remote environment.`}
          </Text>
        </View>
      ) : (
        <ScrollView className="flex-1" contentContainerClassName="gap-5 px-4 py-4">
          <View className="gap-2">
            <Text className="font-t3-medium text-xs uppercase text-foreground-muted">
              {gt`Provider`}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {props.providers.map((provider) => {
                const selected = provider.providerInstanceId === activeProvider?.providerInstanceId;
                return (
                  <Pressable
                    key={provider.providerInstanceId}
                    onPress={() => {
                      setSelectedProviderId(provider.providerInstanceId);
                      setSelectedModelId(provider.models[0]?.id ?? null);
                    }}
                    className={
                      selected
                        ? "rounded-full bg-primary px-3.5 py-2"
                        : "rounded-full border border-border bg-card px-3.5 py-2"
                    }
                  >
                    <Text
                      className={
                        selected
                          ? "font-t3-medium text-xs text-primary-foreground"
                          : "font-t3-medium text-xs text-foreground"
                      }
                    >
                      {provider.displayName ?? provider.driverKind}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {activeProvider ? (
            <View className="gap-2">
              <Text className="font-t3-medium text-xs uppercase text-foreground-muted">
                {gt`Model`}
              </Text>
              <View className="overflow-hidden rounded-2xl border border-border bg-card">
                {activeProvider.models.map((model, index) => {
                  const selected = model.id === activeModel?.id;
                  return (
                    <Pressable
                      key={model.id}
                      onPress={() => setSelectedModelId(model.id)}
                      className={`flex-row items-center justify-between px-3.5 py-3 active:opacity-70 ${
                        index > 0 ? "border-t border-border-subtle" : ""
                      }`}
                    >
                      <View className="min-w-0 flex-1 gap-0.5 pr-2">
                        <Text numberOfLines={1} className="font-t3-medium text-sm text-foreground">
                          {model.label ?? model.id}
                        </Text>
                        {model.label && model.label !== model.id ? (
                          <Text numberOfLines={1} className="text-xs text-foreground-muted">
                            {model.id}
                          </Text>
                        ) : null}
                      </View>
                      {selected ? (
                        <SymbolView
                          name="checkmark"
                          size={15}
                          tintColorClassName="accent-primary"
                          type="monochrome"
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {modelOptions.length > 0 ? (
            <View className="gap-3">
              <Text className="font-t3-medium text-xs uppercase text-foreground-muted">
                {gt`Options`}
              </Text>
              {modelOptions.map((descriptor) => {
                const currentValue = optionValues[descriptor.id] ?? descriptor.default;
                return (
                  <View key={descriptor.id} className="gap-1.5">
                    <Text className="text-xs font-t3-medium text-foreground">{descriptor.id}</Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {descriptor.values.map((val) => {
                        const selected = currentValue === val;
                        return (
                          <Pressable
                            key={String(val)}
                            onPress={() =>
                              setOptionValues((prev) => ({ ...prev, [descriptor.id]: val }))
                            }
                            className={
                              selected
                                ? "rounded-full bg-primary px-3 py-1.5"
                                : "rounded-full border border-border bg-card px-3 py-1.5"
                            }
                          >
                            <Text
                              className={
                                selected
                                  ? "text-xs text-primary-foreground"
                                  : "text-xs text-foreground"
                              }
                            >
                              {String(val)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </ScrollView>
      )}
      <View className="border-t border-border-subtle px-4 pt-3">
        <Button
          tone="primary"
          label={gt`Apply model`}
          loading={props.saving}
          disabled={props.saving || !activeProvider || !activeModel}
          onPress={() => void handleConfirm()}
        />
      </View>
    </View>
  );
}
