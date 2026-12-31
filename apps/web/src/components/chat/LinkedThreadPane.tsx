import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import {
  isLinkedThreadWorking,
  linkedThreadFailure,
  linkedThreadHasPendingApproval,
  linkedThreadPendingQuestions,
  linkedThreadWriteAccess,
  type LinkedThreadPendingQuestion,
} from "@t3tools/client-runtime/linked-thread";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Cause from "effect/Cause";
import { T, useGT, useMessages, Var } from "gt-react";
import { ArrowUpIcon, EyeIcon, PlugIcon, ShieldAlertIcon, SquareIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { SubagentPaneHeader } from "./SideThreadPane";

import { useStableCallback } from "../../hooks/useStableCallback";
import { type LinkedThreadSurface, linkedThreadTitle } from "../../linkedThreadSurface";
import { useEnvironment } from "../../state/environments";
import {
  linkedThreadItemSource,
  useConnectLinkedEnvironment,
  useLinkedThreadView,
} from "../../state/linkedThreadView";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ComposerBannerStack, type ComposerBannerStackItem } from "./ComposerBannerStack";
import { ComposerSurface } from "./ComposerSurface";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
  ReadOnlyComposerStatus,
} from "./ReadOnlyComposerBar";
import { ReadOnlyThreadTimeline } from "./ReadOnlyThreadTimeline";

/**
 * Stands where a composer would when the thread takes no messages from here.
 */
function LinkedThreadReadOnlyComposer(props: {
  readonly label: string;
  readonly via: string;
  readonly working: boolean;
  readonly fencedExisting: boolean;
  readonly action?: ReactNode;
  readonly notice?: ComposerBannerStackItem | null;
}) {
  const { label, via } = props;
  const gt = useGT();
  return (
    <div className="chat-composer-lane flex shrink-0 flex-col gap-1 pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      {props.notice ? <ComposerBannerStack items={[props.notice]} detached /> : null}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className="relative z-10">
            <ReadOnlyComposerBar actions={props.action}>
              <ReadOnlyComposerLead>
                <EyeIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate font-medium text-foreground">
                  <T>Read-only</T>
                </span>
              </ReadOnlyComposerLead>
              <ReadOnlyComposerStatus role="status">
                {props.fencedExisting
                  ? gt`On ${{ label }} via ${{ via }} · Full-access link required to message existing threads`
                  : props.working
                    ? gt`On ${{ label }} via ${{ via }} · Working`
                    : gt`On ${{ label }} via ${{ via }}`}
              </ReadOnlyComposerStatus>
            </ReadOnlyComposerBar>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}

function LinkedQuestionCard(props: {
  readonly question: LinkedThreadPendingQuestion;
  readonly submitting: boolean;
  readonly onSubmit: (answers: Record<string, unknown>) => Promise<void>;
}) {
  const gt = useGT();
  const [answers, setAnswers] = useState<Record<string, string>>({});

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-xs">
      {props.question.questions.map((entry) => {
        const currentValue = answers[entry.id] ?? "";
        return (
          <div key={entry.id} className="flex flex-col gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-muted-foreground">{entry.header}</span>
              <span className="text-sm text-foreground">{entry.question}</span>
            </div>
            {entry.options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {entry.options.map((option) => {
                  const selected = currentValue === option.label;
                  return (
                    <Button
                      key={option.label}
                      type="button"
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      onClick={() =>
                        setAnswers((prev) => ({
                          ...prev,
                          [entry.id]: option.label,
                        }))
                      }
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            <Input
              value={currentValue}
              onChange={(event) =>
                setAnswers((prev) => ({ ...prev, [entry.id]: event.target.value }))
              }
              placeholder={gt`Type your answer…`}
            />
          </div>
        );
      })}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={props.submitting}
          onClick={() => void props.onSubmit(answers)}
        >
          {props.submitting ? <Spinner size="sm" /> : null}
          <T>Submit answer</T>
        </Button>
      </div>
    </div>
  );
}

let nextRemoteComposerSeq = 0;
function makeComposerRequestId(): string {
  nextRemoteComposerSeq += 1;
  return `web-peer-msg-${Date.now()}-${nextRemoteComposerSeq}`;
}

function LinkedThreadInteractiveComposer(props: {
  readonly surface: LinkedThreadSurface;
  readonly via: string;
  readonly working: boolean;
  readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability>;
  readonly currentModelKey: string | null;
  readonly pendingQuestions: ReadonlyArray<LinkedThreadPendingQuestion>;
  readonly hasPendingApproval: boolean;
  readonly connectAction?: ReactNode;
  readonly notices: ReadonlyArray<ComposerBannerStackItem>;
}) {
  const { surface, via } = props;
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const sendMessage = useAtomCommand(peerLinkEnvironment.remoteSendMessage, {
    reportFailure: false,
  });
  const interruptThread = useAtomCommand(peerLinkEnvironment.remoteInterruptThread, {
    reportFailure: false,
  });
  const respondQuestion = useAtomCommand(peerLinkEnvironment.remoteRespondQuestion, {
    reportFailure: false,
  });
  const configureThread = useAtomCommand(peerLinkEnvironment.remoteConfigureThread, {
    reportFailure: false,
  });

  const modelOptions: Array<{
    readonly key: string;
    readonly providerInstanceId: ProviderInstanceId;
    readonly model: string;
    readonly label: string;
  }> = [];
  for (const provider of props.providers) {
    const providerLabel = provider.displayName ?? provider.driverKind;
    for (const model of provider.models) {
      modelOptions.push({
        key: `${provider.providerInstanceId}::${model.id}`,
        providerInstanceId: provider.providerInstanceId,
        model: model.id,
        label: `${providerLabel} · ${model.label ?? model.id}`,
      });
    }
  }

  const selectedModelOption =
    props.currentModelKey === null
      ? undefined
      : modelOptions.find((option) => option.key === props.currentModelKey);
  const currentModelDisplayLabel =
    selectedModelOption?.label ??
    (props.currentModelKey?.includes("::")
      ? props.currentModelKey.split("::")[1]
      : props.currentModelKey);

  const handleSend = async () => {
    const text = draft.trim();
    if (text === "" || sending) return;
    setSending(true);
    try {
      const result = await sendMessage({
        environmentId: surface.viaEnvironmentId,
        input: {
          environmentId: surface.environmentId,
          threadId: surface.threadId,
          message: text,
          mode: "auto",
          clientRequestId: makeComposerRequestId(),
        },
      });
      if (result._tag === "Success") {
        setDraft("");
      } else {
        toastManager.add({
          type: "error",
          title: gt`Could not send to ${{ label: surface.label }}`,
          description: Cause.pretty(result.cause),
        });
      }
    } finally {
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      const result = await interruptThread({
        environmentId: surface.viaEnvironmentId,
        input: {
          environmentId: surface.environmentId,
          threadId: surface.threadId,
          stop: true,
          clientRequestId: makeComposerRequestId(),
        },
      });
      if (result._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Could not stop thread on ${{ label: surface.label }}`,
          description: Cause.pretty(result.cause),
        });
      }
    } finally {
      setStopping(false);
    }
  };

  const handleModelChange = async (value: string | null) => {
    if (value === null) return;
    const picked = modelOptions.find((option) => option.key === value);
    if (!picked) return;
    const result = await configureThread({
      environmentId: surface.viaEnvironmentId,
      input: {
        environmentId: surface.environmentId,
        threadId: surface.threadId,
        modelSelection: {
          instanceId: picked.providerInstanceId,
          model: picked.model,
        },
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not change model on ${{ label: surface.label }}`,
        description: Cause.pretty(result.cause),
      });
    }
  };

  const banners: Array<ComposerBannerStackItem> = [...props.notices];
  if (props.hasPendingApproval) {
    banners.push({
      id: "remote-approval-unsupported",
      variant: "warning",
      icon: <ShieldAlertIcon />,
      title: gt`Permission approval required on ${{ label: surface.label }}`,
      description: gt`Approvals cannot be submitted over a link. Approve directly on ${{ label: surface.label }} or switch that thread to auto/full-access.`,
    });
  }

  return (
    <div className="chat-composer-lane flex shrink-0 flex-col gap-2 pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      {banners.length > 0 ? <ComposerBannerStack items={banners} detached /> : null}
      {props.pendingQuestions.map((question) => (
        <LinkedQuestionCard
          key={question.requestId}
          question={question}
          submitting={answeringId === question.requestId}
          onSubmit={async (answers) => {
            setAnsweringId(question.requestId);
            try {
              const result = await respondQuestion({
                environmentId: surface.viaEnvironmentId,
                input: {
                  environmentId: surface.environmentId,
                  threadId: surface.threadId,
                  requestId: question.requestId,
                  answers,
                },
              });
              if (result._tag === "Failure") {
                toastManager.add({
                  type: "error",
                  title: gt`Could not submit answer`,
                  description: Cause.pretty(result.cause),
                });
              }
            } finally {
              setAnsweringId(null);
            }
          }}
        />
      ))}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className="relative z-10 flex flex-col gap-2 p-3">
            <textarea
              rows={2}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                props.working
                  ? gt`Send a follow-up or steer on ${{ label: surface.label }}…`
                  : gt`Message ${{ label: surface.label }} via ${{ via }}…`
              }
              className="max-h-40 min-h-11 w-full resize-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-xs text-muted-foreground">
                  {props.working
                    ? gt`On ${{ label: surface.label }} via ${{ via }} · Working`
                    : gt`On ${{ label: surface.label }} via ${{ via }}`}
                </span>
                {modelOptions.length > 0 ? (
                  <Select
                    value={props.currentModelKey ?? undefined}
                    onValueChange={(value) => void handleModelChange(value)}
                  >
                    <SelectTrigger size="xs" variant="ghost">
                      <SelectValue placeholder={gt`Model`}>
                        {currentModelDisplayLabel ?? gt`Model`}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {modelOptions.map((option) => (
                        <SelectItem key={option.key} value={option.key}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                {props.connectAction}
                {props.working ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive-outline"
                    disabled={stopping}
                    onClick={() => void handleStop()}
                  >
                    {stopping ? <Spinner size="sm" /> : <SquareIcon aria-hidden />}
                    <T>Stop</T>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  disabled={sending || draft.trim() === ""}
                  onClick={() => void handleSend()}
                >
                  {sending ? <Spinner size="sm" /> : <ArrowUpIcon aria-hidden />}
                  <T>Send</T>
                </Button>
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}

/** Environments an unasked connect was tried for; a failed one waits for the button after that. */
const autoConnectTried = new Set<string>();

const NO_ATTACHMENT_URLS: ReadonlyMap<string, string> = new Map();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};

/**
 * A linked environment's thread, streamed through the environment this client is connected to
 * and drawn by the timeline every thread uses. When the hosting environment advertises
 * `linkRemoteBridge` and the link permits writes, messages, interrupts, question replies, and
 * model changes are bridged over the peer link without forwarding ports.
 */
export function LinkedThread(props: {
  /** The thread whose panel shows it as a tab, or null on the main screen. */
  readonly panelRef: ScopedThreadRef | null;
  readonly surface: LinkedThreadSurface;
  /** Whether it is showing; the stream runs only while it is. */
  readonly visible: boolean;
  /** What sits above the timeline on the main screen; a tab already names the thread. */
  readonly renderHeader?: (title: string) => ReactNode;
  /** Connect once without being asked; what it cannot do alone is left to the button. */
  readonly autoConnect?: boolean;
}) {
  const { surface, panelRef } = props;
  const gt = useGT();
  const m = useMessages();
  const viaEnvironment = useEnvironment(surface.viaEnvironmentId);
  const via = viaEnvironment?.label ?? gt`this environment`;
  const offersBridge = offersLinkedEnvironmentRemoteBridge(viaEnvironment?.serverConfig);
  const canOperate = useAtomValue(
    peerLinkEnvironment.remoteSendMessage.permissionAtom(surface.viaEnvironmentId),
  );
  const catalogQuery = useEnvironmentQuery(
    offersBridge
      ? peerLinkEnvironment.remoteCatalog({
          environmentId: surface.viaEnvironmentId,
          input: { environmentId: surface.environmentId },
        })
      : null,
  );
  const { view, error, retry } = useLinkedThreadView(panelRef, surface, props.visible);
  const [turnItemSource] = useState(() => linkedThreadItemSource(surface));
  const label = surface.label;
  const projection = view?.thread.projection ?? null;
  const connection = useConnectLinkedEnvironment(panelRef, surface);
  const connectState = connection.state;
  const connecting = connectState.phase === "connecting";
  const autoConnect = useEffectEvent(() => {
    if (props.autoConnect !== true || autoConnectTried.has(surface.environmentId)) return;
    autoConnectTried.add(surface.environmentId);
    void connection.connect({ unasked: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pairing starts a network exchange with another machine, once when a moved thread opens
  useEffect(() => autoConnect(), []);
  const connect = async () => {
    const outcome = await connection.connect();
    if (outcome.type === "connected") {
      toastManager.add({
        type: "success",
        title: gt`Connected to ${{ label }}`,
        description: gt`This device is paired with it and can use its threads.`,
      });
    }
  };
  const connectNotice: ComposerBannerStackItem | null =
    connectState.phase === "connecting"
      ? {
          id: "connecting",
          variant: "info",
          icon: <Spinner size="sm" />,
          title: gt`Connecting to ${{ label }}…`,
        }
      : connectState.phase === "unreachable"
        ? {
            id: "unreachable",
            variant: "warning",
            icon: <PlugIcon />,
            title: gt`${{ label: connectState.label }} is not reachable from this device`,
            description: gt`Join a network it is on, such as its Tailscale network, and try again. You can keep reading here.`,
          }
        : connectState.phase === "manual"
          ? {
              id: "manual",
              variant: "info",
              icon: <PlugIcon />,
              title: gt`${{ label: connectState.prefill.label }} needs a pairing code`,
              description: gt`Create one on it, then add it to this device as an environment.`,
              actions: (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => connection.addWithCode(connectState.prefill)}
                >
                  <T>Enter code</T>
                </Button>
              ),
            }
          : null;
  const connectAction = (
    <Button size="sm" variant="outline" disabled={connecting} onClick={() => void connect()}>
      <PlugIcon aria-hidden />
      <span className="@max-[320px]/composer-surface:sr-only">
        <T>Connect directly</T>
      </span>
    </Button>
  );
  const failure = error === null ? null : linkedThreadFailure(error, { via, label }, m);
  const retryAction = failure?.retryable ? (
    <AlertAction>
      <Button size="sm" variant="outline" onClick={retry}>
        <T>Try again</T>
      </Button>
    </AlertAction>
  ) : null;
  // A file or visual lives on the linked environment, which this client has no way to ask.
  const renderHtmlRender = useStableCallback(() => (
    <p className="chat-content-lane text-xs text-muted-foreground">
      {gt`Open this thread on ${{ label }} to see this visual.`}
    </p>
  ));
  const working = projection !== null && isLinkedThreadWorking(projection);
  const writeAccess =
    offersBridge && canOperate
      ? linkedThreadWriteAccess({ access: catalogQuery.data?.access, projection })
      : "read_only";
  const pendingQuestions = linkedThreadPendingQuestions(projection);
  const hasPendingApproval = linkedThreadHasPendingApproval(projection);
  const currentModelKey =
    projection !== null
      ? `${projection.thread.modelSelection.instanceId}::${projection.thread.modelSelection.model}`
      : null;

  const historyControls: MessagesTimelineHistoryControls | undefined =
    view === null || view.thread.historyCursor === null
      ? undefined
      : {
          hasMoreHistory: true,
          loading: view.history.loading,
          error: view.history.failed ? gt`Could not load earlier turns. Try again.` : null,
          onLoadEarlier: view.loadEarlier,
        };

  const composer =
    writeAccess === "writable" && projection !== null ? (
      <LinkedThreadInteractiveComposer
        surface={surface}
        via={via}
        working={working}
        providers={catalogQuery.data?.providers ?? []}
        currentModelKey={currentModelKey}
        pendingQuestions={pendingQuestions}
        hasPendingApproval={hasPendingApproval}
        connectAction={connectAction}
        notices={connectNotice ? [connectNotice] : []}
      />
    ) : (
      <LinkedThreadReadOnlyComposer
        label={label}
        via={via}
        working={working}
        fencedExisting={writeAccess === "fenced_existing"}
        notice={connectNotice}
        action={connectAction}
      />
    );

  return (
    // `data-chat-canvas` gives the timeline the side gutters it has in a thread's own chat.
    <div
      data-chat-canvas
      className="flex h-full min-h-0 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {props.renderHeader?.(
        linkedThreadTitle(
          { title: projection?.thread.title || surface.title },
          gt`Thread on ${{ label }}`,
        ),
      )}
      {projection === null ? (
        <>
          <div className="chat-composer-lane min-h-0 flex-1 overflow-y-auto py-3">
            <div className="chat-content-lane">
              {failure === null ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner size="sm" />
                  <T>
                    Reading from <Var>{label}</Var>…
                  </T>
                </div>
              ) : (
                <Alert variant="error">
                  <AlertTitle>{failure.title}</AlertTitle>
                  <AlertDescription>{failure.detail}</AlertDescription>
                  {retryAction}
                </Alert>
              )}
            </div>
          </div>
          {composer}
        </>
      ) : (
        <ReadOnlyThreadTimeline
          // No ":" so the timeline finds no environment thread behind the key.
          threadKey={`linked-${encodeURIComponent(surface.id)}`}
          projection={projection}
          historyControls={historyControls}
          turnItemSource={turnItemSource}
          attachmentUrls={noAttachmentUrls}
          onImageExpand={ignore}
          onFileOpen={ignore}
          renderHtmlRender={renderHtmlRender}
        >
          {() => (
            <>
              {failure === null ? null : (
                <div className="chat-composer-lane shrink-0 pb-2">
                  <div className="chat-content-lane">
                    <Alert variant="warning">
                      <AlertTitle>{failure.title}</AlertTitle>
                      <AlertDescription>
                        {failure.detail} <T>Showing what was read before.</T>
                      </AlertDescription>
                      {retryAction}
                    </Alert>
                  </div>
                </div>
              )}
              {composer}
            </>
          )}
        </ReadOnlyThreadTimeline>
      )}
    </div>
  );
}

/** A linked environment's thread as a right panel tab. Key it by its surface id. */
export function LinkedThreadPane(props: {
  /** The thread whose panel shows the tab. */
  readonly panelRef: ScopedThreadRef;
  readonly surface: LinkedThreadSurface;
  /** Whether the tab is showing; the stream runs only while it is. */
  readonly visible: boolean;
  readonly onBackToSubagents?: (() => void) | undefined;
  readonly onOpenInMainView?: (() => void) | undefined;
  readonly onClose?: (() => void) | undefined;
}) {
  const renderHeader =
    props.onBackToSubagents || props.onOpenInMainView
      ? (title: string) => (
          <SubagentPaneHeader
            title={title}
            onBackToSubagents={props.onBackToSubagents}
            onOpenInMainView={props.onOpenInMainView}
            onClose={props.onClose}
            trailing={
              <span className="shrink-0 text-2xs text-muted-foreground">
                <T>
                  on <Var>{props.surface.label}</Var>
                </T>
              </span>
            }
          />
        )
      : undefined;
  return (
    <LinkedThread
      panelRef={props.panelRef}
      surface={props.surface}
      visible={props.visible}
      {...(renderHeader ? { renderHeader } : {})}
    />
  );
}
