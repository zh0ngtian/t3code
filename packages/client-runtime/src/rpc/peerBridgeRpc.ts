import {
  type AuthEnvironmentScope,
  AuthMcpClientAccess,
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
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
} from "@t3tools/contracts/baseSchemas";
import { clientRpcRequiredScopes } from "@t3tools/contracts/clientRpcPermissions";
import {
  EnvironmentMachineKind,
  ExecutionEnvironmentCapabilities,
  ExecutionEnvironmentDescriptor,
} from "@t3tools/contracts/environment";
import { KeybindingsConfigError } from "@t3tools/contracts/keybindings";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import {
  OrchestratorMcpClientRequestId,
  OrchestratorMcpModelSelection,
  OrchestratorMcpProviderCapability,
  OrchestratorMcpThreadPullRequest,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadStatus,
} from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ProviderInteractionMode,
  ProviderUserInputAnswers,
  RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import { WS_METHODS, WsSubscribeServerConfigRpc } from "@t3tools/contracts/rpc";
import {
  CompactServerConfig,
  ServerConfig,
  ServerConfigStreamCompactSnapshotEvent,
  ServerConfigStreamEvent,
  ServerConfigStreamSnapshotEvent,
} from "@t3tools/contracts/server";
import { ServerSettingsError } from "@t3tools/contracts/settings";
import { ThreadLinkedPullRequest } from "@t3tools/contracts/threadPullRequest";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Schema from "effect/Schema";

export const PEER_BRIDGE_WS_METHODS = {
  peerLinksRemoteCatalog: "peerLinks.remoteCatalog",
  peerLinksRemoteLaunchThread: "peerLinks.remoteLaunchThread",
  peerLinksRemoteSendMessage: "peerLinks.remoteSendMessage",
  peerLinksRemoteInterruptThread: "peerLinks.remoteInterruptThread",
  peerLinksRemoteRespondQuestion: "peerLinks.remoteRespondQuestion",
  peerLinksRemoteConfigureThread: "peerLinks.remoteConfigureThread",
  peerLinksRemoteManageThread: "peerLinks.remoteManageThread",
  peerLinksRemoteManageQueue: "peerLinks.remoteManageQueue",
  peerLinksRemoteForkThread: "peerLinks.remoteForkThread",
  peerLinksRemoteSendAttachments: "peerLinks.remoteSendAttachments",
} as const;

export type PeerBridgeRpcMethod =
  (typeof PEER_BRIDGE_WS_METHODS)[keyof typeof PEER_BRIDGE_WS_METHODS];

export const PEER_BRIDGE_RPC_METHOD_LIST: ReadonlyArray<PeerBridgeRpcMethod> =
  Object.values(PEER_BRIDGE_WS_METHODS);

export const PEER_BRIDGE_GUARDED_RPC_SCOPES: Readonly<Record<string, AuthEnvironmentScope>> = {
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteLaunchThread]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteSendMessage]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteInterruptThread]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteRespondQuestion]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteConfigureThread]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteManageThread]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteManageQueue]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteForkThread]: AuthOrchestrationOperateScope,
  [PEER_BRIDGE_WS_METHODS.peerLinksRemoteSendAttachments]: AuthOrchestrationOperateScope,
};

/**
 * Resolves client-side required scopes, keeping bridged remote write RPCs guarded even when the
 * host build's `@t3tools/contracts` does not list them in `CLIENT_GUARDED_RPC_SCOPES`.
 */
export function resolveClientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  const bridgeScope = PEER_BRIDGE_GUARDED_RPC_SCOPES[method];
  if (bridgeScope !== undefined) {
    return [bridgeScope];
  }
  return clientRpcRequiredScopes(method, input);
}

/** Preserves `linkRemoteBridge` on server config decodes without requiring contract edits. */
const ClientExecutionEnvironmentCapabilities = Schema.Struct({
  ...ExecutionEnvironmentCapabilities.fields,
  linkRemoteBridge: Schema.optionalKey(Schema.Boolean),
});

const ClientExecutionEnvironmentDescriptor = Schema.Struct({
  ...ExecutionEnvironmentDescriptor.fields,
  capabilities: ClientExecutionEnvironmentCapabilities,
});

const ClientServerConfig = Schema.Struct({
  ...ServerConfig.fields,
  environment: ClientExecutionEnvironmentDescriptor,
});

const ClientCompactServerConfig = Schema.Struct({
  ...CompactServerConfig.fields,
  environment: ClientExecutionEnvironmentDescriptor,
});

const ClientServerConfigStreamEvent = ServerConfigStreamEvent.mapMembers((members) =>
  members.map((member) =>
    member === ServerConfigStreamSnapshotEvent
      ? Schema.Struct({
          ...ServerConfigStreamSnapshotEvent.fields,
          config: ClientServerConfig,
        })
      : member === ServerConfigStreamCompactSnapshotEvent
        ? Schema.Struct({
            ...ServerConfigStreamCompactSnapshotEvent.fields,
            config: ClientCompactServerConfig,
          })
        : member,
  ),
);

export const WsClientServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {
  payload: Schema.Struct({}),
  success: ClientServerConfig,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
});

export const WsClientSubscribeServerConfigRpc = WsSubscribeServerConfigRpc.setSuccess(
  RpcSchema.Stream(ClientServerConfigStreamEvent, WsSubscribeServerConfigRpc.successSchema.error),
);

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
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type PeerLinkRemoteCatalogInput = typeof PeerLinkRemoteCatalogInput.Type;

export const PeerLinkRemoteCatalogResult = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  machineKind: Schema.optionalKey(EnvironmentMachineKind),
  access: AuthMcpClientAccess,
  canWriteAllThreads: Schema.Boolean,
  projects: Schema.Array(PeerLinkRemoteProject),
  threads: Schema.Array(PeerLinkRemoteThread),
  providers: Schema.Array(OrchestratorMcpProviderCapability),
  fetchedAt: Schema.DateTimeUtc,
});
export type PeerLinkRemoteCatalogResult = typeof PeerLinkRemoteCatalogResult.Type;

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
  action: Schema.Literals(["edit", "cancel", "promote_to_steer"]),
  queuedRunId: RunId,
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100_000))),
  targetRunId: Schema.optionalKey(RunId),
});
export type PeerLinkRemoteManageQueueInput = typeof PeerLinkRemoteManageQueueInput.Type;

export const PeerLinkRemoteManageQueueResult = Schema.Struct({
  sequence: NonNegativeInt,
});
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

const PeerBridgeErrorSchema = Schema.Union([PeerLinkRemoteError, EnvironmentAuthorizationError]);

const WsPeerLinksRemoteCatalogRpc = Rpc.make(PEER_BRIDGE_WS_METHODS.peerLinksRemoteCatalog, {
  payload: PeerLinkRemoteCatalogInput,
  success: PeerLinkRemoteCatalogResult,
  error: PeerBridgeErrorSchema,
});

const WsPeerLinksRemoteLaunchThreadRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteLaunchThread,
  {
    payload: PeerLinkRemoteLaunchThreadInput,
    success: PeerLinkRemoteLaunchThreadResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteSendMessageRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteSendMessage,
  {
    payload: PeerLinkRemoteSendMessageInput,
    success: PeerLinkRemoteSendMessageResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteInterruptThreadRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteInterruptThread,
  {
    payload: PeerLinkRemoteInterruptThreadInput,
    success: PeerLinkRemoteInterruptThreadResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteRespondQuestionRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteRespondQuestion,
  {
    payload: PeerLinkRemoteRespondQuestionInput,
    success: PeerLinkRemoteRespondQuestionResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteConfigureThreadRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteConfigureThread,
  {
    payload: PeerLinkRemoteConfigureThreadInput,
    success: PeerLinkRemoteConfigureThreadResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteManageThreadRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteManageThread,
  {
    payload: PeerLinkRemoteManageThreadInput,
    success: PeerLinkRemoteManageThreadResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteManageQueueRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteManageQueue,
  {
    payload: PeerLinkRemoteManageQueueInput,
    success: PeerLinkRemoteManageQueueResult,
    error: PeerBridgeErrorSchema,
  },
);

const WsPeerLinksRemoteForkThreadRpc = Rpc.make(PEER_BRIDGE_WS_METHODS.peerLinksRemoteForkThread, {
  payload: PeerLinkRemoteForkThreadInput,
  success: PeerLinkRemoteForkThreadResult,
  error: PeerBridgeErrorSchema,
});

const WsPeerLinksRemoteSendAttachmentsRpc = Rpc.make(
  PEER_BRIDGE_WS_METHODS.peerLinksRemoteSendAttachments,
  {
    payload: PeerLinkRemoteSendAttachmentsInput,
    success: PeerLinkRemoteSendAttachmentsResult,
    error: PeerBridgeErrorSchema,
  },
);

export const PEER_BRIDGE_CLIENT_RPCS = [
  WsClientServerGetConfigRpc,
  WsClientSubscribeServerConfigRpc,
  WsPeerLinksRemoteCatalogRpc,
  WsPeerLinksRemoteLaunchThreadRpc,
  WsPeerLinksRemoteSendMessageRpc,
  WsPeerLinksRemoteInterruptThreadRpc,
  WsPeerLinksRemoteRespondQuestionRpc,
  WsPeerLinksRemoteConfigureThreadRpc,
  WsPeerLinksRemoteManageThreadRpc,
  WsPeerLinksRemoteManageQueueRpc,
  WsPeerLinksRemoteForkThreadRpc,
  WsPeerLinksRemoteSendAttachmentsRpc,
] as const;
