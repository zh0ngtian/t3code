import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import {
  type EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { AttachmentCreateUploadUrlResult } from "@t3tools/contracts/assets";
import { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import {
  type OrchestratorMcpFailure,
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadListResult,
  OrchestratorMcpThreadSendResult,
} from "@t3tools/contracts/orchestratorMcp";
import {
  type PeerLink,
  type PeerLinkError,
  type PeerLinkRemoteCatalogInput,
  type PeerLinkRemoteCatalogResult,
  type PeerLinkRemoteConfigureThreadInput,
  type PeerLinkRemoteConfigureThreadResult,
  PeerLinkRemoteError,
  type PeerLinkRemoteForkThreadInput,
  type PeerLinkRemoteForkThreadResult,
  type PeerLinkRemoteInterruptThreadInput,
  type PeerLinkRemoteInterruptThreadResult,
  type PeerLinkRemoteLaunchThreadInput,
  type PeerLinkRemoteLaunchThreadResult,
  type PeerLinkRemoteManageQueueInput,
  PeerLinkRemoteManageQueueResult,
  type PeerLinkRemoteManageThreadInput,
  type PeerLinkRemoteManageThreadResult,
  type PeerLinkRemoteRespondQuestionInput,
  type PeerLinkRemoteRespondQuestionResult,
  type PeerLinkRemoteSearchThreadsInput,
  type PeerLinkRemoteSendAttachmentsInput,
  type PeerLinkRemoteSendAttachmentsResult,
  type PeerLinkRemoteSendMessageInput,
  type PeerLinkRemoteSendMessageResult,
} from "@t3tools/contracts/peerLink";
import {
  type OrchestrationSearchThreadsResult,
  OrchestrationThreadSearchMatch,
} from "@t3tools/contracts/threadSearch";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as PeerLinks from "./PeerLinks.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";

const CATALOG_CACHE_TTL_MS = 15_000;
const CATALOG_PAGE_LIMIT = 100;
const MAX_CATALOG_PAGES = 3;

const RemoteProjectRow = Schema.Struct({
  id: ProjectId,
  title: Schema.String,
  workspaceRoot: Schema.String,
  archivedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
});

const RemoteProjectListResponse = Schema.Struct({
  projects: Schema.Array(RemoteProjectRow),
  nextCursor: Schema.NullOr(NonNegativeInt),
});

const RemoteThreadSearchResponse = Schema.Struct({
  matches: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      projectId: ProjectId,
      source: Schema.Literals(["title", "user", "assistant"]),
      snippet: Schema.optionalKey(OrchestrationThreadSearchMatch.fields.snippet),
      messageCreatedAt: Schema.optionalKey(OrchestrationThreadSearchMatch.fields.messageCreatedAt),
    }),
  ),
});

const RemoteThreadLaunchResponse = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  modelSelection: ModelSelection,
  runId: Schema.NullOr(RunId),
  status: Schema.NullOr(OrchestrationV2RunStatus),
});

const RemoteDispatchSequenceResponse = Schema.Struct({
  sequence: NonNegativeInt,
});

const RemoteForceStopResponse = Schema.Struct({
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  status: Schema.optional(Schema.String),
});

const RemoteEnvironmentReadResponse = Schema.Struct({
  platform: Schema.optional(
    Schema.Struct({
      machine: Schema.optional(EnvironmentMachineKind),
    }),
  ),
});

const RemoteOrganizeResponse = Schema.Union([
  Schema.Struct({ sequence: NonNegativeInt }),
  Schema.Struct({ settlesWhenTurnEnds: Schema.Literal(true) }),
]);

const RemoteThreadUpdateResponse = Schema.Struct({
  sequence: NonNegativeInt,
  title: Schema.String,
});

const RemoteForkThreadResponse = Schema.Struct({
  sequence: NonNegativeInt,
  targetThreadId: ThreadId,
});

const RemoteAttachmentPrepareResponse = Schema.Struct({
  ...AttachmentCreateUploadUrlResult.fields,
  uploadUrl: Schema.optional(Schema.String),
});

const RemoteAttachmentSendResponse = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  runId: RunId,
  status: OrchestrationV2RunStatus,
});

const RemoteEmptyResponse = Schema.Struct({});

interface CachedCatalog {
  readonly fetchedAtMs: number;
  readonly result: PeerLinkRemoteCatalogResult;
}

/**
 * Bridges a client of this environment to a linked environment's projects, threads, and thread
 * write actions over the link's own `/mcp` OAuth session. No ports are forwarded; the peer keeps
 * full ownership of access limits, link fencing, and revocation.
 */
export class PeerRemoteBridge extends Context.Service<
  PeerRemoteBridge,
  {
    readonly listCatalog: (
      input: PeerLinkRemoteCatalogInput,
    ) => Effect.Effect<PeerLinkRemoteCatalogResult, PeerLinkRemoteError>;
    readonly searchThreads: (
      input: PeerLinkRemoteSearchThreadsInput,
    ) => Effect.Effect<OrchestrationSearchThreadsResult, PeerLinkRemoteError>;
    readonly launchThread: (
      input: PeerLinkRemoteLaunchThreadInput,
    ) => Effect.Effect<PeerLinkRemoteLaunchThreadResult, PeerLinkRemoteError>;
    readonly sendMessage: (
      input: PeerLinkRemoteSendMessageInput,
    ) => Effect.Effect<PeerLinkRemoteSendMessageResult, PeerLinkRemoteError>;
    readonly interruptThread: (
      input: PeerLinkRemoteInterruptThreadInput,
    ) => Effect.Effect<PeerLinkRemoteInterruptThreadResult, PeerLinkRemoteError>;
    readonly respondQuestion: (
      input: PeerLinkRemoteRespondQuestionInput,
    ) => Effect.Effect<PeerLinkRemoteRespondQuestionResult, PeerLinkRemoteError>;
    readonly configureThread: (
      input: PeerLinkRemoteConfigureThreadInput,
    ) => Effect.Effect<PeerLinkRemoteConfigureThreadResult, PeerLinkRemoteError>;
    readonly manageThread: (
      input: PeerLinkRemoteManageThreadInput,
    ) => Effect.Effect<PeerLinkRemoteManageThreadResult, PeerLinkRemoteError>;
    readonly manageQueue: (
      input: PeerLinkRemoteManageQueueInput,
    ) => Effect.Effect<PeerLinkRemoteManageQueueResult, PeerLinkRemoteError>;
    readonly forkThread: (
      input: PeerLinkRemoteForkThreadInput,
    ) => Effect.Effect<PeerLinkRemoteForkThreadResult, PeerLinkRemoteError>;
    readonly sendAttachments: (
      input: PeerLinkRemoteSendAttachmentsInput,
    ) => Effect.Effect<PeerLinkRemoteSendAttachmentsResult, PeerLinkRemoteError>;
  }
>()("t3/peer/PeerRemoteBridge") {}

const limitsForAccess = (access: AuthMcpClientAccess): PeerMcpClient.PeerCallLimits => ({
  runtimeMode: access === "read-only" ? "approval-required" : access,
  interactionMode: "default",
});

const fromLinkError = (error: PeerLinkError, label: string | null) =>
  new PeerLinkRemoteError({
    reason:
      error.reason === "disabled" ||
      error.reason === "unknown_link" ||
      error.reason === "expired" ||
      error.reason === "unreachable"
        ? error.reason
        : "remote_error",
    label,
    message: error.message,
    cause: error,
  });

const fromMcpFailure = (failure: OrchestratorMcpFailure, label: string) =>
  new PeerLinkRemoteError({
    reason:
      failure.code === "capability_denied"
        ? "denied"
        : failure.code === "invalid_request"
          ? "invalid_request"
          : failure.code === "thread_not_found"
            ? "not_found"
            : "remote_error",
    label,
    message: failure.message,
    cause: failure,
  });

const make = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  const mcp = yield* PeerMcpClient.PeerMcpClient;
  const httpClient = yield* HttpClient.HttpClient;
  type Catalogs = { readonly active?: CachedCatalog; readonly archived?: CachedCatalog };
  const catalogCache = yield* Ref.make<ReadonlyMap<EnvironmentId, Catalogs>>(new Map());

  const invalidateCatalog = (environmentId: EnvironmentId) =>
    Ref.update(catalogCache, (cache) => {
      if (!cache.has(environmentId)) return cache;
      const next = new Map(cache);
      next.delete(environmentId);
      return next;
    });

  const requireLink = Effect.fn("PeerRemoteBridge.requireLink")(function* (
    environmentId: EnvironmentId,
  ): Effect.fn.Return<PeerLink, PeerLinkRemoteError> {
    if (links.disabled !== undefined) {
      return yield* new PeerLinkRemoteError({
        reason: "disabled",
        label: null,
        message: links.disabled,
      });
    }
    const stored = yield* links
      .get(environmentId)
      .pipe(Effect.mapError((error) => fromLinkError(error, null)));
    if (Option.isNone(stored)) {
      return yield* new PeerLinkRemoteError({
        reason: "unknown_link",
        label: null,
        message: `This environment is not linked to ${environmentId}.`,
      });
    }
    const now = yield* DateTime.now;
    if (!DateTime.isLessThan(now, stored.value.expiresAt)) {
      return yield* new PeerLinkRemoteError({
        reason: "expired",
        label: stored.value.label,
        message: `The link to ${stored.value.label} has expired. Link it again to continue.`,
      });
    }
    return stored.value;
  });

  const callPeer = <S extends Schema.Decoder<unknown>>(
    link: PeerLink,
    tool: string,
    args: Record<string, unknown>,
    success: S,
  ) =>
    mcp
      .call({
        environmentId: link.environmentId,
        tool,
        arguments: args,
        limits: limitsForAccess(link.access),
        success,
      })
      .pipe(Effect.mapError((failure) => fromMcpFailure(failure, link.label)));

  const fetchAllProjects = Effect.fn("PeerRemoteBridge.fetchAllProjects")(function* (
    link: PeerLink,
  ) {
    const collected: Array<PeerLinkRemoteCatalogResult["projects"][number]> = [];
    let cursor: number | null = null;
    for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
      const args: Record<string, unknown> =
        cursor === null ? { limit: CATALOG_PAGE_LIMIT } : { limit: CATALOG_PAGE_LIMIT, cursor };
      const response = yield* callPeer(link, "t3_project_list", args, RemoteProjectListResponse);
      for (const project of response.projects) {
        collected.push({
          projectId: project.id,
          title: project.title,
          workspaceRoot: project.workspaceRoot,
          ...(project.archivedAt === undefined ? {} : { archivedAt: project.archivedAt }),
        });
      }
      if (response.nextCursor === null) break;
      cursor = response.nextCursor;
    }
    return collected;
  });

  const fetchThreads = Effect.fn("PeerRemoteBridge.fetchThreads")(function* (
    link: PeerLink,
    archived: boolean,
  ) {
    const collected: Array<PeerLinkRemoteCatalogResult["threads"][number]> = [];
    let cursor: number | null = null;
    for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
      const args: Record<string, unknown> = {
        allProjects: true,
        limit: CATALOG_PAGE_LIMIT,
        ...(archived ? { archived: true } : {}),
        ...(cursor === null ? {} : { cursor }),
      };
      const response = yield* callPeer(
        link,
        "t3_thread_list",
        args,
        OrchestratorMcpThreadListResult,
      );
      for (const thread of response.threads) {
        collected.push({
          threadId: thread.threadId,
          projectId: thread.projectId ?? null,
          title: thread.title,
          status: thread.status,
          providerInstanceId: thread.providerInstanceId,
          model: thread.model,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode ?? "default",
          ...Struct.pick(thread, [
            "linkedPullRequest",
            "pullRequests",
            "pullRequestCount",
            "openPullRequestCount",
            "pinned",
            "waitingForInput",
            "archivedAt",
            "latestRunId",
            "readOnly",
            "blockedOnThreadWait",
            "relationshipToParent",
            "settledAt",
            "snoozedUntil",
          ]),
          settled: thread.settled ?? false,
          snoozed: thread.snoozed ?? false,
          parentThreadId: thread.parentThreadId ?? null,
          itemCount: thread.itemCount,
          createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
        });
      }
      if (response.nextCursor === null) break;
      cursor = response.nextCursor;
    }
    return collected;
  });

  const fetchCapabilities = Effect.fn("PeerRemoteBridge.fetchCapabilities")(function* (
    link: PeerLink,
  ) {
    // Older or restricted peers may omit provider catalog details; keep the directory usable.
    return yield* callPeer(
      link,
      "orchestrator_capabilities",
      {},
      OrchestratorMcpCapabilitiesResult,
    ).pipe(
      Effect.map((result) => result.providers),
      Effect.orElseSucceed(
        () => [] as ReadonlyArray<PeerLinkRemoteCatalogResult["providers"][number]>,
      ),
    );
  });

  const fetchMachineKind = Effect.fn("PeerRemoteBridge.fetchMachineKind")(function* (
    link: PeerLink,
  ) {
    return yield* callPeer(link, "t3_environment_read", {}, RemoteEnvironmentReadResponse).pipe(
      Effect.map((result) => result.platform?.machine ?? ("server" as const)),
      Effect.orElseSucceed(() => "server" as const),
    );
  });

  const listCatalog: PeerRemoteBridge["Service"]["listCatalog"] = Effect.fn(
    "PeerRemoteBridge.listCatalog",
  )(function* (input) {
    const link = yield* requireLink(input.environmentId);
    const nowMs = yield* Clock.currentTimeMillis;
    const view = input.archived === true ? "archived" : "active";
    if (input.refresh !== true) {
      const cached = (yield* Ref.get(catalogCache)).get(input.environmentId)?.[view];
      if (
        cached !== undefined &&
        cached.result.access === link.access &&
        nowMs - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS
      ) {
        return cached.result;
      }
    }
    const [projects, threads, providers, machineKind] = yield* Effect.all(
      [
        fetchAllProjects(link),
        fetchThreads(link, view === "archived"),
        fetchCapabilities(link),
        fetchMachineKind(link),
      ],
      { concurrency: 4 },
    );
    const fetchedAt = yield* DateTime.now;
    const result: PeerLinkRemoteCatalogResult = {
      environmentId: link.environmentId,
      label: link.label,
      machineKind,
      access: link.access,
      canWriteAllThreads: link.access === "full-access",
      supportsArchivedThreads: true,
      supportsThreadSearch: true,
      supportsQueueReorder: true,
      projects,
      threads,
      providers,
      fetchedAt,
    };
    yield* Ref.update(catalogCache, (cache) => {
      const next = new Map(cache);
      next.set(input.environmentId, {
        ...cache.get(input.environmentId),
        [view]: { fetchedAtMs: nowMs, result },
      });
      return next;
    });
    return result;
  });

  const searchThreads: PeerRemoteBridge["Service"]["searchThreads"] = Effect.fn(
    "PeerRemoteBridge.searchThreads",
  )(function* (input) {
    const link = yield* requireLink(input.environmentId);
    const projects = input.projectIds && new Set(input.projectIds);
    if (projects?.size === 0) return { matches: [] };
    const { matches } = yield* callPeer(
      link,
      "t3_thread_search",
      {
        query: input.query,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(projects?.size === 1 ? { projectId: input.projectIds?.[0] } : {}),
      },
      RemoteThreadSearchResponse,
    );
    return {
      matches: matches.flatMap(({ threadId, projectId, source, snippet, messageCreatedAt }) =>
        source === "title" || snippet === undefined || (projects && !projects.has(projectId))
          ? []
          : [{ threadId, projectId, source, snippet, messageCreatedAt: messageCreatedAt ?? null }],
      ),
    };
  });

  const requireWritableLink = Effect.fn("PeerRemoteBridge.requireWritableLink")(function* (
    environmentId: EnvironmentId,
  ) {
    const link = yield* requireLink(environmentId);
    if (link.access === "read-only") {
      return yield* new PeerLinkRemoteError({
        reason: "denied",
        label: link.label,
        message: `${link.label} is linked with read-only access.`,
      });
    }
    return link;
  });

  const launchThread: PeerRemoteBridge["Service"]["launchThread"] = Effect.fn(
    "PeerRemoteBridge.launchThread",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const launched = yield* callPeer(
      link,
      "t3_thread_launch",
      {
        title: input.title,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.scratch === undefined ? {} : { scratch: input.scratch }),
        ...(input.generateTitle === undefined ? {} : { generateTitle: input.generateTitle }),
        ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
        ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
        ...(input.interactionMode === undefined ? {} : { interactionMode: input.interactionMode }),
        ...(input.message === undefined ? {} : { message: input.message }),
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      },
      RemoteThreadLaunchResponse,
    );
    yield* invalidateCatalog(input.environmentId);
    return {
      environmentId: link.environmentId,
      threadId: launched.threadId,
      projectId: launched.projectId,
      modelSelection: launched.modelSelection,
      runId: launched.runId,
      status: launched.status,
    };
  });

  const sendMessage: PeerRemoteBridge["Service"]["sendMessage"] = Effect.fn(
    "PeerRemoteBridge.sendMessage",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const sent = yield* callPeer(
      link,
      "t3_thread_send",
      {
        threadId: input.threadId,
        message: input.message,
        ...(input.mode === undefined ? {} : { mode: input.mode }),
        ...(input.freshContext === undefined ? {} : { freshContext: input.freshContext }),
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      },
      OrchestratorMcpThreadSendResult,
    );
    yield* invalidateCatalog(input.environmentId);
    return sent;
  });

  const interruptThread: PeerRemoteBridge["Service"]["interruptThread"] = Effect.fn(
    "PeerRemoteBridge.interruptThread",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    if (input.forceStop === true) {
      if (input.runId === undefined) {
        return yield* new PeerLinkRemoteError({
          reason: "invalid_request",
          label: link.label,
          message: "Force stop requires the active runId.",
        });
      }
      const forced = yield* callPeer(
        link,
        "t3_thread_force_stop",
        { threadId: input.threadId, runId: input.runId },
        RemoteForceStopResponse,
      );
      yield* invalidateCatalog(input.environmentId);
      return {
        threadId: forced.threadId,
        runId: forced.runId,
        status: forced.status ?? "force_stop_requested",
      };
    }
    const interrupted = yield* callPeer(
      link,
      "t3_thread_interrupt",
      {
        threadId: input.threadId,
        ...(input.runId === undefined ? {} : { runId: input.runId }),
        ...(input.stop === undefined ? { stop: true } : { stop: input.stop }),
        ...(input.clientRequestId === undefined ? {} : { clientRequestId: input.clientRequestId }),
      },
      OrchestratorMcpThreadInterruptResult,
    );
    yield* invalidateCatalog(input.environmentId);
    return interrupted;
  });

  const respondQuestion: PeerRemoteBridge["Service"]["respondQuestion"] = Effect.fn(
    "PeerRemoteBridge.respondQuestion",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const result = yield* callPeer(
      link,
      "t3_pending_request",
      {
        action: "respond",
        threadId: input.threadId,
        requestId: input.requestId,
        answers: input.answers,
      },
      RemoteDispatchSequenceResponse,
    );
    yield* invalidateCatalog(input.environmentId);
    return result;
  });

  const configureThread: PeerRemoteBridge["Service"]["configureThread"] = Effect.fn(
    "PeerRemoteBridge.configureThread",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const result = yield* callPeer(
      link,
      "t3_thread_configure",
      {
        threadId: input.threadId,
        modelSelection: input.modelSelection,
      },
      RemoteDispatchSequenceResponse,
    );
    yield* invalidateCatalog(input.environmentId);
    return result;
  });

  const manageThread: PeerRemoteBridge["Service"]["manageThread"] = Effect.fn(
    "PeerRemoteBridge.manageThread",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    if (input.action === "rename" || input.action === "regenerate_title") {
      if (input.action === "rename" && input.title === undefined) {
        return yield* new PeerLinkRemoteError({
          reason: "invalid_request",
          label: link.label,
          message: "Renaming a thread requires a non-empty title.",
        });
      }
      const updated = yield* callPeer(
        link,
        "t3_thread_update",
        {
          threadId: input.threadId,
          action: input.action,
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
        },
        RemoteThreadUpdateResponse,
      );
      yield* invalidateCatalog(input.environmentId);
      return { sequence: updated.sequence, title: updated.title };
    }
    const organized = yield* callPeer(
      link,
      "t3_thread_organize",
      {
        threadId: input.threadId,
        action: input.action,
        ...(input.snoozedUntil === undefined ? {} : { snoozedUntil: input.snoozedUntil }),
      },
      RemoteOrganizeResponse,
    );
    yield* invalidateCatalog(input.environmentId);
    return "sequence" in organized
      ? { sequence: organized.sequence }
      : { settlesWhenTurnEnds: organized.settlesWhenTurnEnds };
  });

  const manageQueue: PeerRemoteBridge["Service"]["manageQueue"] = Effect.fn(
    "PeerRemoteBridge.manageQueue",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    if (input.action === "edit" && input.text === undefined) {
      return yield* new PeerLinkRemoteError({
        reason: "invalid_request",
        label: link.label,
        message: "Editing a queued message requires text.",
      });
    }
    if (input.action === "reorder" && input.beforeRunId === undefined) {
      return yield* new PeerLinkRemoteError({
        reason: "invalid_request",
        label: link.label,
        message: "Reordering a queued message requires beforeRunId (null for last).",
      });
    }
    const result = yield* callPeer(
      link,
      "t3_queue",
      {
        action: input.action,
        threadId: input.threadId,
        queuedRunId: input.queuedRunId,
        ...(input.text === undefined ? {} : { text: input.text }),
        ...(input.action === "reorder" ? { beforeRunId: input.beforeRunId } : {}),
        ...(input.targetRunId === undefined ? {} : { targetRunId: input.targetRunId }),
      },
      PeerLinkRemoteManageQueueResult,
    );
    yield* invalidateCatalog(input.environmentId);
    return result;
  });

  const forkThread: PeerRemoteBridge["Service"]["forkThread"] = Effect.fn(
    "PeerRemoteBridge.forkThread",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const result = yield* callPeer(
      link,
      "t3_thread_transfer",
      {
        action: "fork",
        threadId: input.threadId,
        ...(input.runId === undefined ? {} : { sourcePoint: { type: "run", runId: input.runId } }),
        ...(input.title === undefined ? {} : { title: input.title }),
      },
      RemoteForkThreadResponse,
    );
    yield* invalidateCatalog(input.environmentId);
    return {
      environmentId: link.environmentId,
      targetThreadId: result.targetThreadId,
      sequence: result.sequence,
    };
  });

  const sendAttachments: PeerRemoteBridge["Service"]["sendAttachments"] = Effect.fn(
    "PeerRemoteBridge.sendAttachments",
  )(function* (input) {
    const link = yield* requireWritableLink(input.environmentId);
    const resolved = yield* links
      .resolve(input.environmentId)
      .pipe(Effect.mapError((error) => fromLinkError(error, link.label)));
    const stagedIds: Array<string> = [];
    const uploadedAttachments: Array<{
      readonly type: "image" | "file";
      readonly id: string;
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
    }> = [];

    const discardStaged = () =>
      Effect.forEach(
        stagedIds,
        (attachmentId) =>
          callPeer(link, "t3_attachment_discard", { attachmentId }, RemoteEmptyResponse).pipe(
            Effect.ignore,
          ),
        { discard: true },
      );

    return yield* Effect.gen(function* () {
      for (const attachment of input.attachments) {
        const bytes = Uint8Array.from(Buffer.from(attachment.dataBase64, "base64"));
        const prepared = yield* callPeer(
          link,
          "t3_attachment_prepare_upload",
          {
            upload: {
              type: attachment.type,
              name: attachment.name,
              mimeType: attachment.mimeType,
              sizeBytes: bytes.byteLength,
            },
          },
          RemoteAttachmentPrepareResponse,
        );
        stagedIds.push(prepared.attachmentId);
        // Always post to the link's resolved reachable URL rather than a peer's local origin.
        const uploadTarget = `${resolved.url}${prepared.relativeUrl}`;
        const response = yield* httpClient
          .execute(
            HttpClientRequest.post(uploadTarget).pipe(
              HttpClientRequest.setHeaders({
                "content-type": attachment.mimeType,
                authorization: `Bearer ${resolved.token}`,
              }),
              HttpClientRequest.setBody(HttpBody.uint8Array(bytes, attachment.mimeType)),
            ),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new PeerLinkRemoteError({
                  reason: "unreachable",
                  label: link.label,
                  message: `Could not upload ${attachment.name} to ${link.label}.`,
                  cause,
                }),
            ),
          );
        if (response.status < 200 || response.status >= 300) {
          return yield* new PeerLinkRemoteError({
            reason: "remote_error",
            label: link.label,
            message: `${link.label} rejected attachment upload (HTTP ${response.status}).`,
          });
        }
        uploadedAttachments.push({
          type: attachment.type,
          id: prepared.attachmentId,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: bytes.byteLength,
        });
      }
      const sent = yield* callPeer(
        link,
        "t3_thread_send_attachments",
        {
          threadId: input.threadId,
          ...(input.message === undefined ? {} : { message: input.message }),
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          attachments: uploadedAttachments,
        },
        RemoteAttachmentSendResponse,
      );
      yield* invalidateCatalog(input.environmentId);
      return sent;
    }).pipe(Effect.onError(() => discardStaged()));
  });

  return PeerRemoteBridge.of({
    listCatalog,
    searchThreads,
    launchThread,
    sendMessage,
    interruptThread,
    respondQuestion,
    configureThread,
    manageThread,
    manageQueue,
    forkThread,
    sendAttachments,
  });
});

export const layer = Layer.effect(PeerRemoteBridge, make);
