import { StackActions, useNavigation } from "@react-navigation/native";
import type { LinkedRemoteEnvironmentInfo } from "@t3tools/client-runtime/linked-remote-catalog";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useAtomCommand } from "../../state/use-atom-command";
import { linkedThreadRouteParams } from "./linkedThreadRoute";

const SCRATCH_PROJECT = "__scratch__";

function makeClientRequestId(): string {
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface LaunchLinkedThreadTarget {
  readonly remote: LinkedRemoteEnvironmentInfo;
  readonly initialProjectId?: ProjectId | null;
}

export function LaunchLinkedThreadModal(props: {
  readonly target: LaunchLinkedThreadTarget | null;
  readonly onClose: () => void;
}) {
  const { target, onClose } = props;
  if (target === null) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <LaunchLinkedThreadModalBody
        key={`${target.remote.environmentId}:${target.initialProjectId ?? SCRATCH_PROJECT}`}
        target={target}
        onClose={onClose}
      />
    </Modal>
  );
}

function LaunchLinkedThreadModalBody(props: {
  readonly target: LaunchLinkedThreadTarget;
  readonly onClose: () => void;
}) {
  const { remote, initialProjectId } = props.target;
  const { catalog, viaEnvironmentId } = remote;
  const gt = useGT();
  const navigation = useNavigation();
  const launch = useAtomCommand(peerLinkEnvironment.remoteLaunchThread, { reportFailure: false });
  const activeProjects = catalog.projects.filter((project) => project.archivedAt == null);
  const [selectedProject, setSelectedProject] = useState<string>(
    initialProjectId ?? activeProjects[0]?.projectId ?? SCRATCH_PROJECT,
  );
  const [prompt, setPrompt] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLaunch = async () => {
    const trimmed = prompt.trim();
    const title = trimmed.slice(0, 72) || gt`New thread`;
    setSubmitting(true);
    setErrorText(null);
    try {
      const launched = await launch({
        environmentId: viaEnvironmentId,
        input: {
          environmentId: catalog.environmentId,
          ...(selectedProject === SCRATCH_PROJECT
            ? { scratch: true }
            : { projectId: selectedProject as ProjectId }),
          title,
          generateTitle: true,
          ...(trimmed !== "" ? { message: trimmed } : {}),
          clientRequestId: makeClientRequestId(),
        },
      });
      if (launched._tag === "Failure") {
        setErrorText(Cause.pretty(launched.cause));
        return;
      }
      props.onClose();
      navigation.dispatch(
        StackActions.push(
          "LinkedThread",
          linkedThreadRouteParams(
            { environmentId: catalog.environmentId, threadId: launched.value.threadId },
            { viaEnvironmentId, label: catalog.label },
            title,
          ),
        ),
      );
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="flex-1 justify-end bg-black/40 p-4"
    >
      <View className="gap-3 rounded-3xl border border-border bg-card p-4">
        <Text className="font-t3-medium text-base text-foreground">
          {gt`New thread on ${{ label: catalog.label }}`}
        </Text>
        <View className="flex-row flex-wrap gap-1.5">
          {activeProjects.map((project) => {
            const active = selectedProject === project.projectId;
            return (
              <Pressable
                key={project.projectId}
                onPress={() => setSelectedProject(project.projectId)}
                className={
                  active
                    ? "rounded-full bg-primary px-2.5 py-1"
                    : "rounded-full border border-border px-2.5 py-1"
                }
              >
                <Text
                  className={
                    active ? "text-xs text-primary-foreground" : "text-xs text-foreground-muted"
                  }
                >
                  {project.title}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => setSelectedProject(SCRATCH_PROJECT)}
            className={
              selectedProject === SCRATCH_PROJECT
                ? "rounded-full bg-primary px-2.5 py-1"
                : "rounded-full border border-border px-2.5 py-1"
            }
          >
            <Text
              className={
                selectedProject === SCRATCH_PROJECT
                  ? "text-xs text-primary-foreground"
                  : "text-xs text-foreground-muted"
              }
            >
              <T>Scratch</T>
            </Text>
          </Pressable>
        </View>
        <TextInput
          multiline
          autoFocus
          value={prompt}
          onChangeText={setPrompt}
          placeholder={gt`What should run on ${{ label: catalog.label }}?`}
          className="min-h-20 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
        />
        {errorText ? <Text className="text-xs text-danger-foreground">{errorText}</Text> : null}
        <View className="flex-row justify-end gap-2">
          <Button size="compact" tone="text" label={gt`Cancel`} onPress={props.onClose} />
          <Button
            size="compact"
            tone="primary"
            label={gt`Start`}
            loading={submitting}
            disabled={submitting}
            onPress={() => void handleLaunch()}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
