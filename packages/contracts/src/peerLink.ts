import * as Schema from "effect/Schema";

import { AuthEnvironmentScope, AuthMcpClientAccess } from "./auth.ts";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { EnvironmentMachineKind } from "./environment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2RunStatus } from "./orchestrationV2.ts";
import {
  OrchestratorMcpClientRequestId,
  OrchestratorMcpModelSelection,
  OrchestratorMcpProviderCapability,
  OrchestratorMcpThreadListRow,
  OrchestratorMcpThreadPullRequest,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadStatus,
} from "./orchestratorMcp.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import {
  ProviderInteractionMode,
  ProviderUserInputAnswers,
  RuntimeMode,
} from "./providerPolicy.ts";
import { ThreadLinkedPullRequest } from "./threadPullRequest.ts";
import { OrchestrationSearchThreadsInput } from "./threadSearch.ts";

/**
 * A link from this environment to another one (the peer). This environment
 * signed in to the peer's `/mcp` as an outside agent, with a pairing code from
 * the peer, so its agents can work there. The peer enforces the access chosen
 * at linking, and revokes the link from its own Connections.
 */
export const PeerLink = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  /** Addresses the peer was linked at, tried in order. */
  urls: Schema.Array(TrimmedNonEmptyString),
  access: AuthMcpClientAccess,
  linkedAt: Schema.DateTimeUtc,
  expiresAt: Schema.DateTimeUtc,
  lastReachedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastError: Schema.NullOr(Schema.String),
});
export type PeerLink = typeof PeerLink.Type;

/** Whether a link can be used now, as worked out when it is listed. */
export const PeerLinkStatus = Schema.Literals(["reachable", "unreachable", "expired"]);
export type PeerLinkStatus = typeof PeerLinkStatus.Type;

export const PeerLinkSummary = Schema.Struct({
  ...PeerLink.fields,
  status: PeerLinkStatus,
});
export type PeerLinkSummary = typeof PeerLinkSummary.Type;

/**
 * A link's name only, for a client that may read threads here but not manage access: enough to
 * name and open a linked environment's threads, without its addresses, access or health.
 */
export const PeerLinkName = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
});
export type PeerLinkName = typeof PeerLinkName.Type;

export const PeerLinkCreateInput = Schema.Struct({
  /** Where the peer answers: an https, Tailscale, LAN or loopback base URL. */
  url: TrimmedNonEmptyString,
  /** More addresses for the same peer, tried after `url`. */
  alternateUrls: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** A pairing code from the peer (`t3 pair` there, or its Connections settings). */
  pairingCode: TrimmedNonEmptyString,
  access: AuthMcpClientAccess,
  /**
   * The environment the user means. Addresses that answer as another one are
   * skipped, and only those that answer as this one are kept.
   */
  expectedEnvironmentId: Schema.optionalKey(EnvironmentId),
  /** What the user calls that environment, to name it when it cannot be reached. */
  expectedLabel: Schema.optionalKey(TrimmedNonEmptyString),
});
export type PeerLinkCreateInput = typeof PeerLinkCreateInput.Type;

export const PeerLinkRemoveInput = Schema.Struct({ environmentId: EnvironmentId });
export type PeerLinkRemoveInput = typeof PeerLinkRemoveInput.Type;

export const PeerLinkRemoveResult = Schema.Struct({
  removed: Schema.Boolean,
  // Whether the peer ended the link's session. Older servers never ask it to.
  endedThere: Schema.optionalKey(Schema.Boolean),
});
export type PeerLinkRemoveResult = typeof PeerLinkRemoveResult.Type;

/** Why linking or calling a peer failed, in words a user can act on. */
export class PeerLinkError extends Schema.TaggedError<PeerLinkError>()("PeerLinkError", {
  reason: Schema.Literals([
    "unreachable",
    "not_a_t3_environment",
    "incompatible",
    "self",
    "pairing_rejected",
    "expired",
    "unknown_link",
    "storage",
    "disabled",
  ]),
  message: Schema.String,
  /** The environment that answered at the addresses of the one the user picked, when one did. */
  answeredAs: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** What went wrong with one link, as a batch reports it per machine. */
export type PeerLinkFailureKind = "unreachable" | "code_refused" | "wrong_environment" | "other";

export const peerLinkFailureKind = (
  error: Pick<PeerLinkError, "reason" | "answeredAs">,
): PeerLinkFailureKind =>
  error.answeredAs !== undefined
    ? "wrong_environment"
    : error.reason === "unreachable" || error.reason === "not_a_t3_environment"
      ? "unreachable"
      : error.reason === "pairing_rejected"
        ? "code_refused"
        : "other";

/**
 * Where an environment serves one of its threads to an environment linked to it, signed in with
 * the link's own session as on `/mcp`. The stream carries the same items the owner's thread
 * subscription does; history pages and item detail are the owner's too.
 */
const PEER_LINK_THREAD_ROUTE_PREFIX = "/api/links/thread";
export const PEER_LINK_THREAD_STREAM_ROUTE = `${PEER_LINK_THREAD_ROUTE_PREFIX}/stream`;
export const PEER_LINK_THREAD_HISTORY_ROUTE = `${PEER_LINK_THREAD_ROUTE_PREFIX}/history`;
export const PEER_LINK_THREAD_ITEM_ROUTE = `${PEER_LINK_THREAD_ROUTE_PREFIX}/item`;

/** A thread on a linked environment, as a client of this environment names it. */
export const PeerLinkThreadInput = Schema.Struct({
  /** The linked environment the thread lives in. */
  environmentId: EnvironmentId,
  threadId: ThreadId,
});
export type PeerLinkThreadInput = typeof PeerLinkThreadInput.Type;

export const PeerLinkSubscribeThreadInput = Schema.Struct({
  ...PeerLinkThreadInput.fields,
  /** Omit for legacy clients, send null for a first read or the hash of a retained snapshot. */
  ifSnapshotMatches: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
  ),
  /** Opt in to compact snapshots where local turn items appear once in `visibleTurnItems`. */
  acceptCompactTurnItems: Schema.optional(Schema.Boolean),
  /** Opt in to body deduplication within the initial bounded snapshot. */
  acceptDedupedBodies: Schema.optional(Schema.Boolean),
  /** Opt in to incremental `text-delta` items instead of the full text on each streaming tick. */
  acceptTextDeltas: Schema.optional(Schema.Boolean),
  /** Opt in to preview-only settled reasoning, subagent, and checkpoint bodies. */
  acceptCompactItemBodies: Schema.optional(Schema.Boolean),
});
export type PeerLinkSubscribeThreadInput = typeof PeerLinkSubscribeThreadInput.Type;

export const PeerLinkThreadHistoryInput = Schema.Struct({
  ...PeerLinkThreadInput.fields,
  /** The `historyCursor` of the snapshot or of the page before. */
  cursor: TrimmedNonEmptyString,
});
export type PeerLinkThreadHistoryInput = typeof PeerLinkThreadHistoryInput.Type;

export const PeerLinkThreadItemInput = Schema.Struct({
  ...PeerLinkThreadInput.fields,
  itemId: TurnItemId,
  /** Unused by the server; a client keys its cache on it, as for its own threads' items. */
  revision: Schema.optional(Schema.String),
});
export type PeerLinkThreadItemInput = typeof PeerLinkThreadItemInput.Type;

/** Why a linked environment's thread could not be read, with the reason in words. */
export class PeerLinkThreadReadError extends Schema.TaggedError<PeerLinkThreadReadError>()(
  "PeerLinkThreadReadError",
  {
    reason: Schema.Literals([
      /** Linked environments is off here. */
      "disabled",
      "unknown_link",
      "expired",
      /** The linked environment no longer accepts the link, or refuses the read. */
      "rejected",
      "unreachable",
      "thread_not_found",
      /** The linked environment runs a version that does not serve its threads to a link. */
      "incompatible",
    ]),
    /** What this environment calls the linked one, when it still has the link. */
    label: Schema.NullOr(Schema.String),
    message: Schema.String,
    /** The failure underneath, when the read got as far as the link or the linked environment. */
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

/** A client of this environment asks to pair with one it links to, without typing a code. */
export const PeerLinkClientPairingInput = Schema.Struct({ environmentId: EnvironmentId });
export type PeerLinkClientPairingInput = typeof PeerLinkClientPairingInput.Type;

/**
 * A client of this environment asks it for a pairing code from one it links to, to link another
 * environment there with: the linked one mints it, so the user fetches none.
 */
export const PeerLinkLinkPairingInput = Schema.Struct({
  environmentId: EnvironmentId,
  /** The access the new link will have. */
  access: AuthMcpClientAccess,
});
export type PeerLinkLinkPairingInput = typeof PeerLinkLinkPairingInput.Type;

const peerLinkClientPairingTarget = {
  environmentId: EnvironmentId,
  label: Schema.String,
  /** The addresses this environment reaches the linked one at; the client tries them itself. */
  urls: Schema.Array(TrimmedNonEmptyString),
};

/**
 * A one-time pairing credential from the linked environment, or why this link cannot get one, in
 * which case the user pairs there with a code of their own.
 */
export const PeerLinkClientPairingResult = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("credential"),
    ...peerLinkClientPairingTarget,
    credential: TrimmedNonEmptyString,
    expiresAt: Schema.DateTimeUtc,
  }),
  Schema.Struct({
    type: Schema.Literal("unsupported"),
    ...peerLinkClientPairingTarget,
    reason: Schema.Literals([
      /** The link is below full access, so it may not hand out a client's access. */
      "link_access",
      /** The linked environment runs a version from before this. */
      "version",
      /** The linked environment refused: the beta is off there, or its policy forbids pairing. */
      "refused",
      /** This environment could not reach the linked one; the client still might. */
      "unreachable",
    ]),
  }),
]);
export type PeerLinkClientPairingResult = typeof PeerLinkClientPairingResult.Type;

/** What a linking environment asks of the linked one, over the link, for one of its clients. */
export const PeerLinkClientPairingRequest = Schema.Struct({
  /** The client's scopes on the linking environment. The credential never carries more. */
  scopes: Schema.Array(AuthEnvironmentScope),
  /** The client's name there, shown in Connections here. */
  clientLabel: TrimmedNonEmptyString,
  /**
   * Set when the pairing is for a link from another environment, not for the client itself: the
   * credential is then a link pairing code at this access, and `scopes` is not used.
   */
  link: Schema.optionalKey(Schema.Struct({ access: AuthMcpClientAccess })),
});
export type PeerLinkClientPairingRequest = typeof PeerLinkClientPairingRequest.Type;

export const PeerLinkClientPairingCredential = Schema.Struct({
  credential: TrimmedNonEmptyString,
  expiresAt: Schema.DateTimeUtc,
});
export type PeerLinkClientPairingCredential = typeof PeerLinkClientPairingCredential.Type;

/**
 * The user's answer to an agent asking to link an environment. The pairing
 * code is used once to link and is never recorded; the thread learns only the
 * outcome and the access the user chose.
 */
export const PeerLinkRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("link"),
      /** The machine the user picked, when they picked one rather than typing an address. */
      environmentId: Schema.optionalKey(EnvironmentId),
      /** What the client calls that machine. */
      label: Schema.optionalKey(TrimmedNonEmptyString),
      /** The addresses the client knows for that machine, most preferred first. */
      urls: Schema.NonEmptyArray(TrimmedNonEmptyString),
      access: AuthMcpClientAccess,
      pairingCode: TrimmedNonEmptyString,
    }),
    /** Answers with a machine this environment is already linked to, as it is. */
    Schema.Struct({ type: Schema.Literal("use-existing"), environmentId: EnvironmentId }),
    Schema.Struct({ type: Schema.Literal("decline") }),
  ]),
});
export type PeerLinkRequestAnswerInput = typeof PeerLinkRequestAnswerInput.Type;

const PEER_LINK_REQUEST_FAILURE_MESSAGES = {
  load_failed: "Could not load the link request.",
  not_found: "This link request no longer exists.",
  already_answered: "This link request was already answered.",
  record_failed: "Could not update the link request.",
} as const;

export const PeerLinkRequestFailureReason = Schema.Literals(
  Object.keys(PEER_LINK_REQUEST_FAILURE_MESSAGES) as Array<
    keyof typeof PEER_LINK_REQUEST_FAILURE_MESSAGES
  >,
);
export type PeerLinkRequestFailureReason = typeof PeerLinkRequestFailureReason.Type;

/**
 * Answering a link request failed before anything was linked. A link the
 * other environment refused is not this error: the card records it as failed.
 */
export class PeerLinkRequestError extends Schema.TaggedError<PeerLinkRequestError>()(
  "PeerLinkRequestError",
  {
    reason: PeerLinkRequestFailureReason,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return PEER_LINK_REQUEST_FAILURE_MESSAGES[this.reason];
  }
}

/**
 * Moving a thread to a linked environment failed or was refused. The message
 * says why and what to do; the move itself, when one started, records it too.
 */
export class ThreadHandoffError extends Schema.TaggedError<ThreadHandoffError>()(
  "ThreadHandoffError",
  {
    reason: Schema.Literals(["not_found", "refused", "failed", "project_required"]),
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export const PeerLinkRemoteProject = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String,
  workspaceRoot: Schema.String,
  archivedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
});
export type PeerLinkRemoteProject = typeof PeerLinkRemoteProject.Type;

export const PeerLinkRemoteThread = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  title: Schema.String,
  status: OrchestratorMcpThreadStatus,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  linkedPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
  pullRequests: Schema.optional(Schema.Array(OrchestratorMcpThreadPullRequest)),
  pullRequestCount: Schema.optional(NonNegativeInt),
  openPullRequestCount: Schema.optional(NonNegativeInt),
  archivedAt: OrchestratorMcpThreadListRow.fields.archivedAt,
  latestRunId: OrchestratorMcpThreadListRow.fields.latestRunId,
  readOnly: OrchestratorMcpThreadListRow.fields.readOnly,
  blockedOnThreadWait: OrchestratorMcpThreadListRow.fields.blockedOnThreadWait,
  relationshipToParent: OrchestratorMcpThreadListRow.fields.relationshipToParent,
  settledAt: Schema.optional(OrchestratorMcpThreadListRow.fields.settledAt),
  snoozedUntil: Schema.optional(OrchestratorMcpThreadListRow.fields.snoozedUntil),
  settled: Schema.Boolean,
  snoozed: Schema.Boolean,
  pinned: Schema.optional(Schema.Boolean),
  waitingForInput: Schema.optional(Schema.Boolean),
  parentThreadId: Schema.NullOr(ThreadId),
  itemCount: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type PeerLinkRemoteThread = typeof PeerLinkRemoteThread.Type;

export const PeerLinkRemoteCatalogInput = Schema.Struct({
  environmentId: EnvironmentId,
  archived: Schema.optionalKey(Schema.Boolean),
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type PeerLinkRemoteCatalogInput = typeof PeerLinkRemoteCatalogInput.Type;

export const PeerLinkRemoteCatalogResult = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  machineKind: Schema.optionalKey(EnvironmentMachineKind),
  access: AuthMcpClientAccess,
  canWriteAllThreads: Schema.Boolean,
  supportsArchivedThreads: Schema.optionalKey(Schema.Literal(true)),
  supportsThreadSearch: Schema.optionalKey(Schema.Literal(true)),
  supportsQueueReorder: Schema.optionalKey(Schema.Literal(true)),
  projects: Schema.Array(PeerLinkRemoteProject),
  threads: Schema.Array(PeerLinkRemoteThread),
  providers: Schema.Array(OrchestratorMcpProviderCapability),
  fetchedAt: Schema.DateTimeUtc,
});
export type PeerLinkRemoteCatalogResult = typeof PeerLinkRemoteCatalogResult.Type;

export const PeerLinkRemoteSearchThreadsInput = Schema.Struct({
  environmentId: EnvironmentId,
  ...OrchestrationSearchThreadsInput.fields,
  projectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type PeerLinkRemoteSearchThreadsInput = typeof PeerLinkRemoteSearchThreadsInput.Type;

export const PeerLinkRemoteLaunchThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  projectId: Schema.optionalKey(ProjectId),
  scratch: Schema.optionalKey(Schema.Boolean),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  generateTitle: Schema.optionalKey(Schema.Boolean),
  modelSelection: Schema.optionalKey(OrchestratorMcpModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(ProviderInteractionMode),
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120_000))),
  clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
});
export type PeerLinkRemoteLaunchThreadInput = typeof PeerLinkRemoteLaunchThreadInput.Type;

export const PeerLinkRemoteLaunchThreadResult = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  projectId: ProjectId,
  modelSelection: ModelSelection,
  runId: Schema.NullOr(RunId),
  status: Schema.NullOr(OrchestrationV2RunStatus),
});
export type PeerLinkRemoteLaunchThreadResult = typeof PeerLinkRemoteLaunchThreadResult.Type;

export const PeerLinkRemoteSendMessageInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  message: TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)),
  mode: Schema.optionalKey(Schema.Literals(["auto", "queue", "steer", "restart"])),
  freshContext: Schema.optionalKey(Schema.Boolean),
  clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
});
export type PeerLinkRemoteSendMessageInput = typeof PeerLinkRemoteSendMessageInput.Type;

export const PeerLinkRemoteSendMessageResult = OrchestratorMcpThreadSendResult;
export type PeerLinkRemoteSendMessageResult = typeof PeerLinkRemoteSendMessageResult.Type;

export const PeerLinkRemoteInterruptThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runId: Schema.optionalKey(RunId),
  stop: Schema.optionalKey(Schema.Boolean),
  forceStop: Schema.optionalKey(Schema.Boolean),
  clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
});
export type PeerLinkRemoteInterruptThreadInput = typeof PeerLinkRemoteInterruptThreadInput.Type;

export const PeerLinkRemoteInterruptThreadResult = Schema.Struct({
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  status: Schema.String,
});
export type PeerLinkRemoteInterruptThreadResult = typeof PeerLinkRemoteInterruptThreadResult.Type;

export const PeerLinkRemoteRespondQuestionInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  answers: ProviderUserInputAnswers,
});
export type PeerLinkRemoteRespondQuestionInput = typeof PeerLinkRemoteRespondQuestionInput.Type;

export const PeerLinkRemoteRespondQuestionResult = Schema.Struct({
  sequence: NonNegativeInt,
});
export type PeerLinkRemoteRespondQuestionResult = typeof PeerLinkRemoteRespondQuestionResult.Type;

export const PeerLinkRemoteConfigureThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  modelSelection: OrchestratorMcpModelSelection,
});
export type PeerLinkRemoteConfigureThreadInput = typeof PeerLinkRemoteConfigureThreadInput.Type;

export const PeerLinkRemoteConfigureThreadResult = Schema.Struct({
  sequence: NonNegativeInt,
});
export type PeerLinkRemoteConfigureThreadResult = typeof PeerLinkRemoteConfigureThreadResult.Type;

export const PeerLinkRemoteManageThreadAction = Schema.Literals([
  "pin",
  "unpin",
  "snooze",
  "unsnooze",
  "settle",
  "unsettle",
  "archive",
  "unarchive",
  "mark_unread",
  "rename",
  "regenerate_title",
]);
export type PeerLinkRemoteManageThreadAction = typeof PeerLinkRemoteManageThreadAction.Type;

export const PeerLinkRemoteManageThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  action: PeerLinkRemoteManageThreadAction,
  snoozedUntil: Schema.optionalKey(IsoDateTime),
  title: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
  clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
});
export type PeerLinkRemoteManageThreadInput = typeof PeerLinkRemoteManageThreadInput.Type;

export const PeerLinkRemoteManageThreadResult = Schema.Struct({
  sequence: Schema.optionalKey(NonNegativeInt),
  settlesWhenTurnEnds: Schema.optionalKey(Schema.Boolean),
  title: Schema.optionalKey(Schema.String),
});
export type PeerLinkRemoteManageThreadResult = typeof PeerLinkRemoteManageThreadResult.Type;

export const PeerLinkRemoteManageQueueInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  action: Schema.Literals(["edit", "cancel", "reorder", "promote_to_steer"]),
  beforeRunId: Schema.optionalKey(Schema.NullOr(RunId)),
  queuedRunId: RunId,
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100_000))),
  targetRunId: Schema.optionalKey(RunId),
});
export type PeerLinkRemoteManageQueueInput = typeof PeerLinkRemoteManageQueueInput.Type;

export const PeerLinkRemoteManageQueueResult = Schema.Union([
  Schema.Struct({ sequence: NonNegativeInt }),
  Schema.Struct({ delivery: Schema.Literal("steered") }),
]);
export type PeerLinkRemoteManageQueueResult = typeof PeerLinkRemoteManageQueueResult.Type;

export const PeerLinkRemoteForkThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runId: Schema.optionalKey(RunId),
  title: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
});
export type PeerLinkRemoteForkThreadInput = typeof PeerLinkRemoteForkThreadInput.Type;

export const PeerLinkRemoteForkThreadResult = Schema.Struct({
  environmentId: EnvironmentId,
  targetThreadId: ThreadId,
  sequence: NonNegativeInt,
});
export type PeerLinkRemoteForkThreadResult = typeof PeerLinkRemoteForkThreadResult.Type;

export const PeerLinkRemoteUploadAttachment = Schema.Struct({
  type: Schema.Literals(["image", "file"]),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  dataBase64: TrimmedNonEmptyString,
});
export type PeerLinkRemoteUploadAttachment = typeof PeerLinkRemoteUploadAttachment.Type;

export const PeerLinkRemoteSendAttachmentsInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120_000))),
  attachments: Schema.Array(PeerLinkRemoteUploadAttachment).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  clientRequestId: Schema.optionalKey(OrchestratorMcpClientRequestId),
});
export type PeerLinkRemoteSendAttachmentsInput = typeof PeerLinkRemoteSendAttachmentsInput.Type;

export const PeerLinkRemoteSendAttachmentsResult = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  runId: RunId,
  status: OrchestrationV2RunStatus,
});
export type PeerLinkRemoteSendAttachmentsResult = typeof PeerLinkRemoteSendAttachmentsResult.Type;

/** Why a bridged catalog read or write to a linked environment failed. */
export class PeerLinkRemoteError extends Schema.TaggedError<PeerLinkRemoteError>()(
  "PeerLinkRemoteError",
  {
    reason: Schema.Literals([
      "disabled",
      "unknown_link",
      "expired",
      "denied",
      "unreachable",
      "invalid_request",
      "not_found",
      "remote_error",
    ]),
    label: Schema.NullOr(Schema.String),
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}
