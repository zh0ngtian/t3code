import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkRemoteCatalogResult } from "@t3tools/contracts/peerLink";
import * as Cause from "effect/Cause";
import { T, useGT } from "gt-react-native";
import { useContext, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { linkedThreadRouteParams } from "./linkedThreadRoute";

const SCRATCH_PROJECT = "__scratch__";
const INITIAL_VISIBLE_THREADS = 8;

function makeClientRequestId(): string {
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function LaunchLinkedThreadCard(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly catalog: PeerLinkRemoteCatalogResult;
  readonly onClose: () => void;
}) {
  const { viaEnvironmentId, catalog } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const launch = useAtomCommand(peerLinkEnvironment.remoteLaunchThread, { reportFailure: false });
  const activeProjects = catalog.projects.filter((project) => project.archivedAt == null);
  const [selectedProject, setSelectedProject] = useState<string>(
    activeProjects[0]?.projectId ?? SCRATCH_PROJECT,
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
    <View className="mx-3 my-2 gap-2.5 rounded-2xl border border-border bg-card p-3">
      <Text className="font-t3-medium text-xs text-foreground">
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
        value={prompt}
        onChangeText={setPrompt}
        placeholder={gt`What should run on ${{ label: catalog.label }}?`}
        className="min-h-16 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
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
  );
}

function LinkedEnvironmentGroup(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly linkedEnvironmentId: EnvironmentId;
  readonly label: string;
}) {
  const { viaEnvironmentId, viaLabel, linkedEnvironmentId, label } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const registry = useContext(RegistryContext);
  const [expanded, setExpanded] = useState(true);
  const [showAllThreads, setShowAllThreads] = useState(false);
  const [composing, setComposing] = useState(false);
  const canOperate = useAtomValue(
    peerLinkEnvironment.remoteLaunchThread.permissionAtom(viaEnvironmentId),
  );
  const catalogQuery = useEnvironmentQuery(
    expanded
      ? peerLinkEnvironment.remoteCatalog({
          environmentId: viaEnvironmentId,
          input: { environmentId: linkedEnvironmentId },
        })
      : null,
  );
  const catalog = catalogQuery.data;
  const projectNames = new Map(
    (catalog?.projects ?? []).map((project) => [project.projectId, project.title] as const),
  );
  const visibleThreads = (catalog?.threads ?? []).filter(
    (thread) => thread.parentThreadId === null,
  );
  const canLaunch = canOperate && catalog != null && catalog.access !== "read-only";

  const handleRefresh = () => {
    registry.refresh(
      peerLinkEnvironment.remoteCatalog({
        environmentId: viaEnvironmentId,
        input: { environmentId: linkedEnvironmentId },
      }),
    );
  };

  return (
    <View className="mx-3 my-1.5 gap-1 rounded-2xl border border-border/60 bg-card py-2">
      <View className="flex-row items-center justify-between px-3.5">
        <Pressable
          onPress={() => setExpanded((current) => !current)}
          className="flex-1 flex-row items-center gap-1.5 py-1"
        >
          <Text className="font-t3-medium text-xs text-foreground">{label}</Text>
          <Text className="text-xs text-foreground-muted">{gt`via ${{ viaLabel }}`}</Text>
        </Pressable>
        <View className="flex-row items-center gap-1">
          {canLaunch ? (
            <Button
              size="compact"
              tone="text"
              label={gt`New`}
              onPress={() => setComposing((current) => !current)}
            />
          ) : null}
          <Button size="compact" tone="text" label={gt`Refresh`} onPress={handleRefresh} />
        </View>
      </View>
      {composing && catalog != null ? (
        <LaunchLinkedThreadCard
          viaEnvironmentId={viaEnvironmentId}
          catalog={catalog}
          onClose={() => setComposing(false)}
        />
      ) : null}
      {expanded ? (
        catalogQuery.isPending && catalog == null ? (
          <View className="flex-row items-center gap-2 px-4 py-2">
            <AppActivityIndicator size="small" />
            <Text className="text-xs text-foreground-muted">
              <T>Loading threads…</T>
            </Text>
          </View>
        ) : catalogQuery.error !== null && catalog == null ? (
          <Text className="px-4 py-1 text-xs text-foreground-muted">
            <T>Could not reach linked environment.</T>
          </Text>
        ) : visibleThreads.length === 0 ? (
          <Text className="px-4 py-1 text-xs text-foreground-muted">
            <T>No threads yet.</T>
          </Text>
        ) : (
          <View className="gap-0.5 px-2">
            {(showAllThreads
              ? visibleThreads
              : visibleThreads.slice(0, INITIAL_VISIBLE_THREADS)
            ).map((thread) => {
              const projectTitle =
                thread.projectId === null ? undefined : projectNames.get(thread.projectId);
              const working = thread.status === "running" || thread.status === "queued";
              return (
                <Pressable
                  key={thread.threadId}
                  onPress={() => {
                    navigation.dispatch(
                      StackActions.push(
                        "LinkedThread",
                        linkedThreadRouteParams(
                          { environmentId: linkedEnvironmentId, threadId: thread.threadId },
                          { viaEnvironmentId, label },
                          thread.title || null,
                        ),
                      ),
                    );
                  }}
                  className="flex-row items-center gap-2.5 rounded-xl px-3 py-2.5 active:bg-surface-secondary"
                >
                  {working ? <AppActivityIndicator size="small" /> : null}
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1} className="font-t3-medium text-sm text-foreground">
                      {thread.title || gt`Untitled thread`}
                    </Text>
                    {projectTitle ? (
                      <Text numberOfLines={1} className="text-xs text-foreground-muted">
                        {projectTitle}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {visibleThreads.length > INITIAL_VISIBLE_THREADS ? (
              <View className="items-start px-2 pt-1">
                <Button
                  size="compact"
                  tone="text"
                  label={
                    showAllThreads
                      ? gt`Show fewer`
                      : gt`Show all (${{ count: visibleThreads.length }})`
                  }
                  onPress={() => setShowAllThreads((current) => !current)}
                />
              </View>
            ) : null}
          </View>
        )
      ) : null}
    </View>
  );
}

function HostLinkedEnvironments(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly connectedIds: ReadonlySet<EnvironmentId>;
}) {
  const namesQuery = useEnvironmentQuery(
    peerLinkEnvironment.names({ environmentId: props.viaEnvironmentId, input: {} }),
  );
  const remoteLinks = (namesQuery.data?.links ?? []).filter(
    (link) => !props.connectedIds.has(link.environmentId),
  );
  if (remoteLinks.length === 0) return null;
  return (
    <>
      {remoteLinks.map((link) => (
        <LinkedEnvironmentGroup
          key={`${props.viaEnvironmentId}:${link.environmentId}`}
          viaEnvironmentId={props.viaEnvironmentId}
          viaLabel={props.viaLabel}
          linkedEnvironmentId={link.environmentId}
          label={link.label}
        />
      ))}
    </>
  );
}

export function LinkedEnvironmentsSection(props?: {
  readonly selectedEnvironmentId?: EnvironmentId | null;
}) {
  const { environments } = useEnvironments();
  const selectedEnvironmentId = props?.selectedEnvironmentId ?? null;
  const connectedIds = new Set(
    environments
      .filter((environment) => environment.connection.phase === "connected")
      .map((environment) => environment.environmentId),
  );
  const hosts = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      (selectedEnvironmentId === null || environment.environmentId === selectedEnvironmentId) &&
      offersLinkedEnvironmentRemoteBridge(environment.serverConfig),
  );
  if (hosts.length === 0) return null;
  return (
    <View className="mt-2 pt-1">
      {hosts.map((host) => (
        <HostLinkedEnvironments
          key={host.environmentId}
          viaEnvironmentId={host.environmentId}
          viaLabel={host.label}
          connectedIds={connectedIds}
        />
      ))}
    </View>
  );
}
