import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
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
  linkedThreadWriteAccess,
  type LinkedThreadFailure,
  type LinkedThreadTarget,
  type PeerLinkRemoteManageThreadAction,
  type PeerLinkRemoteUploadAttachment,
} from "@t3tools/client-runtime/linked-thread";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  derivePendingThreadRequests,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  buildThreadFeed,
  createThreadFeedCache,
  type PendingUserInput,
  type ThreadFeedLatestRun,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import {
  EnvironmentId,
  IsoDateTime,
  type RunId,
  type RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useLocale, useMessages } from "gt-react-native";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AppState,
  Keyboard,
  Linking,
  Modal,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  measure,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnUI } from "react-native-worklets";

import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import {
  pickComposerFiles,
  pickComposerImages,
  type ComposerMediaSource,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { ANDROID_READING_MAX_WIDTH, CHAT_CONTENT_MAX_WIDTH } from "../../lib/layout";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useEnvironments } from "../../state/environments";
import { useLinkedRemoteCatalogs } from "../../state/linkedRemoteCatalogs";
import { useConnectLinkedEnvironment, useLinkedThreadView } from "../../state/linkedThread";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useWorkspaceContentWidth } from "../layout/workspace-content-width";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import {
  FLOATING_WORKING_CONTROL_COVERAGE,
  FloatingWorkingControl,
} from "./floating-working-control";
import type { FloatingWorkingStatus } from "./floating-working-status";
import {
  findRemoteModelOption,
  LinkedThreadModelPickerModal,
} from "./LinkedThreadModelPickerModal";
import { linkedThreadRouteParams, type LinkedThreadRouteParams } from "./linkedThreadRoute";
import { PendingUserInputCard } from "./PendingUserInputCard";
import {
  derivePendingUserInputMaxHeight,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { ThreadFeedBridgeContext } from "./thread-feed-bridge-context";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { THREAD_CONTENT_READY, type ThreadContentPresentation } from "./threadContentPresentation";
import { ThreadFeed, type ThreadFeedHistoryControls } from "./ThreadFeed";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const FEED_END_GAP = 16;
const DEFAULT_COMPOSER_HEIGHT = 60;
const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const EMPTY_QUEUED_MESSAGES = [] as const;
const REMOTE_FOLLOW_UP_ACTIONS = [
  {
    id: "queue",
    title: msg({ context: "verb, send after the current turn" })`Queue`,
    subtitle: msg("Run after the current turn"),
  },
  {
    id: "steer",
    title: msg("Steer now"),
    subtitle: msg("Interrupt what the agent is doing"),
  },
] as const;

function makeMobileRequestId(): string {
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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

interface QueuedRemoteItem {
  readonly queuedRunId: RunId;
  readonly text: string;
}

function LinkedRemoteQueueModal(props: {
  readonly visible: boolean;
  readonly items: ReadonlyArray<QueuedRemoteItem>;
  readonly activeRunId: RunId | null;
  readonly busyRunId: RunId | null;
  readonly onEdit: (item: QueuedRemoteItem) => void;
  readonly onSteer: (queuedRunId: RunId) => void;
  readonly onCancel: (queuedRunId: RunId) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View
        className="flex-1 bg-sheet"
        style={{ paddingTop: 18, paddingBottom: Math.max(insets.bottom, 14) }}
      >
        <View className="flex-row items-center justify-between border-b border-border-subtle px-4 pb-3">
          <Text className="font-t3-semibold text-base text-foreground">
            {gt`Queued (${props.items.length})`}
          </Text>
          <Button size="compact" tone="text" label={gt`Close`} onPress={props.onClose} />
        </View>
        {props.items.length === 0 ? (
          <View className="flex-1 items-center justify-center px-6">
            <Text className="text-center text-sm text-foreground-muted">
              <T>No queued messages.</T>
            </Text>
          </View>
        ) : (
          <ScrollView className="flex-1" contentContainerClassName="gap-3 px-4 py-4">
            {props.items.map((item) => {
              const busy = props.busyRunId === item.queuedRunId;
              return (
                <View
                  key={item.queuedRunId}
                  className="gap-2.5 rounded-2xl border border-border bg-card p-3.5"
                >
                  <Text className="text-sm text-foreground">
                    {item.text || gt`(Attachment message)`}
                  </Text>
                  <View className="flex-row items-center justify-end gap-2">
                    <Button
                      size="compact"
                      tone="secondary"
                      label={gt`Edit`}
                      disabled={busy}
                      onPress={() => props.onEdit(item)}
                    />
                    {props.activeRunId ? (
                      <Button
                        size="compact"
                        tone="primary"
                        label={gt`Steer`}
                        disabled={busy}
                        onPress={() => props.onSteer(item.queuedRunId)}
                      />
                    ) : null}
                    <Button
                      size="compact"
                      tone="danger"
                      label={gt`Cancel queued message`}
                      disabled={busy}
                      onPress={() => props.onCancel(item.queuedRunId)}
                    />
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

function LinkedRemoteComposer(props: {
  readonly target: LinkedThreadTarget;
  readonly working: boolean;
  readonly draft: string;
  readonly onChangeDraft: (text: string) => void;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
  readonly onRemoveAttachment: (attachmentId: string) => void;
  readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability>;
  readonly currentModelSelection: ModelSelection | null;
  readonly fallbackModelId: string | null;
  readonly sending: boolean;
  readonly stopping: boolean;
  readonly hidden: boolean;
  readonly bottomInset: number;
  readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
  readonly rowRef: ReturnType<typeof useAnimatedRef<Animated.View>>;
  readonly rowHeight: ReturnType<typeof useSharedValue<number>>;
  readonly onSend: (mode?: "auto" | "queue" | "steer") => Promise<void>;
  readonly onStop: () => Promise<void>;
  readonly onOpenModelPicker: () => void;
  readonly onEditorFocusChange: (focused: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { editorRef, rowRef, rowHeight } = props;
  const { colors } = useControlTheme();
  const bodyText = useComposerTextRole();
  const editorTextStyle = useComposerTextStyle(bodyText);
  const { controlSize, borderRadius, paddingVertical } = useComposerChrome();
  const hasContent = props.draft.length > 0;
  const compactEditor = useCompactComposerEditor(bodyText, hasContent, true);
  useAnimatedReaction(
    () => compactEditor.rowHeight.value,
    (height) => {
      rowHeight.set(height);
    },
    [compactEditor.rowHeight, rowHeight],
  );

  const { modelOption, providerDriver } = findRemoteModelOption(
    props.providers,
    props.currentModelSelection,
    props.fallbackModelId,
  );
  const canSend = !props.sending && (props.draft.trim() !== "" || props.attachments.length > 0);
  const showStop = props.working && !canSend;
  const showAttachmentStrip = compactEditor.isExpanded && props.attachments.length > 0;
  const sendButton = (
    <ComposerActionButton
      size={controlSize}
      accessibilityLabel={props.working ? gt`Send a follow-up` : gt`Send`}
      icon="arrow.up"
      variant="primary"
      disabled={!canSend}
      onPress={() => void props.onSend("auto")}
    />
  );

  return (
    <View
      className="w-full px-3 pt-1"
      style={{ paddingBottom: props.bottomInset + COMPOSER_BOTTOM_GUTTER }}
    >
      <ComposerSurface
        animateLayout={false}
        style={{
          borderRadius,
          borderCurve: "circular",
          overflow: "hidden",
          paddingVertical,
        }}
      >
        {showAttachmentStrip ? (
          <View className="px-3 pb-1 pt-2">
            <ComposerAttachmentStrip
              attachments={props.attachments}
              onRemove={props.onRemoveAttachment}
            />
          </View>
        ) : null}
        <View onLayout={compactEditor.onRowLayout}>
          <View className="flex-row items-end">
            <ComposerAttachmentButton
              size={controlSize}
              disabled={props.sending}
              supportsFiles
              onPickMedia={props.onPickMedia}
              onPickFiles={props.onPickFiles}
            />
            <Animated.View
              ref={rowRef}
              className="min-w-0 flex-1"
              onLayout={compactEditor.onEditorLayout}
              style={[
                {
                  minWidth:
                    compactEditor.isExpanded || props.attachments.length > 0
                      ? 0
                      : INLINE_EDITOR_MIN_WIDTH,
                },
                compactEditor.containerStyle,
                compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
              ]}
            />
            <Animated.View style={compactEditor.editorStyle}>
              <ComposerEditor
                ref={editorRef}
                hidden={props.hidden}
                multiline
                value={props.draft}
                readOnly={props.sending}
                onChangeText={props.onChangeDraft}
                onFocus={() => props.onEditorFocusChange(true)}
                onBlur={() => props.onEditorFocusChange(false)}
                onSubmit={(alternate) =>
                  void props.onSend(alternate && props.working ? "steer" : "auto")
                }
                placeholder={
                  props.working
                    ? gt`Send a follow-up on ${{ label: props.target.label }}…`
                    : gt`Message ${{ label: props.target.label }}…`
                }
                {...compactEditor.editorProps}
                textStyle={editorTextStyle}
              />
            </Animated.View>
            {!showAttachmentStrip && props.attachments.length > 0 ? (
              <View className="h-[44px] shrink-0 flex-row items-center gap-1 pl-1">
                {props.attachments.slice(0, 2).map((attachment) => (
                  <ComposerAttachmentThumbnail
                    key={attachment.id}
                    attachment={attachment}
                    size={30}
                    borderRadius={8}
                    compact
                  />
                ))}
                {props.attachments.length > 2 ? (
                  <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
                    <Text className="text-2xs font-t3-bold text-foreground-muted">
                      +{props.attachments.length - 2}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            <View
              className="min-w-0 shrink flex-row items-center"
              style={compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined}
            >
              {props.providers.length > 0 ? (
                <Animated.View
                  key={compactEditor.isExpanded ? "expanded" : "compact"}
                  className="min-w-0 shrink flex-row items-center"
                  entering={compactEditor.toolbarControlsEntering}
                >
                  <ComposerModelControl
                    modelOption={modelOption}
                    selection={props.currentModelSelection}
                    provider={providerDriver}
                    prompt={props.draft}
                    surfaceColor={colors["--color-composer-surface"]}
                    size={controlSize}
                    iconOnly={!compactEditor.isExpanded && props.draft.length > 0}
                    onPress={props.onOpenModelPicker}
                  />
                </Animated.View>
              ) : null}
              {showStop ? (
                <ComposerActionButton
                  size={controlSize}
                  accessibilityLabel={gt`Stop agent`}
                  icon="stop.fill"
                  variant="danger"
                  disabled={props.stopping}
                  onPress={() => void props.onStop()}
                />
              ) : props.working && canSend ? (
                <Menu
                  accessibilityLabel={gt`Choose how to send this message`}
                  shouldOpenOnLongPress
                  actions={REMOTE_FOLLOW_UP_ACTIONS.map((action) => ({
                    id: action.id,
                    title: m(action.title),
                    subtitle: m(action.subtitle),
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    const mode = nativeEvent.event === "steer" ? "steer" : "queue";
                    void props.onSend(mode);
                  }}
                >
                  {sendButton}
                </Menu>
              ) : (
                sendButton
              )}
            </View>
          </View>
        </View>
      </ComposerSurface>
    </View>
  );
}

const subscribeAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
};
const appIsActive = () => AppState.currentState === "active";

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
  const { layout } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const registry = useContext(RegistryContext);
  const { colorScheme } = useControlTheme();
  const presentation = props.presentation ?? { onClose: () => goBack() };
  const inInspector = "onMaximize" in presentation;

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

  const preferences = useAtomValue(mobilePreferencesAtom);
  const toolCallVisibility = AsyncResult.isSuccess(preferences)
    ? (preferences.value.toolCallVisibility ?? "showAll")
    : "showAll";

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<ReadonlyArray<DraftComposerAttachment>>([]);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [forking, setForking] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [queueSheetOpen, setQueueSheetOpen] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<RunId | null>(null);
  const [userInputDraftsByRequest, setUserInputDraftsByRequest] = useState<
    Record<string, Record<string, PendingUserInputDraftAnswer>>
  >({});
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly collapsed: boolean;
  } | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const [headerMaterialVisible, setHeaderMaterialVisible] = useState(false);

  const configureThread = useAtomCommand(peerLinkEnvironment.remoteConfigureThread, {
    reportFailure: false,
  });
  const manageThread = useAtomCommand(peerLinkEnvironment.remoteManageThread, {
    reportFailure: false,
  });
  const forkThread = useAtomCommand(peerLinkEnvironment.remoteForkThread, {
    reportFailure: false,
  });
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

  const queuedItems: ReadonlyArray<QueuedRemoteItem> = (() => {
    if (!projection) return [];
    const messageById = new Map(projection.messages.map((entry) => [entry.id, entry]));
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

  const pendingRequests =
    projection === null
      ? { approvals: [], userInputs: [] }
      : derivePendingThreadRequests({
          runtimeRequests: projection.runtimeRequests,
          turnItems: projection.visibleTurnItems.map((row) => row.item),
        });
  const activePendingUserInput: PendingUserInput | null =
    pendingRequests.userInputs[0] === undefined
      ? null
      : { ...pendingRequests.userInputs[0], dismissible: false };
  const activeUserInputRequestId = activePendingUserInput?.requestId ?? null;
  const hasPendingApproval = linkedThreadHasPendingApproval(projection);

  const activeUserInputDrafts =
    activeUserInputRequestId === null
      ? {}
      : (userInputDraftsByRequest[activeUserInputRequestId] ?? {});
  const activeUserInputAnswers =
    activePendingUserInput === null
      ? null
      : buildPendingUserInputAnswers(activePendingUserInput.questions, activeUserInputDrafts);

  const userInputToggled =
    activeUserInputRequestId !== null && userInputToggle?.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;

  const catalogThread = catalog?.threads.find((t) => t.threadId === target.threadId) ?? null;
  const projectName =
    catalog?.projects.find(
      (p) => p.projectId === (projection?.thread.projectId ?? catalogThread?.projectId),
    )?.title ?? null;

  const currentModelSelection = projection?.thread.modelSelection ?? null;
  const { modelOption: activeModelOption } = findRemoteModelOption(
    providers,
    currentModelSelection,
    catalogThread?.model ?? null,
  );
  const currentModelLabel =
    activeModelOption?.shortName ??
    activeModelOption?.label ??
    currentModelSelection?.model ??
    catalogThread?.model ??
    null;

  const writeAccess =
    offersBridge && canOperate
      ? linkedThreadWriteAccess({ access: catalog?.access, projection })
      : "read_only";
  const writable = writeAccess === "writable" && projection !== null;

  const connection = useConnectLinkedEnvironment(target);
  const connectState = connection.state;
  const openThread = useOpenLinkedThread();
  const shown = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount so an async connect completion does not navigate away after unmount
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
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
    if (forking) return;
    setForking(true);
    const result = await forkThread({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        ...(runId === undefined ? {} : { runId }),
      },
    });
    setForking(false);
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

  const handlePickMedia = async (source: ComposerMediaSource) => {
    const picked = await pickComposerImages({
      existingCount: attachments.length,
      source,
      resizeImages: true,
    });
    if (picked.error) {
      setComposerError(picked.error);
      return;
    }
    if (picked.images.length > 0) {
      setComposerError(null);
      setAttachments((prev) => [...prev, ...picked.images]);
    }
  };

  const handlePickFiles = async () => {
    const picked = await pickComposerFiles({
      existingCount: attachments.length,
      resizeImages: true,
    });
    if (picked.error) {
      setComposerError(picked.error);
      return;
    }
    if (picked.files.length > 0) {
      setComposerError(null);
      setAttachments((prev) => [...prev, ...picked.files]);
    }
  };

  const handleSend = async (mode: "auto" | "queue" | "steer" = "auto") => {
    const trimmed = draft.trim();
    if ((trimmed === "" && attachments.length === 0) || sending) return;
    setSending(true);
    setComposerError(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (attachments.length > 0) {
      const encoded: PeerLinkRemoteUploadAttachment[] = [];
      for (const att of attachments) {
        const read = await readAttachmentAsBase64(att).catch(() => null);
        if (read === null) {
          setComposerError(gt`Could not read attachment ${att.name}.`);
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
        listRef.current?.scrollToEnd({ animated: true });
      } else {
        setComposerError(Cause.pretty(sent.cause));
      }
      return;
    }

    const sent = await sendMessage({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        message: trimmed,
        mode,
        clientRequestId: makeMobileRequestId(),
      },
    });
    setSending(false);
    if (sent._tag === "Success") {
      setDraft("");
      listRef.current?.scrollToEnd({ animated: true });
    } else {
      setComposerError(Cause.pretty(sent.cause));
    }
  };

  const handleStop = async () => {
    if (stopping) return;
    setStopping(true);
    setComposerError(null);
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
      setComposerError(Cause.pretty(result.cause));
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
          if (result._tag === "Failure") setComposerError(Cause.pretty(result.cause));
        });
      },
    });
  };

  const handleSteerQueued = (queuedRunId: RunId) => {
    if (!activeRunId) return;
    setBusyQueueId(queuedRunId);
    void manageQueue({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        action: "promote_to_steer",
        queuedRunId,
        targetRunId: activeRunId,
      },
    }).then((result) => {
      setBusyQueueId(null);
      if (result._tag === "Failure") setComposerError(Cause.pretty(result.cause));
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
      if (result._tag === "Failure") setComposerError(Cause.pretty(result.cause));
    });
  };

  const handleSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => {
    setUserInputDraftsByRequest((prev) => {
      const current = prev[requestId] ?? {};
      return {
        ...prev,
        [requestId]: {
          ...current,
          [question.id]: togglePendingUserInputOptionSelection(
            question,
            current[question.id],
            value,
          ),
        },
      };
    });
  };

  const handleChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    const question = activePendingUserInput?.questions.find((q) => q.id === questionId);
    if (!question) return;
    setUserInputDraftsByRequest((prev) => {
      const current = prev[requestId] ?? {};
      return {
        ...prev,
        [requestId]: {
          ...current,
          [questionId]: setPendingUserInputCustomAnswer(
            question,
            current[questionId],
            customAnswer,
          ),
        },
      };
    });
  };

  const handleSubmitUserInput = async () => {
    if (!activePendingUserInput || !activeUserInputAnswers) return;
    setRespondingUserInputId(activePendingUserInput.requestId);
    setComposerError(null);
    const result = await respondQuestion({
      environmentId: target.viaEnvironmentId,
      input: {
        environmentId: target.environmentId,
        threadId: target.threadId,
        requestId: activePendingUserInput.requestId,
        answers: activeUserInputAnswers,
      },
    });
    setRespondingUserInputId(null);
    if (result._tag === "Failure") {
      setComposerError(Cause.pretty(result.cause));
      return;
    }
    setUserInputDraftsByRequest((prev) => {
      const next = { ...prev };
      delete next[activePendingUserInput.requestId];
      return next;
    });
  };

  const handleCiteAssistantText = (citation: AssistantCitation): boolean => {
    const serialized = serializeAssistantCitation(citation);
    setDraft((prev) => (prev.trim() === "" ? `${serialized} ` : `${prev}\n${serialized} `));
    composerEditorRef.current?.focus();
    return true;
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

  // Feed + keyboard + floating overlay geometry aligned with ThreadDetailScreen.
  const listRef = useRef<LegendListRef>(null);
  const composerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerOverlayRef = useAnimatedRef<Animated.View>();
  const composerRowRef = useAnimatedRef<Animated.View>();
  const composerRowHeight = useSharedValue(0);
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const windowHeight = useWindowDimensions().height;
  const navigationHeaderHeight = useBarOverlap();
  const screenAreaHeight = screenHeight ?? windowHeight;
  const composerBottomInset = useComposerBottomInset();
  const composerKeyboardOffset = composerBottomInset;
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();
  const estimatedOverlayHeight = DEFAULT_COMPOSER_HEIGHT + composerBottomInset;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const { freeze } = useKeyboardScrollToEnd({ listRef });

  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  const userInputInsetProgress = useDerivedValue<number>(() => {
    if (userInputMotion === "collapsed") return 0;
    return userInputMotion === "fresh" ? 1 : withTiming(1, USER_INPUT_TOGGLE_TIMING);
  }, [userInputMotion]);
  const userInputCardCoverage = useSharedValue(0);
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);

  const floatingStatus: FloatingWorkingStatus | null = stopping
    ? { kind: "stop", unresponsive: false, label: gt`Stopping…`, action: null }
    : null;
  const showFloatingStatus = floatingStatus !== null || queuedItems.length > 0;
  const floatingCoverageTarget = showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const floatingControlCoverage = useDerivedValue(
    () => withTiming(floatingCoverageTarget, { duration: 180, reduceMotion: ReduceMotion.System }),
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  const combinedContentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          Math.max(FEED_END_GAP, floatingControlCoverage.value) +
          (userInputCoverageApplies
            ? userInputInsetProgress.value * userInputCardCoverage.value
            : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, userInputCoverageApplies],
  );
  const floatingControlLift = useDerivedValue(
    () =>
      userInputCoverageApplies
        ? Math.max(
            0,
            userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value,
          )
        : 0,
    [userInputCoverageApplies],
  );

  const measureComposerOverlay = () => {
    "worklet";
    const overlay = measure(composerOverlayRef);
    if (overlay === null) return;
    const row = measure(composerRowRef);
    contentInsetEndAdjustment.set(
      overlay.height + (row === null ? 0 : composerRowHeight.get() - row.height),
    );
  };
  useAnimatedReaction(
    () => composerRowHeight.get(),
    (height, previous) => {
      if (!questionInFlow && previous !== null && height !== previous) measureComposerOverlay();
    },
    [questionInFlow],
  );

  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: -keyboardTranslation.value,
      navigationHeaderHeight,
      composerOverlapHeight:
        composerBottomInset +
        (questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0),
    }),
  );

  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const handleComposerOverlayLayout = () => {
    if (!questionInFlow) scheduleOnUI(measureComposerOverlay);
  };

  const handleScrollToEnd = () => {
    setIsAtEnd(true);
    listRef.current?.scrollToEnd({ animated: true });
  };
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) return;
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };

  const layoutVariant = layout.variant;
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const workspaceContentWidth = useWorkspaceContentWidth();
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(
            0,
            workspaceContentWidth.value - controlInsets.left - controlInsets.right,
          ),
          right: undefined,
        }
      : { width: "auto", right: controlInsets.right },
  );
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };

  const contentPresentation: ThreadContentPresentation =
    view === null || projection === null
      ? failure === null
        ? { kind: "loading" }
        : { kind: "unavailable", title: failure.title, detail: failure.detail }
      : THREAD_CONTENT_READY;

  const showHistoryError =
    view !== null && view.thread.historyCursor !== null && view.history.failed;
  const historyControls: ThreadFeedHistoryControls = {
    hasMoreHistory: view?.thread.historyCursor != null,
    loading: view?.history.loading ?? false,
    error: showHistoryError ? gt`Could not load earlier turns. Try again.` : null,
    onLoadEarlier: () => {
      view?.loadEarlier();
    },
    onLoadThrough: () => {
      view?.loadEarlier();
    },
    gaps: [],
    onLoadGap: async () => {},
    hasDeferredTurnWork: false,
  };

  const connectNotice =
    connectState.phase === "connecting" ? (
      <Text accessibilityLiveRegion="polite" className="px-4 py-1 text-xs text-foreground-muted">
        {gt`Connecting to ${{ environment: label }}...`}
      </Text>
    ) : connectState.phase === "unreachable" ? (
      <View
        accessibilityLiveRegion="polite"
        className="mx-4 gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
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

  const composerSlotHidden = activeUserInputRequestId !== null && writable;
  const showScrollToEndButton =
    !isAtEnd &&
    contentPresentation.kind === "ready" &&
    baseFeed.length > 0 &&
    !(activeUserInputRequestId !== null && !userInputCollapsed);

  return (
    <View collapsable={false} className="flex-1 bg-screen" onLayout={handleScreenLayout}>
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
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
          hideBottomBorder={!headerMaterialVisible}
        />
      )}

      <View className="flex-1">
        <View
          pointerEvents="none"
          className={
            Platform.OS === "android"
              ? "absolute inset-0 bg-thread-canvas"
              : "absolute inset-0 bg-screen"
          }
        />
        <RenderErrorBoundary
          key={`${target.viaEnvironmentId}:${target.environmentId}:${target.threadId}`}
          renderFallback={(fallback) => (
            <RenderFailureView
              {...fallback}
              title={gt`The conversation couldn't be displayed`}
              bottomInset={estimatedOverlayHeight}
            />
          )}
        >
          <ThreadFeedBridgeContext.Provider
            value={{
              target,
              canFork: writable,
              forking,
              onForkFromRun: (runId) => void handleFork(runId),
            }}
          >
            <ThreadFeed
              toolCallVisibility={toolCallVisibility}
              environmentId={target.environmentId}
              threadId={target.threadId}
              detailRef={null}
              threadTitle={headerTitle}
              feed={baseFeed}
              queuedMessages={EMPTY_QUEUED_MESSAGES}
              dispatchingMessageId={null}
              onEditPendingMessage={null}
              contentPresentation={contentPresentation}
              latestRun={latestRun}
              activeWorkStartedAt={activeWorkStartedAt}
              listRef={listRef}
              freeze={freeze}
              anchorMessageId={null}
              contentInsetEndAdjustment={combinedContentInsetEndAdjustment}
              keyboardOffset={composerKeyboardOffset}
              fitShortFeedToViewport={questionInFlow && !isKeyboardVisible}
              contentBottomInset={
                questionInFlow
                  ? 0
                  : estimatedOverlayHeight +
                    (showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : FEED_END_GAP)
              }
              contentMaxWidth={contentMaxWidth}
              contentSideInsets={deriveContentSideInsets(nativeMetrics)}
              layoutVariant={layoutVariant}
              usesAutomaticContentInsets={NATIVE_LIQUID_GLASS_SUPPORTED && !inInspector}
              onHeaderMaterialVisibilityChange={setHeaderMaterialVisible}
              onIsAtEndChange={setIsAtEnd}
              historyControls={historyControls}
              onCiteAssistantText={writable ? handleCiteAssistantText : undefined}
              footer={
                failure !== null && projection !== null ? (
                  <FailureCard failure={failure} stale onRetry={retry} />
                ) : null
              }
            />
          </ThreadFeedBridgeContext.Provider>
        </RenderErrorBoundary>
      </View>

      <KeyboardStickyView
        pointerEvents="box-none"
        style={
          questionInFlow
            ? {
                marginLeft: controlInsets.left,
                marginRight: controlInsets.right,
                marginBottom: controlInsets.bottom,
              }
            : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
        }
        offset={{ closed: 0, opened: composerKeyboardOffset }}
      >
        <Animated.View
          pointerEvents="box-none"
          style={
            questionInFlow
              ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
              : columnComposerWidthStyle
                ? [
                    {
                      position: "absolute",
                      bottom: controlInsets.bottom,
                      left: controlInsets.left,
                      paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                    },
                    columnComposerWidthStyle,
                  ]
                : [
                    {
                      position: "absolute",
                      bottom: controlInsets.bottom,
                      left: controlInsets.left,
                      right: controlInsets.right,
                      paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                    },
                    composerWidthStyle,
                  ]
          }
        >
          <Animated.View
            ref={composerOverlayRef}
            onLayout={handleComposerOverlayLayout}
            className="w-full"
          >
            <View className="w-full self-center" style={{ maxWidth: contentMaxWidth }}>
              <FloatingWorkingControl
                colorScheme={colorScheme}
                status={floatingStatus}
                lift={floatingControlLift}
                devicePreview={null}
                browserPreview={null}
                showScrollToEnd={showScrollToEndButton}
                onScrollToEnd={handleScrollToEnd}
                agents={null}
                onOpenAgents={() => {}}
                queuedCount={queuedItems.length}
                onOpenQueue={() => {
                  Keyboard.dismiss();
                  setQueueSheetOpen(true);
                }}
              />
              <View className="w-full gap-2">
                {connectNotice}
                {composerError !== null ? (
                  <Animated.View
                    className="shrink-0"
                    entering={FadeInDown.duration(180)}
                    exiting={FadeOut.duration(120)}
                  >
                    <ComposerErrorNotice
                      message={composerError}
                      onDismiss={() => setComposerError(null)}
                    />
                  </Animated.View>
                ) : null}
                {writable && hasPendingApproval ? (
                  <View className="mx-4 rounded-2xl border border-warning-border bg-warning/15 px-3 py-2">
                    <Text className="text-xs text-foreground">
                      {gt`Permission approvals cannot be submitted over a link. Approve directly on ${{ label: target.label }} or use auto/full-access.`}
                    </Text>
                  </View>
                ) : null}
                {writable && activePendingUserInput ? (
                  <Animated.View
                    className="shrink-0 px-4 pb-3"
                    style={{ paddingBottom: composerBottomInset }}
                    onLayout={
                      Platform.OS === "ios"
                        ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                        : undefined
                    }
                    entering={FadeInDown.duration(220)}
                    exiting={FadeOut.duration(140)}
                  >
                    <PendingUserInputCard
                      environmentId={target.environmentId}
                      threadId={target.threadId}
                      workspaceRoot={null}
                      canOperateThread={writable}
                      pendingUserInput={activePendingUserInput}
                      maxHeight={pendingUserInputMaxHeight}
                      collapsed={userInputCollapsed}
                      onToggleCollapsed={handleToggleUserInputCollapsed}
                      onStopThread={() => void handleStop()}
                      cardProgress={userInputCardProgress}
                      cardCoverage={userInputCardCoverage}
                      onLayout={
                        Platform.OS === "ios"
                          ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                          : undefined
                      }
                      drafts={activeUserInputDrafts}
                      answers={activeUserInputAnswers}
                      respondingUserInputId={respondingUserInputId}
                      onSelectOption={handleSelectUserInputOption}
                      onChangeCustomAnswer={handleChangeUserInputCustomAnswer}
                      onSubmit={handleSubmitUserInput}
                      onDismiss={async () => {}}
                    />
                  </Animated.View>
                ) : null}
              </View>
            </View>

            <View
              className="w-full self-center"
              style={[
                { maxWidth: contentMaxWidth },
                composerSlotHidden ? { display: "none" } : undefined,
              ]}
            >
              {writable ? (
                <LinkedRemoteComposer
                  target={target}
                  working={working}
                  draft={draft}
                  onChangeDraft={setDraft}
                  attachments={attachments}
                  onPickMedia={handlePickMedia}
                  onPickFiles={handlePickFiles}
                  onRemoveAttachment={(attachmentId) =>
                    setAttachments((prev) => prev.filter((item) => item.id !== attachmentId))
                  }
                  providers={providers}
                  currentModelSelection={currentModelSelection}
                  fallbackModelId={catalogThread?.model ?? null}
                  sending={sending}
                  stopping={stopping}
                  hidden={composerSlotHidden}
                  bottomInset={composerBottomInset}
                  editorRef={composerEditorRef}
                  rowRef={composerRowRef}
                  rowHeight={composerRowHeight}
                  onSend={handleSend}
                  onStop={handleStop}
                  onOpenModelPicker={() => setModelPickerOpen(true)}
                  onEditorFocusChange={() => {}}
                />
              ) : (
                <View
                  className="px-3 pt-1"
                  style={{ paddingBottom: composerBottomInset + COMPOSER_BOTTOM_GUTTER }}
                >
                  <ReadOnlyComposerBar>
                    <View accessible className="min-w-0 flex-1 gap-0.5">
                      <Text numberOfLines={1} className="font-t3-bold text-sm text-foreground">
                        <T>Read-only</T>
                      </Text>
                      <Text
                        numberOfLines={1}
                        className="font-sans text-xs text-foreground-secondary"
                      >
                        {working
                          ? gt`On ${{ label }} via ${{ via }} · Working`
                          : gt`On ${{ label }} via ${{ via }}`}
                      </Text>
                    </View>
                    <Button
                      tone="secondary"
                      label={gt`Connect to interact`}
                      loading={connectState.phase === "connecting"}
                      onPress={() => void connect()}
                    />
                  </ReadOnlyComposerBar>
                </View>
              )}
            </View>
          </Animated.View>
        </Animated.View>
      </KeyboardStickyView>

      <LinkedThreadModelPickerModal
        visible={modelPickerOpen}
        providers={providers}
        currentSelection={currentModelSelection}
        saving={savingModel}
        onSelect={handleSelectModel}
        onClose={() => setModelPickerOpen(false)}
      />
      <LinkedRemoteQueueModal
        visible={queueSheetOpen}
        items={queuedItems}
        activeRunId={activeRunId}
        busyRunId={busyQueueId}
        onEdit={handleEditQueued}
        onSteer={handleSteerQueued}
        onCancel={handleCancelQueued}
        onClose={() => setQueueSheetOpen(false)}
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
