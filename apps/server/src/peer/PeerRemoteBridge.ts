import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import {
  type EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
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
  type PeerLinkRemoteInterruptThreadInput,
  type PeerLinkRemoteInterruptThreadResult,
  type PeerLinkRemoteLaunchThreadInput,
  type PeerLinkRemoteLaunchThreadResult,
  type PeerLinkRemoteRespondQuestionInput,
  type PeerLinkRemoteRespondQuestionResult,
  type PeerLinkRemoteSendMessageInput,
  type PeerLinkRemoteSendMessageResult,
} from "@t3tools/contracts/peerLink";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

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
  const catalogCache = yield* Ref.make<ReadonlyMap<EnvironmentId, CachedCatalog>>(new Map());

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

  const fetchThreads = Effect.fn("PeerRemoteBridge.fetchThreads")(function* (link: PeerLink) {
    const collected: Array<PeerLinkRemoteCatalogResult["threads"][number]> = [];
    let cursor: number | null = null;
    for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
      const args: Record<string, unknown> =
        cursor === null
          ? { allProjects: true, limit: CATALOG_PAGE_LIMIT }
          : { allProjects: true, limit: CATALOG_PAGE_LIMIT, cursor };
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
          settled: thread.settled ?? false,
          snoozed: thread.snoozed ?? false,
          ...(thread.pinned === undefined ? {} : { pinned: thread.pinned }),
          ...(thread.waitingForInput === undefined
            ? {}
            : { waitingForInput: thread.waitingForInput }),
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

  const listCatalog: PeerRemoteBridge["Service"]["listCatalog"] = Effect.fn(
    "PeerRemoteBridge.listCatalog",
  )(function* (input) {
    const link = yield* requireLink(input.environmentId);
    const nowMs = yield* Clock.currentTimeMillis;
    if (input.refresh !== true) {
      const cached = (yield* Ref.get(catalogCache)).get(input.environmentId);
      if (
        cached !== undefined &&
        cached.result.access === link.access &&
        nowMs - cached.fetchedAtMs < CATALOG_CACHE_TTL_MS
      ) {
        return cached.result;
      }
    }
    const [projects, threads, providers] = yield* Effect.all(
      [fetchAllProjects(link), fetchThreads(link), fetchCapabilities(link)],
      { concurrency: 3 },
    );
    const fetchedAt = yield* DateTime.now;
    const result: PeerLinkRemoteCatalogResult = {
      environmentId: link.environmentId,
      label: link.label,
      access: link.access,
      canWriteAllThreads: link.access === "full-access",
      projects,
      threads,
      providers,
      fetchedAt,
    };
    yield* Ref.update(catalogCache, (cache) => {
      const next = new Map(cache);
      next.set(input.environmentId, { fetchedAtMs: nowMs, result });
      return next;
    });
    return result;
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

  return PeerRemoteBridge.of({
    listCatalog,
    launchThread,
    sendMessage,
    interruptThread,
    respondQuestion,
    configureThread,
  });
});

export const layer = Layer.effect(PeerRemoteBridge, make);
