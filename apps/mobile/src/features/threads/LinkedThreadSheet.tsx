import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import {
  isLinkedThreadWorking,
  linkedThreadFailure,
  linkedThreadHasPendingApproval,
  linkedThreadPendingQuestions,
  linkedThreadWriteAccess,
  type LinkedThreadFailure,
  type LinkedThreadPendingQuestion,
  type LinkedThreadTarget,
  type PeerLinkRemoteManageThreadAction,
  type PeerLinkRemoteUploadAttachment,
} from "@t3tools/client-runtime/linked-thread";
import {
  toolCallLines,
  turnItemDetailRevision,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import {
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadState,
} from "@t3tools/client-runtime/state/threads";
import {
  buildThreadFeed,
  createThreadFeedCache,
  deriveThreadFeedPresentation,
  formatItemFullDetail,
  type ThreadFeedActivity,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  EnvironmentId,
  IsoDateTime,
  type RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import { markdownWithCodexArtifactTemplateNames } from "@t3tools/shared/codexArtifactTemplatesMarkdown";
import * as Cause from "effect/Cause";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type * as React from "react";
import {
  AppState,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  pickComposerFiles,
  pickComposerImages,
  type ComposerMediaSource,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useEnvironments } from "../../state/environments";
import { useLinkedRemoteCatalogs } from "../../state/linkedRemoteCatalogs";
import { useConnectLinkedEnvironment, useLinkedThreadView } from "../../state/linkedThread";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { LinkedThreadModelPickerModal } from "./LinkedThreadModelPickerModal";
import { linkedThreadRouteParams, type LinkedThreadRouteParams } from "./linkedThreadRoute";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { CommandOutputNotice } from "./thread-command-output";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

function makeMobileRequestId(): string {
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function activityIconName(icon: ThreadFeedActivity["icon"]): AppSymbolName {
  switch (icon) {
    case "command":
      return "terminal";
    case "edit":
      return "pencil";
    case "eye":
      return "doc.text";
    case "search":
      return "magnifyingglass";
    case "globe":
    case "browser":
      return "globe";
    case "agent":
      return "person.2";
    case "alert":
    case "warning":
      return "exclamationmark.triangle";
    case "check":
      return "checkmark.circle";
    case "stop":
      return "stop.fill";
    default:
      return "wrench.and.screwdriver";
  }
}

async function readAttachmentAsBase64(
  attachment: DraftComposerAttachment,
): Promise<PeerLinkRemoteUploadAttachment | null> {
  if (attachment.type === "image" && attachment.dataUrl) {
    const comma = attachment.dataUrl.indexOf(",");
    if (comma >= 0) {
      const dataBase64 = attachment.dataUrl.slice(comma + 1).trim();
      if (dataBase64.length > 0) {
        return {
          type: "image",
          name: TrimmedNonEmptyString.make(attachment.name.trim() || "image.jpg"),
          mimeType: TrimmedNonEmptyString.make(attachment.mimeType || "image/jpeg"),
          dataBase64: TrimmedNonEmptyString.make(dataBase64),
        };
      }
    }
  }
  const uri =
    attachment.type === "image"
      ? (attachment.fileUri ?? attachment.previewUri)
      : attachment.fileUri;
  if (!uri) return null;
  const { File } = await import("expo-file-system");
  const dataBase64 = await new File(uri).base64();
  if (!dataBase64 || dataBase64.trim().length === 0) return null;
  return {
    type: attachment.type,
    name: TrimmedNonEmptyString.make(attachment.name.trim() || "attachment"),
    mimeType: TrimmedNonEmptyString.make(
      attachment.mimeType ||
        (attachment.type === "image" ? "image/jpeg" : "application/octet-stream"),
    ),
    dataBase64: TrimmedNonEmptyString.make(dataBase64),
  };
}

function ActivityRow(props: {
  readonly activity: ThreadFeedActivity;
  readonly target: LinkedThreadTarget;
}) {
  const { activity, target } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const row = activity.projectedItem;
  // The stream leaves long output out; an open row reads its item in full through the link.
  const fetched = useEnvironmentQuery(
    open && activity.fetchesDetail
      ? peerLinkEnvironment.threadItem({
          environmentId: target.viaEnvironmentId,
          input: {
            environmentId: target.environmentId,
            threadId: row.sourceThreadId,
            itemId: row.sourceItemId,
            revision: turnItemDetailRevision(row.item),
          },
        })
      : null,
  );
  const fetchedItem = fetched.data?.item ?? null;
  const shownItem = fetchedItem ?? row.item;
  const call = !open
    ? null
    : shownItem.type === "command_execution"
      ? toolCallLines({ command: shownItem.input })
      : shownItem.type === "dynamic_tool"
        ? toolCallLines({ args: shownItem.input })
        : shownItem.type === "file_search"
          ? toolCallLines({ args: { pattern: shownItem.pattern } })
          : shownItem.type === "web_search"
            ? toolCallLines({ args: { query: shownItem.patterns?.join(", ") } })
            : null;
  const callText = call
    ? (call.command ??
      call.args?.map(({ key, text }) => `${key}: ${text}`).join("\n") ??
      call.argsText)
    : null;
  const body = !open
    ? null
    : call
      ? callText
      : shownItem.type === "reasoning"
        ? shownItem.text
        : fetchedItem
          ? formatItemFullDetail(row, fetchedItem)
          : (activity.getFullDetail() ?? activity.detail);
  const output = !open
    ? null
    : !activity.fetchesDetail
      ? turnItemOutputText(row.item)
      : fetchedItem
        ? (turnItemOutputText(fetchedItem) ?? (call === null && body ? null : gt`No output.`))
        : fetched.error
          ? gt`Couldn't load output: ${{ error: fetched.error }}`
          : fetched.data
            ? gt`Output is no longer available.`
            : gt`Loading output…`;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        disabled={!activity.canExpand}
        onPress={() => setOpen(!open)}
        className="py-0.5 active:opacity-70"
      >
        <View className="flex-row items-center gap-1.5">
          <SymbolView
            name={activityIconName(activity.icon)}
            size={12}
            tintColorClassName={
              activity.status === "failure" ? "accent-danger-foreground" : "accent-icon-subtle"
            }
            type="monochrome"
          />
          <Text
            numberOfLines={open ? undefined : 1}
            className={`flex-1 font-mono text-xs ${activity.status === "failure" ? "text-danger-foreground" : "text-foreground-muted"}`}
          >
            {activity.summary}
          </Text>
          {activity.canExpand ? (
            <SymbolView
              name={open ? "chevron.down" : "chevron.right"}
              size={10}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
          ) : null}
        </View>
      </Pressable>
      {body ? (
        <View className="mt-1.5 rounded-xl bg-subtle p-2.5">
          <Text selectable className="font-mono text-xs text-foreground-muted">
            {body}
          </Text>
        </View>
      ) : null}
      {output ? (
        <View className="mt-1.5 rounded-xl bg-subtle p-2.5">
          <Text selectable className="font-mono text-xs text-foreground-muted">
            {output}
          </Text>
        </View>
      ) : null}
      {open && shownItem.type === "command_execution" && shownItem.savedOutputPath !== undefined ? (
        <CommandOutputNotice path={shownItem.savedOutputPath} />
      ) : null}
      {open && fetched.error ? (
        <View className="mt-1.5 self-start">
          <Button size="compact" tone="secondary" label={gt`Try again`} onPress={fetched.refresh} />
        </View>
      ) : null}
    </View>
  );
}

function LinkedThreadEntry(props: {
  readonly entry: ThreadFeedEntry;
  readonly target: LinkedThreadTarget;
  readonly canFork: boolean;
  readonly onToggleTurnFold: (runId: RunId) => void;
  readonly onToggleWorkGroup: (groupId: string) => void;
  readonly onForkFromRun: (runId: RunId) => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const m = useMessages();

  if (entry.type === "run-fold") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded }}
        onPress={() => props.onToggleTurnFold(entry.runId)}
        className="flex-row items-center gap-1.5 border-b border-border-subtle py-2 active:opacity-70"
      >
        {entry.workingSince ? (
          <AppActivityIndicator size="small" />
        ) : (
          <SymbolView
            name={entry.expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        )}
        <Text numberOfLines={1} className="flex-1 font-t3-medium text-xs text-foreground-muted">
          {entry.label}
        </Text>
      </Pressable>
    );
  }

  if (entry.type === "work-toggle") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded }}
        onPress={() => props.onToggleWorkGroup(entry.groupId)}
        className="flex-row items-center gap-1.5 py-1 active:opacity-70"
      >
        <SymbolView
          name={entry.expanded ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
        <Text numberOfLines={1} className="flex-1 font-t3-medium text-xs text-foreground-muted">
          {entry.summary}
        </Text>
      </Pressable>
    );
  }

  if (entry.type === "thinking") {
    return (
      <View className="flex-row items-center gap-2 py-1">
        <AppActivityIndicator size="small" />
        <Text className="font-t3-medium text-xs text-foreground-muted">
          {entry.providerStartingLabel ?? entry.label ?? gt`Thinking…`}
        </Text>
      </View>
    );
  }

  if (entry.type === "activity-group") {
    return (
      <View className="gap-1.5 pl-1">
        {entry.activities.map((activity) => (
          <ActivityRow key={activity.id} activity={activity} target={props.target} />
        ))}
      </View>
    );
  }

  if (entry.type === "sent-message") {
    return (
      <SelectableMarkdownText
        markdown={markdownWithCodexArtifactTemplateNames(entry.text, m)}
        textStyle={styles.nativeTextStyle}
      />
    );
  }

  if (entry.type !== "message") return null;
  if (entry.message.text.trim() === "" && entry.message.attachments.length === 0) return null;

  if (entry.message.role === "user") {
    return (
      <View className="max-w-[88%] self-end gap-1.5 rounded-2xl bg-user-bubble px-3.5 py-2.5">
        {entry.message.attachments.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5">
            {entry.message.attachments.map((att) => (
              <View
                key={att.id}
                className="flex-row items-center gap-1 rounded-lg bg-black/15 px-2 py-1"
              >
                <SymbolView
                  name={att.type === "image" ? "photo" : "doc"}
                  size={12}
                  tintColorClassName="accent-user-bubble-foreground"
                  type="monochrome"
                />
                <Text
                  numberOfLines={1}
                  className="max-w-[160px] text-xs text-user-bubble-foreground"
                >
                  {att.name}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {entry.message.text.trim() !== "" ? (
          <Text selectable className="text-sm text-user-bubble-foreground">
            {entry.message.text}
          </Text>
        ) : null}
      </View>
    );
  }

  const runId = entry.message.runId;
  return (
    <View className="gap-1">
      <SelectableMarkdownText
        markdown={markdownWithCodexArtifactTemplateNames(entry.message.text, m)}
        textStyle={styles.nativeTextStyle}
      />
      {props.canFork && runId !== null && !entry.message.streaming ? (
        <View className="flex-row items-center justify-end pt-0.5">
          <Pressable
            accessibilityRole="button"
            onPress={() => props.onForkFromRun(runId)}
            className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-60"
          >
            <SymbolView
              name="arrow.triangle.branch"
              size={11}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
            <Text className="text-[11px] text-foreground-muted">{gt`Fork`}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function FailureCard(props: {
  readonly failure: LinkedThreadFailure;
  readonly stale: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <View
      accessibilityLiveRegion="polite"
      className="gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
    >
      <Text className="font-t3-medium text-sm text-danger-foreground">{props.failure.title}</Text>
      <Text className="text-sm text-danger-foreground">
        {props.failure.detail}
        {props.stale ? ` ${gt`Showing what was read before.`}` : ""}
      </Text>
      {props.failure.retryable ? (
        <View className="mt-2 self-start">
          <Button size="compact" tone="secondary" label={gt`Try again`} onPress={props.onRetry} />
        </View>
      ) : null}
    </View>
  );
}

function LinkedThreadComposer(props: {
  readonly label: string;
  readonly via: string;
  readonly working: boolean;
  readonly action?: React.ReactNode;
  readonly notice?: React.ReactNode;
}) {
  const { label, via } = props;
  const gt = useGT();
  return (
    <>
      {props.notice}
      <ReadOnlyComposerBar>
        <View accessible className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-t3-bold text-sm text-foreground">
            <T>Read-only</T>
          </Text>
          <Text numberOfLines={1} className="font-sans text-xs text-foreground-secondary">
            {props.working
              ? gt`On ${{ label }} via ${{ via }} · Working`
              : gt`On ${{ label }} via ${{ via }}`}
          </Text>
        </View>
        {props.action}
      </ReadOnlyComposerBar>
    </>
  );
}

const subscribeAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
};
const appIsActive = () => AppState.currentState === "active";
const nowTimestampMs = () => performance.now();

function LinkedMobileQuestionCard(props: {
  readonly question: LinkedThreadPendingQuestion;
  readonly submitting: boolean;
  readonly onSubmit: (answers: Record<string, unknown>) => Promise<void>;
}) {
  const gt = useGT();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  return (
    <View className="gap-2.5 rounded-2xl border border-border bg-card p-3">
      {props.question.questions.map((entry) => {
        const current = answers[entry.id] ?? "";
        return (
          <View key={entry.id} className="gap-1.5">
            <Text className="text-xs text-foreground-muted">{entry.header}</Text>
            <Text className="text-sm text-foreground">{entry.question}</Text>
            {entry.options.length > 0 ? (
              <View className="flex-row flex-wrap gap-1.5">
                {entry.options.map((option) => {
                  const selected = current === option.label;
                  return (
                    <Pressable
                      key={option.label}
                      onPress={() => setAnswers((prev) => ({ ...prev, [entry.id]: option.label }))}
                      className={
                        selected
                          ? "rounded-full bg-primary px-2.5 py-1"
                          : "rounded-full border border-border px-2.5 py-1"
                      }
                    >
                      <Text
                        className={
                          selected ? "text-xs text-primary-foreground" : "text-xs text-foreground"
                        }
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <TextInput
              value={current}
              onChangeText={(value) => setAnswers((prev) => ({ ...prev, [entry.id]: value }))}
              placeholder={gt`Type your answer…`}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
        );
      })}
      <View className="flex-row justify-end">
        <Button
          size="compact"
          tone="primary"
          label={gt`Submit answer`}
          loading={props.submitting}
          disabled={props.submitting}
          onPress={() => void props.onSubmit(answers)}
        />
      </View>
    </View>
  );
}

interface QueuedRemoteItem {
  readonly queuedRunId: RunId;
  readonly text: string;
}

function LinkedMobileQueuedTray(props: {
  readonly items: ReadonlyArray<QueuedRemoteItem>;
  readonly activeRunId: RunId | null;
  readonly busyRunId: RunId | null;
  readonly onEdit: (item: QueuedRemoteItem) => void;
  readonly onSteer: (queuedRunId: RunId) => void;
  readonly onCancel: (queuedRunId: RunId) => void;
}) {
  const gt = useGT();
  if (props.items.length === 0) return null;
  return (
    <View className="gap-1.5 rounded-2xl border border-border bg-card/90 px-3 py-2">
      <Text className="font-t3-medium text-[11px] uppercase text-foreground-muted">
        {gt`Queued (${props.items.length})`}
      </Text>
      {props.items.map((item) => {
        const busy = props.busyRunId === item.queuedRunId;
        return (
          <View
            key={item.queuedRunId}
            className="flex-row items-center gap-2 border-t border-border-subtle pt-1.5"
          >
            <Text numberOfLines={2} className="flex-1 text-xs text-foreground">
              {item.text || gt`(Attachment message)`}
            </Text>
            <View className="flex-row items-center gap-1">
              <Button
                size="compact"
                tone="text"
                label={gt`Edit`}
                disabled={busy}
                onPress={() => props.onEdit(item)}
              />
              {props.activeRunId ? (
                <Button
                  size="compact"
                  tone="secondary"
                  label={gt`Steer`}
                  disabled={busy}
                  onPress={() => props.onSteer(item.queuedRunId)}
                />
              ) : null}
              <Pressable
                accessibilityLabel={gt`Cancel queued message`}
                disabled={busy}
                onPress={() => props.onCancel(item.queuedRunId)}
                className="p-1 active:opacity-60"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={16}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function LinkedMobileInteractiveComposer(props: {
  readonly target: LinkedThreadTarget;
  readonly working: boolean;
  readonly activeRunId: RunId | null;
  readonly queuedItems: ReadonlyArray<QueuedRemoteItem>;
  readonly pendingQuestions: ReadonlyArray<LinkedThreadPendingQuestion>;
  readonly hasPendingApproval: boolean;
  readonly currentModelLabel: string | null;
  readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability>;
  readonly onOpenModelPicker: () => void;
  readonly notice?: React.ReactNode;
}) {
  const { target } = props;
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<ReadonlyArray<DraftComposerAttachment>>([]);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [busyQueueId, setBusyQueueId] = useState<RunId | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const sendMessage = useAtomCommand(peerLinkEnvironment.remoteSendMessage, {
    reportFailure: false,
  });
  const sendAttachments = useAtomCommand(peerLinkEnvironment.remoteSendAttachments, {
    reportFailure: false,
  });
  const interruptThread = useAtomCommand(peerLinkEnvironment.remoteInterruptThread, {
    reportFailure: false,
  });
  const respondQuestion = useAtomCommand(peerLinkEnvironment.remoteRespondQuestion, {
    reportFailure: false,
  });
  const manageQueue = useAtomCommand(peerLinkEnvironment.remoteManageQueue, {
    reportFailure: false,
  });

  const handlePickMedia = async (source: ComposerMediaSource) => {
    const picked = await pickComposerImages({
      existingCount: attachments.length,
      source,
      resizeImages: true,
    });
    if (picked.error) {
      setErrorText(picked.error);
      return;
    }
    if (picked.images.length > 0) {
      setErrorText(null);
      setAttachments((prev) => [...prev, ...picked.images]);
    }
  };

  const handlePickFiles = async () => {
    const picked = await pickComposerFiles({
      existingCount: attachments.length,
      resizeImages: true,
    });
    if (picked.error) {
      setErrorText(picked.error);
      return;
    }
    if (picked.files.length > 0) {
      setErrorText(null);
      setAttachments((prev) => [...prev, ...picked.files]);
    }
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    if ((trimmed === "" && attachments.length === 0) || sending) return;
    setSending(true);
    setErrorText(null);
    if (attachments.length > 0) {
      const encoded: PeerLinkRemoteUploadAttachment[] = [];
      for (const att of attachments) {
        const read = await readAttachmentAsBase64(att).catch(() => null);
        if (read === null) {
          setErrorText(gt`Could not read attachment ${att.name}.`);
          setSending(false);
          return;
        }
        encoded.push(read);
      }
      const sent = await sendAttachments({
        environmentId: target.viaEnvironmentId,
        input: {
          environmentId: target.environmentId,
          threadId: target.threadId,
          ...(trimmed === "" ? {} : { message: trimmed }),
          attachments: encoded,
          clientRequestId: makeMobileRequestId(),
        },
      });
      setSending(false);
      if (sent._tag === "Success") {
        setDraft("");
        setAttachments([]);
      } else {
        setErrorText(Cause.pretty(sent.cause));
      }
      return;
    }
    const sent = await sendMessage({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        message: trimmed,
        mode: "auto",
        clientRequestId: makeMobileRequestId(),
      },
    });
    setSending(false);
    if (sent._tag === "Success") {
      setDraft("");
    } else {
      setErrorText(Cause.pretty(sent.cause));
    }
  };

  const handleStop = async () => {
    if (stopping) return;
    setStopping(true);
    setErrorText(null);
    const result = await interruptThread({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        stop: true,
        clientRequestId: makeMobileRequestId(),
      },
    });
    setStopping(false);
    if (result._tag === "Failure") {
      setErrorText(Cause.pretty(result.cause));
    }
  };

  const handleEditQueued = (item: QueuedRemoteItem) => {
    Dialog.prompt({
      title: gt`Edit queued message`,
      initialValue: item.text,
      confirmText: gt`Save`,
      onConfirm: (nextText) => {
        const trimmed = nextText.trim();
        if (trimmed === "" || trimmed === item.text) return;
        setBusyQueueId(item.queuedRunId);
        void manageQueue({
          environmentId: target.viaEnvironmentId,
          input: {
            environmentId: target.environmentId,
            threadId: target.threadId,
            action: "edit",
            queuedRunId: item.queuedRunId,
            text: trimmed,
          },
        }).then((result) => {
          setBusyQueueId(null);
          if (result._tag === "Failure") setErrorText(Cause.pretty(result.cause));
        });
      },
    });
  };

  const handleSteerQueued = (queuedRunId: RunId) => {
    if (!props.activeRunId) return;
    setBusyQueueId(queuedRunId);
    void manageQueue({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        action: "promote_to_steer",
        queuedRunId,
        targetRunId: props.activeRunId,
      },
    }).then((result) => {
      setBusyQueueId(null);
      if (result._tag === "Failure") setErrorText(Cause.pretty(result.cause));
    });
  };

  const handleCancelQueued = (queuedRunId: RunId) => {
    setBusyQueueId(queuedRunId);
    void manageQueue({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        action: "cancel",
        queuedRunId,
      },
    }).then((result) => {
      setBusyQueueId(null);
      if (result._tag === "Failure") setErrorText(Cause.pretty(result.cause));
    });
  };

  const canSend = !sending && (draft.trim() !== "" || attachments.length > 0);

  return (
    <View className="gap-2">
      {props.notice}
      <LinkedMobileQueuedTray
        items={props.queuedItems}
        activeRunId={props.activeRunId}
        busyRunId={busyQueueId}
        onEdit={handleEditQueued}
        onSteer={handleSteerQueued}
        onCancel={handleCancelQueued}
      />
      {props.hasPendingApproval ? (
        <View className="rounded-2xl border border-warning-border bg-warning/15 px-3 py-2">
          <Text className="text-xs text-foreground">
            {gt`Permission approvals cannot be submitted over a link. Approve directly on ${{ label: target.label }} or use auto/full-access.`}
          </Text>
        </View>
      ) : null}
      {props.pendingQuestions.map((question) => (
        <LinkedMobileQuestionCard
          key={question.requestId}
          question={question}
          submitting={answeringId === question.requestId}
          onSubmit={async (answers) => {
            setAnsweringId(question.requestId);
            setErrorText(null);
            const result = await respondQuestion({
              environmentId: target.viaEnvironmentId,
              input: {
                environmentId: target.environmentId,
                threadId: target.threadId,
                requestId: question.requestId,
                answers,
              },
            });
            setAnsweringId(null);
            if (result._tag === "Failure") {
              setErrorText(Cause.pretty(result.cause));
            }
          }}
        />
      ))}
      {errorText ? <Text className="px-1 text-xs text-danger-foreground">{errorText}</Text> : null}
      <View className="gap-2 rounded-3xl border border-border bg-card px-3 py-2">
        {attachments.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2 py-1"
          >
            {attachments.map((att) => (
              <View
                key={att.id}
                className="flex-row items-center gap-1.5 rounded-xl border border-border-subtle bg-subtle px-2 py-1"
              >
                {att.type === "image" ? (
                  <Image
                    source={{ uri: att.previewUri }}
                    className="size-7 rounded-md"
                    resizeMode="cover"
                  />
                ) : (
                  <SymbolView
                    name="doc"
                    size={14}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                  />
                )}
                <Text numberOfLines={1} className="max-w-[120px] text-xs text-foreground">
                  {att.name}
                </Text>
                <Pressable
                  accessibilityLabel={gt`Remove attachment`}
                  onPress={() =>
                    setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                  className="p-0.5 active:opacity-60"
                >
                  <SymbolView
                    name="xmark.circle.fill"
                    size={15}
                    tintColorClassName="accent-icon-subtle"
                    type="monochrome"
                  />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <TextInput
          multiline
          value={draft}
          onChangeText={setDraft}
          placeholder={
            props.working
              ? gt`Send a follow-up on ${{ label: target.label }}…`
              : gt`Message ${{ label: target.label }}…`
          }
          className="max-h-32 min-h-10 px-1.5 py-1 text-base text-foreground"
        />
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1">
            <ComposerAttachmentButton
              disabled={sending}
              supportsFiles
              onPickMedia={handlePickMedia}
              onPickFiles={handlePickFiles}
            />
            {props.providers.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={props.onOpenModelPicker}
                className="max-w-[68%] flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1.5 active:opacity-70"
              >
                <Text numberOfLines={1} className="shrink font-t3-medium text-xs text-foreground">
                  {props.currentModelLabel ?? gt`Model`}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={10}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </Pressable>
            ) : (
              <Text numberOfLines={1} className="flex-1 text-xs text-foreground-muted">
                {props.working
                  ? gt`On ${{ label: target.label }} · Working`
                  : gt`On ${{ label: target.label }}`}
              </Text>
            )}
          </View>
          <View className="flex-row items-center gap-1.5">
            {props.working ? (
              <Pressable
                accessibilityLabel={gt`Stop`}
                accessibilityRole="button"
                disabled={stopping}
                onPress={() => void handleStop()}
                className="size-9 items-center justify-center rounded-full bg-secondary active:opacity-70 disabled:opacity-50"
              >
                {stopping ? (
                  <AppActivityIndicator size="small" />
                ) : (
                  <SymbolView
                    name="stop.fill"
                    size={13}
                    tintColorClassName="accent-foreground"
                    type="monochrome"
                  />
                )}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={gt`Send`}
              accessibilityRole="button"
              disabled={!canSend}
              onPress={() => void handleSend()}
              className={`size-9 items-center justify-center rounded-full active:opacity-70 ${
                canSend ? "bg-primary" : "bg-subtle opacity-50"
              }`}
            >
              {sending ? (
                <AppActivityIndicator size="small" />
              ) : (
                <SymbolView
                  name="arrow.up"
                  size={16}
                  weight="semibold"
                  tintColorClassName={canSend ? "accent-primary-foreground" : "accent-icon-subtle"}
                  type="monochrome"
                />
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

export function LinkedThreadView(props: {
  readonly target: LinkedThreadTarget;
  /** Closes the screen by going back when absent. */
  readonly presentation?: ThreadInspectorPresentation;
}) {
  const { target } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const { panes } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const registry = useContext(RegistryContext);
  const presentation = props.presentation ?? { onClose: () => goBack() };
  const inInspector = "onMaximize" in presentation;
  const insets = useSafeAreaInsets();
  const viaEnvironment = useEnvironments().environments.find(
    (environment) => environment.environmentId === target.viaEnvironmentId,
  );
  const via = viaEnvironment?.label ?? gt`this environment`;
  const offersBridge = offersLinkedEnvironmentRemoteBridge(viaEnvironment?.serverConfig);
  const canOperate = useAtomValue(
    peerLinkEnvironment.remoteSendMessage.permissionAtom(target.viaEnvironmentId),
  );
  const catalogQuery = useEnvironmentQuery(
    offersBridge
      ? peerLinkEnvironment.remoteCatalog({
          environmentId: target.viaEnvironmentId,
          input: { environmentId: target.environmentId },
        })
      : null,
  );
  const linkedRemote = useLinkedRemoteCatalogs();
  const remoteEnvInfo = linkedRemote.viaByEnvironmentId.get(target.environmentId);
  const catalog = catalogQuery.data ?? remoteEnvInfo?.catalog ?? null;
  const providers = catalog?.providers ?? [];

  const focused = useIsFocused();
  const appActive = useSyncExternalStore(subscribeAppState, appIsActive);
  const { view, error, retry } = useLinkedThreadView(target, focused && appActive);
  const projection = view?.thread.projection ?? null;
  const label = target.label;
  const failure = error === null ? null : linkedThreadFailure(error, { via, label }, m);

  const [expandedTurnIds, setExpandedTurnIds] = useState<ReadonlySet<RunId>>(() => new Set());
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [savingModel, setSavingModel] = useState(false);

  const configureThread = useAtomCommand(peerLinkEnvironment.remoteConfigureThread, {
    reportFailure: false,
  });
  const manageThread = useAtomCommand(peerLinkEnvironment.remoteManageThread, {
    reportFailure: false,
  });
  const forkThread = useAtomCommand(peerLinkEnvironment.remoteForkThread, {
    reportFailure: false,
  });

  const [feedCache] = useState(() => createThreadFeedCache());
  const baseFeed =
    projection === null
      ? []
      : buildThreadFeed(projection.visibleTurnItems, {
          attempts: projection.attempts,
          nodes: projection.nodes,
          cache: feedCache,
          resolve: m,
          locale,
        });

  const working = projection !== null && isLinkedThreadWorking(projection);
  const latestProjectionRun = projection?.runs.at(-1) ?? null;
  const latestRun: ThreadFeedLatestRun | null =
    latestProjectionRun === null
      ? null
      : {
          runId: latestProjectionRun.id,
          status: latestProjectionRun.status,
          startedAt: latestProjectionRun.startedAt ? String(latestProjectionRun.startedAt) : null,
          completedAt: latestProjectionRun.completedAt
            ? String(latestProjectionRun.completedAt)
            : null,
        };
  const activeWorkStartedAt = working
    ? (latestRun?.startedAt ??
      (latestProjectionRun?.requestedAt ? String(latestProjectionRun.requestedAt) : null))
    : null;
  const presentedFeed =
    projection === null
      ? []
      : deriveThreadFeedPresentation(
          baseFeed,
          latestRun,
          expandedTurnIds,
          expandedWorkGroupIds,
          activeWorkStartedAt,
          false,
          feedCache,
          {
            environmentId: target.environmentId,
            toolCallVisibility: "showAll",
            revealedMessageId: null,
          },
          m,
          locale,
        );

  const queuedItems: ReadonlyArray<QueuedRemoteItem> = (() => {
    if (!projection) return [];
    const messageById = new Map(projection.messages.map((msg) => [msg.id, msg]));
    return projection.runs
      .filter((run) => run.status === "queued")
      .map((run) => ({
        queuedRunId: run.id,
        text: messageById.get(run.userMessageId)?.text ?? "",
      }));
  })();

  const activeRunId =
    projection?.runs.find(
      (run) =>
        run.status === "running" ||
        run.status === "starting" ||
        run.status === "waiting" ||
        run.status === "preparing",
    )?.id ?? null;

  const catalogThread = catalog?.threads.find((t) => t.threadId === target.threadId) ?? null;
  const projectName =
    catalog?.projects.find(
      (p) => p.projectId === (projection?.thread.projectId ?? catalogThread?.projectId),
    )?.title ?? null;

  const currentModelSelection = projection?.thread.modelSelection ?? null;
  const currentModelLabel = (() => {
    const modelId = currentModelSelection?.model ?? catalogThread?.model ?? null;
    if (!modelId) return null;
    for (const provider of providers) {
      if (
        currentModelSelection &&
        provider.providerInstanceId !== currentModelSelection.instanceId
      ) {
        continue;
      }
      const match = provider.models.find((entry) => entry.id === modelId);
      if (match) return match.label ?? match.id;
    }
    return modelId;
  })();

  const writeAccess =
    offersBridge && canOperate
      ? linkedThreadWriteAccess({ access: catalog?.access, projection })
      : "read_only";
  const writable = writeAccess === "writable" && projection !== null;

  const runManageAction = async (
    action: PeerLinkRemoteManageThreadAction,
    extra?: {
      readonly title?: string;
      readonly snoozedUntil?: string;
      readonly popAfter?: boolean;
    },
  ) => {
    const result = await manageThread({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        action,
        ...(extra?.title ? { title: TrimmedNonEmptyString.make(extra.title) } : {}),
        ...(extra?.snoozedUntil ? { snoozedUntil: IsoDateTime.make(extra.snoozedUntil) } : {}),
      },
    });
    if (result._tag === "Failure") {
      Dialog.alert(gt`Action failed`, Cause.pretty(result.cause));
      return;
    }
    registry.refresh(
      peerLinkEnvironment.remoteCatalog({
        environmentId: target.viaEnvironmentId,
        input: { environmentId: target.environmentId, refresh: true },
      }),
    );
    if (extra?.popAfter) {
      goBack();
    }
  };

  const handleFork = async (runId?: RunId) => {
    const result = await forkThread({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        ...(runId === undefined ? {} : { runId }),
      },
    });
    if (result._tag === "Failure") {
      Dialog.alert(gt`Could not fork thread`, Cause.pretty(result.cause));
      return;
    }
    const nextParams = linkedThreadRouteParams(
      { environmentId: target.environmentId, threadId: result.value.targetThreadId },
      { viaEnvironmentId: target.viaEnvironmentId, label: target.label },
      projection?.thread.title ?? target.title ?? null,
    );
    if (inInspector) {
      navigation.dispatch(StackActions.push("LinkedThread", nextParams));
    } else {
      selectDetail({ name: "LinkedThread", params: nextParams });
    }
  };

  const handleSelectModel = async (selection: ModelSelection) => {
    setSavingModel(true);
    const result = await configureThread({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        modelSelection: selection,
      },
    });
    setSavingModel(false);
    if (result._tag === "Failure") {
      Dialog.alert(gt`Could not switch model`, Cause.pretty(result.cause));
      return;
    }
    setModelPickerOpen(false);
  };

  const linkedPullRequests = catalogThread?.pullRequests ?? [];
  const headerTitle = projection?.thread.title || target.title || gt`Thread on ${{ label }}`;
  const headerSubtitle = projectName ? `${projectName} · ${label}` : label;

  const titleMenuItems: AppBarMenuItem[] = [];
  if (writable && projection) {
    const isPinned = projection.thread.pinnedAt != null;
    const isSettled = projection.thread.settledAt != null;
    const isSnoozed = projection.thread.snoozedUntil != null;
    titleMenuItems.push({
      id: isPinned ? "unpin" : "pin",
      title: isPinned
        ? gt({ context: "verb, thread action" })`Unpin`
        : gt({ context: "verb, thread action" })`Pin`,
      icon: isPinned ? "pin.slash" : "pin",
      onPress: () => void runManageAction(isPinned ? "unpin" : "pin"),
    });
    titleMenuItems.push({
      id: isSnoozed ? "unsnooze" : isSettled ? "unsettle" : "settle",
      title: isSnoozed
        ? gt`Wake thread`
        : isSettled
          ? gt({ context: "verb, thread action" })`Un-settle`
          : gt({ context: "verb, thread action" })`Settle`,
      icon: isSnoozed ? "clock" : isSettled ? "arrow.uturn.backward" : "checkmark",
      onPress: () =>
        void runManageAction(isSnoozed ? "unsnooze" : isSettled ? "unsettle" : "settle"),
    });
    titleMenuItems.push({
      id: "rename",
      title: gt`Rename`,
      icon: "pencil",
      onPress: () => {
        Dialog.prompt({
          title: gt`Rename thread`,
          initialValue: projection.thread.title,
          confirmText: gt({ context: "verb, confirms renaming a thread" })`Rename`,
          onConfirm: (nextTitle) => {
            const trimmed = nextTitle.trim();
            if (trimmed !== "" && trimmed !== projection.thread.title) {
              void runManageAction("rename", { title: trimmed });
            }
          },
        });
      },
    });
    titleMenuItems.push({
      id: "regenerate_title",
      title: gt`Regenerate title`,
      icon: "arrow.clockwise",
      onPress: () => void runManageAction("regenerate_title"),
    });
    titleMenuItems.push({
      id: "archive",
      title: gt`Archive`,
      icon: "archivebox",
      destructive: true,
      onPress: () => void runManageAction("archive", { popAfter: true }),
    });
  }

  const headerActions: AppBarAction[] = [];
  const headerMenus: AppBarMenu[] = [];

  if (linkedPullRequests.length > 0) {
    headerMenus.push({
      title: gt`Pull requests`,
      icon: PullRequestGlyph.pullRequest,
      items: linkedPullRequests.map((pr) => ({
        id: `${pr.repository}#${pr.number}`,
        title: `#${pr.number}${pr.state ? ` · ${pr.state}` : ""}`,
        subtitle: pr.repository,
        icon: "arrow.up.right",
        onPress: () => void Linking.openURL(pr.url),
      })),
    });
  }

  const overflowItems: AppBarMenuItem[] = [];
  if (writable && providers.length > 0) {
    overflowItems.push({
      id: "model",
      title: gt`Switch model`,
      subtitle: currentModelLabel ?? undefined,
      icon: "slider.horizontal.3",
      onPress: () => setModelPickerOpen(true),
    });
  }
  if (writable) {
    overflowItems.push({
      id: "fork",
      title: gt`Fork / Side chat`,
      icon: "arrow.triangle.branch",
      onPress: () => void handleFork(),
    });
  }
  overflowItems.push({
    id: "refresh",
    title: gt`Refresh`,
    icon: "arrow.clockwise",
    onPress: retry,
  });
  if (overflowItems.length > 0) {
    headerMenus.push({
      title: gt`Thread actions`,
      icon: "ellipsis",
      items: overflowItems,
    });
  }

  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const atEnd = useRef(true);
  const showHistoryError =
    view !== null && view.thread.historyCursor !== null && view.history.failed;
  const lastLayoutHadHistoryError = useRef(false);
  const linkedThreadKey = `${target.viaEnvironmentId}:${target.environmentId}:${target.threadId}`;
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadKeyRef = useRef(linkedThreadKey);
  const isDraggingRef = useRef(false);
  const hasInitializedScrollRef = useRef(false);
  const previousFeedStartIdRef = useRef<string | null>(null);
  const previousHistoryCursorRef = useRef<string | null>(null);
  const contentInsetsRef = useRef({ top: 0, bottom: 0 });
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const scrollMetricsRef = useRef({ scrollOffset: 0, viewportSize: 0, contentSize: 0 });
  const cancelAutoLoadSettleFrame = () => {
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
      autoLoadSettleFrameRef.current = null;
    }
  };
  const dispatchHistoryAutoLoad = (
    type: "scroll" | "intent-up" | "sync" | "layout-settled",
    metrics?: {
      readonly scrollOffset: number;
      readonly viewportSize: number;
      readonly contentSize: number;
    },
  ) => {
    if (view === null || projection === null) return;
    if (view.thread.historyCursor === null && historyAutoLoadRef.current.phase === "idle") {
      return;
    }
    const currentMetrics = metrics ?? scrollMetricsRef.current;
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport: {
        scrollOffset: currentMetrics.scrollOffset,
        viewportSize: currentMetrics.viewportSize,
        contentSize: currentMetrics.contentSize,
        timestampMs: nowTimestampMs(),
        suppressed: !hasInitializedScrollRef.current,
      },
      boundary: {
        hasMoreHistory: view.thread.historyCursor !== null,
        loading: view.history.loading,
        error: showHistoryError ? "failed" : null,
        leadingItemId: view.thread.historyCursor ?? baseFeed[0]?.id ?? null,
        gaps: [],
      },
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && next.effect.target.kind === "top") {
      atEnd.current = false;
      view.loadEarlier();
    }
  };
  const dispatchSettledFromEffect = useEffectEvent(() => {
    if (historyAutoLoadRef.current.phase === "settling") {
      dispatchHistoryAutoLoad("layout-settled");
    }
  });
  const syncLinkedHistoryEffect = useEffectEvent(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly failed: boolean;
      readonly leadingItemId: string | null;
    }) => {
      if (autoLoadKeyRef.current !== snapshot.threadKey) {
        autoLoadKeyRef.current = snapshot.threadKey;
        isDraggingRef.current = false;
        hasInitializedScrollRef.current = false;
        previousFeedStartIdRef.current = null;
        previousHistoryCursorRef.current = null;
        contentInsetsRef.current = { top: 0, bottom: 0 };
        cancelAutoLoadSettleFrame();
        atEnd.current = true;
        scrollMetricsRef.current = { scrollOffset: 0, viewportSize: 0, contentSize: 0 };
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase === "settling") {
        cancelAutoLoadSettleFrame();
        autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
          autoLoadSettleFrameRef.current = null;
          dispatchSettledFromEffect();
        });
      } else {
        cancelAutoLoadSettleFrame();
      }
    },
  );
  const historyHasMore = view?.thread.historyCursor != null;
  const historyLoading = view?.history.loading ?? false;
  const historyLeadingItemId = view?.thread.historyCursor ?? baseFeed[0]?.id ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with linked thread history changes
  useEffect(
    () =>
      syncLinkedHistoryEffect({
        threadKey: linkedThreadKey,
        hasMoreHistory: historyHasMore,
        loading: historyLoading,
        failed: showHistoryError,
        leadingItemId: historyLeadingItemId,
      }),
    [historyHasMore, historyLeadingItemId, historyLoading, linkedThreadKey, showHistoryError],
  );
  const connection = useConnectLinkedEnvironment(target);
  const connectState = connection.state;
  const openThread = useOpenLinkedThread();
  const shown = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount, so a connect that resolves after the view is gone navigates nowhere
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
    };
  }, []);
  const connect = async () => {
    const outcome = await connection.connect();
    if (outcome.type === "unreachable" || !shown.current) return;
    if (!inInspector && !navigation.isFocused()) return;
    // The read-only view gives way either way: the thread opens where the app is now connected,
    // or the add-environment screen takes its place. In the inspector the thread replaces it there.
    if (outcome.type === "connected") {
      if (!inInspector) navigation.goBack();
      openThread({ environmentId: target.environmentId, threadId: target.threadId });
      return;
    }
    if (inInspector) navigation.navigate("ConnectionsNew", { linked: target.environmentId });
    else {
      navigation.dispatch(StackActions.replace("ConnectionsNew", { linked: target.environmentId }));
    }
  };

  const toggleTurnFold = (runId: RunId) => {
    setExpandedTurnIds((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  };
  const toggleWorkGroup = (groupId: string) => {
    setExpandedWorkGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const connectNotice =
    connectState.phase === "connecting" ? (
      <Text accessibilityLiveRegion="polite" className="px-2 text-xs text-foreground-muted">
        {gt`Connecting to ${{ environment: label }}...`}
      </Text>
    ) : connectState.phase === "unreachable" ? (
      <View
        accessibilityLiveRegion="polite"
        className="gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
      >
        <Text className="font-t3-medium text-sm text-danger-foreground">
          {gt`${{ label: connectState.label }} is not reachable from this device`}
        </Text>
        <Text className="text-sm text-danger-foreground">
          <T>
            Join a network it is on, such as its Tailscale network, and try again. You can keep
            reading here.
          </T>
        </Text>
      </View>
    ) : null;

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      {inInspector ? (
        <ThreadInspectorHeader {...presentation} title={headerTitle} />
      ) : (
        <AppBar
          title={headerTitle}
          titleMenu={
            titleMenuItems.length > 0
              ? { items: titleMenuItems, paneWidth: panes.contentPaneWidth }
              : undefined
          }
          subtitle={headerSubtitle}
          subtitleAccent={working}
          onBackToList={goBack}
          actions={headerActions}
          menus={headerMenus}
          hideBottomBorder
        />
      )}
      <ScreenContent>
        <ScrollView
          ref={scroll}
          nestedScrollEnabled
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-3 px-4 pb-4 pt-3"
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          scrollEventThrottle={16}
          onLayout={({ nativeEvent }) => {
            scrollMetricsRef.current = {
              ...scrollMetricsRef.current,
              viewportSize: Math.max(0, nativeEvent.layout.height - contentInsetsRef.current.top),
            };
          }}
          onScrollBeginDrag={() => {
            isDraggingRef.current = true;
            hasInitializedScrollRef.current = true;
          }}
          onScrollEndDrag={() => {
            isDraggingRef.current = false;
          }}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            const topInset = nativeEvent.contentInset?.top ?? 0;
            const bottomInset = nativeEvent.contentInset?.bottom ?? 0;
            contentInsetsRef.current = { top: topInset, bottom: bottomInset };
            const scrollOffset = contentOffset.y + topInset;
            const previousOffset = scrollMetricsRef.current.scrollOffset;
            const scrollingUp = isDraggingRef.current && scrollOffset < previousOffset - 1;
            const metrics = {
              scrollOffset,
              viewportSize: Math.max(0, layoutMeasurement.height - topInset),
              contentSize: contentSize.height + bottomInset,
            };
            scrollMetricsRef.current = metrics;
            if (scrollingUp) {
              atEnd.current = false;
            } else if (
              historyAutoLoadRef.current.phase === "idle" ||
              historyAutoLoadRef.current.phase === "paused-error"
            ) {
              atEnd.current =
                contentSize.height + bottomInset - layoutMeasurement.height - contentOffset.y < 80;
            }
            if (view?.thread.historyCursor == null && historyAutoLoadRef.current.phase === "idle") {
              return;
            }
            dispatchHistoryAutoLoad(
              isDraggingRef.current && scrollOffset < -1 ? "intent-up" : "scroll",
              metrics,
            );
          }}
          onContentSizeChange={(_contentWidth, contentHeight) => {
            scrollMetricsRef.current = {
              ...scrollMetricsRef.current,
              contentSize: contentHeight + contentInsetsRef.current.bottom,
            };
            if (view === null || projection === null) return;
            const firstFeedId = baseFeed[0]?.id ?? null;
            const currentHistoryCursor = view.thread.historyCursor;
            const historyPrepended =
              (previousFeedStartIdRef.current !== null &&
                firstFeedId !== null &&
                firstFeedId !== previousFeedStartIdRef.current) ||
              (previousHistoryCursorRef.current !== null &&
                currentHistoryCursor !== previousHistoryCursorRef.current);
            previousFeedStartIdRef.current = firstFeedId;
            previousHistoryCursorRef.current = currentHistoryCursor;
            const historyErrorChanged = lastLayoutHadHistoryError.current !== showHistoryError;
            lastLayoutHadHistoryError.current = showHistoryError;
            if (historyAutoLoadRef.current.phase === "settling") {
              cancelAutoLoadSettleFrame();
              autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
                autoLoadSettleFrameRef.current = null;
                if (historyAutoLoadRef.current.phase === "settling") {
                  dispatchHistoryAutoLoad("layout-settled");
                }
              });
            }
            if (historyPrepended) {
              atEnd.current = false;
              hasInitializedScrollRef.current = true;
              return;
            }
            if (
              atEnd.current &&
              !historyErrorChanged &&
              (historyAutoLoadRef.current.phase === "idle" ||
                historyAutoLoadRef.current.phase === "paused-error")
            ) {
              scroll.current?.scrollToEnd({ animated: false });
            }
            hasInitializedScrollRef.current = true;
          }}
        >
          {view === null || projection === null ? (
            failure === null ? (
              <View className="flex-row items-center gap-2 pt-6">
                <AppActivityIndicator size="small" />
                <Text className="text-sm text-foreground-muted">
                  {gt`Reading from ${{ label }}…`}
                </Text>
              </View>
            ) : (
              <FailureCard failure={failure} stale={false} onRetry={retry} />
            )
          ) : (
            <>
              {view.thread.historyCursor !== null ? (
                <View className="flex-row flex-wrap justify-center">
                  <Button
                    size="compact"
                    tone="text"
                    label={gt`Load earlier`}
                    loading={view.history.loading}
                    disabled={view.history.loading}
                    onPress={() => {
                      atEnd.current = false;
                      view.loadEarlier();
                    }}
                  />
                  {showHistoryError ? (
                    <Text
                      accessibilityLiveRegion="polite"
                      accessibilityRole="alert"
                      className="w-full text-center text-xs text-danger-foreground"
                    >
                      {gt`Could not load earlier turns. Try again.`}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {presentedFeed.length === 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>Nothing in this thread yet.</T>
                </Text>
              ) : null}
              {presentedFeed.map((entry) => (
                <LinkedThreadEntry
                  key={entry.id}
                  entry={entry}
                  target={target}
                  canFork={writable}
                  onToggleTurnFold={toggleTurnFold}
                  onToggleWorkGroup={toggleWorkGroup}
                  onForkFromRun={(runId) => void handleFork(runId)}
                />
              ))}
              {failure === null ? null : <FailureCard failure={failure} stale onRetry={retry} />}
            </>
          )}
        </ScrollView>
        <KeyboardStickyView
          offset={{ closed: 0, opened: Platform.OS === "ios" ? insets.bottom : 0 }}
        >
          <View
            className="gap-2 bg-screen px-3 pt-1.5"
            style={{ paddingBottom: Math.max(insets.bottom, 10) + 4 }}
          >
            {writable && projection !== null ? (
              <LinkedMobileInteractiveComposer
                target={target}
                working={working}
                activeRunId={activeRunId}
                queuedItems={queuedItems}
                pendingQuestions={linkedThreadPendingQuestions(projection)}
                hasPendingApproval={linkedThreadHasPendingApproval(projection)}
                currentModelLabel={currentModelLabel}
                providers={providers}
                onOpenModelPicker={() => setModelPickerOpen(true)}
                notice={connectNotice}
              />
            ) : (
              <LinkedThreadComposer
                label={label}
                via={via}
                working={working}
                action={
                  <Button
                    tone="secondary"
                    label={gt`Connect to interact`}
                    loading={connectState.phase === "connecting"}
                    onPress={() => void connect()}
                  />
                }
                notice={connectNotice}
              />
            )}
          </View>
        </KeyboardStickyView>
      </ScreenContent>
      <LinkedThreadModelPickerModal
        visible={modelPickerOpen}
        providers={providers}
        currentSelection={currentModelSelection}
        saving={savingModel}
        onSelect={handleSelectModel}
        onClose={() => setModelPickerOpen(false)}
      />
    </View>
  );
}

/** The bridged thread screen: full-screen push page (and right detail pane in split view). */
export function LinkedThreadSheet({ route }: StaticScreenProps<LinkedThreadRouteParams>) {
  const { viaEnvironmentId, environmentId, threadId, label, title } = route.params;
  return (
    <LinkedThreadView
      key={`${viaEnvironmentId}:${environmentId}:${threadId}`}
      target={{
        viaEnvironmentId: EnvironmentId.make(viaEnvironmentId),
        environmentId: EnvironmentId.make(environmentId),
        threadId: ThreadId.make(threadId),
        label,
        title: title ?? null,
      }}
    />
  );
}
