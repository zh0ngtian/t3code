import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  type PeerLink,
  PeerLinkRemoteCatalogInput,
  PeerLinkRemoteCatalogResult,
  PeerLinkRemoteManageQueueInput,
  PeerLinkRemoteManageQueueResult,
} from "@t3tools/contracts/peerLink";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as PeerLinks from "./PeerLinks.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";
import * as PeerRemoteBridge from "./PeerRemoteBridge.ts";

const decodeCatalogInput = Schema.decodeEffect(PeerLinkRemoteCatalogInput);
const encodeCatalogResult = Schema.encodeEffect(PeerLinkRemoteCatalogResult);

const decodeQueueInput = Schema.decodeEffect(PeerLinkRemoteManageQueueInput);
const encodeQueueResult = Schema.encodeEffect(PeerLinkRemoteManageQueueResult);

const PEER_ENV = EnvironmentId.make("env-remote-box");
const PROJECT_ID = ProjectId.make("proj-1");
const THREAD_ID = ThreadId.make("thread-1");
const RUN_ID = RunId.make("run-1");
const MESSAGE_ID = MessageId.make("msg-1");
const PROVIDER_INSTANCE_ID = ProviderInstanceId.make("claudeAgent");
const REQUEST_ID = RuntimeRequestId.make("req-1");
const NOW_ISO = IsoDateTime.make("2026-12-31T08:00:00.000Z");

const makeLink = (access: AuthMcpClientAccess): PeerLink => ({
  environmentId: PEER_ENV,
  label: "devbox_sg",
  urls: ["http://10.199.201.213:3773"],
  access,
  linkedAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2027-01-30T00:00:00.000Z"),
  lastReachedAt: null,
  lastError: null,
});

interface RecordedCall {
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
  readonly limits: PeerMcpClient.PeerCallLimits;
}

const makeTestLayer = (options: {
  readonly link?: PeerLink | null;
  readonly disabled?: string;
  readonly onCall?: (call: RecordedCall) => Effect.Effect<unknown, OrchestratorMcpFailure>;
}) => {
  const calls: Array<RecordedCall> = [];
  const linksLayer = Layer.succeed(PeerLinks.PeerLinks, {
    ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
    link: () => Effect.die("unused"),
    linkUnlessLinked: () => Effect.die("unused"),
    list: Effect.succeed([]),
    names: Effect.succeed([]),
    get: (environmentId) =>
      Effect.succeed(
        options.link && options.link.environmentId === environmentId
          ? Option.some(options.link)
          : Option.none(),
      ),
    unlink: () => Effect.die("unused"),
    resolve: (environmentId) =>
      Effect.succeed({
        link: options.link ?? makeLink("full-access"),
        url: options.link?.urls[0] ?? "http://10.199.201.213:3773",
        token: "tok-peer",
        capabilities: { linkThreadStream: true },
        environmentId,
      } as unknown as PeerLinks.ResolvedPeerLink),
    recordOutcome: () => Effect.void,
    recordExpiry: () => Effect.void,
  });

  const uploadedUrls: Array<string> = [];
  const httpClientLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      uploadedUrls.push(request.url);
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response(null, { status: 204 })),
      );
    }),
  );

  const mcpLayer = Layer.succeed(PeerMcpClient.PeerMcpClient, {
    call: (input) => {
      const recorded: RecordedCall = {
        tool: input.tool,
        arguments: input.arguments,
        limits: input.limits,
      };
      calls.push(recorded);
      if (options.onCall !== undefined) {
        return options.onCall(recorded) as Effect.Effect<
          (typeof input.success)["Type"],
          OrchestratorMcpFailure
        >;
      }
      return Effect.fail(
        new OrchestratorMcpFailure({ code: "invalid_request", message: `Unhandled ${input.tool}` }),
      );
    },
  });

  const bridgeLayer = PeerRemoteBridge.layer.pipe(
    Layer.provide(Layer.mergeAll(linksLayer, mcpLayer, httpClientLayer)),
  );
  return { calls, uploadedUrls, bridgeLayer };
};

const defaultCatalogHandler = (call: RecordedCall) => {
  if (call.tool === "t3_project_list") {
    return Effect.succeed({
      projects: [
        {
          id: PROJECT_ID,
          title: "Backend",
          workspaceRoot: "/srv/backend",
          archivedAt: null,
        },
      ],
      nextCursor: null,
    });
  }
  if (call.tool === "t3_thread_list") {
    const archived = call.arguments.archived === true;
    const firstPage = archived && call.arguments.cursor === undefined;
    return Effect.succeed({
      projectId: null,
      currentThreadId: null,
      threads: [
        {
          threadId: firstPage ? ThreadId.make("archived-1") : THREAD_ID,
          projectId: PROJECT_ID,
          title: "Investigate prod latency",
          createdBy: "user",
          creationSource: "web",
          status: "idle",
          latestRunId: RUN_ID,
          providerInstanceId: PROVIDER_INSTANCE_ID,
          model: "claude-sonnet-4-6",
          runtimeMode: "full-access",
          interactionMode: "default",
          linkedPullRequest: null,
          settled: false,
          settledAt: null,
          snoozed: false,
          snoozedUntil: null,
          waitingForInput: false,
          ...(archived
            ? {
                archivedAt: NOW_ISO,
                readOnly: true,
                blockedOnThreadWait: false,
                relationshipToParent: "subagent",
                parentThreadId: ThreadId.make("parent"),
              }
            : { parentThreadId: null, relationshipToParent: null }),
          itemCount: NonNegativeInt.make(4),
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
      nextCursor: firstPage ? 1 : null,
      total: NonNegativeInt.make(archived ? 2 : 1),
    });
  }
  if (call.tool === "orchestrator_capabilities") {
    return Effect.succeed({
      parentThreadId: null,
      inheritedProviderInstanceId: null,
      inheritedModel: null,
      runtimeMode: "full-access",
      interactionMode: "default",
      providers: [],
      features: {
        appOwnedSubagents: true,
        asyncPolling: true,
        cancellation: true,
        batchThreadCreation: true,
        threadManagement: true,
        incrementalThreadRead: true,
        scheduledTasks: true,
        maxBatchThreads: 10,
      },
    });
  }
  if (call.tool === "t3_thread_send") {
    return Effect.succeed({
      threadId: THREAD_ID,
      messageId: MESSAGE_ID,
      runId: RUN_ID,
      status: "running",
      delivery: "started",
    });
  }
  if (call.tool === "t3_thread_launch") {
    return Effect.succeed({
      threadId: THREAD_ID,
      projectId: PROJECT_ID,
      modelSelection: {
        providerInstanceId: PROVIDER_INSTANCE_ID,
        model: "claude-sonnet-4-6",
      },
      runId: RUN_ID,
      status: "running",
    });
  }
  if (call.tool === "t3_thread_interrupt") {
    return Effect.succeed({
      threadId: THREAD_ID,
      runId: RUN_ID,
      status: "interrupt_requested",
    });
  }
  if (call.tool === "t3_environment_read") {
    return Effect.succeed({
      platform: { machine: "laptop" },
    });
  }
  if (
    call.tool === "t3_pending_request" ||
    call.tool === "t3_thread_configure" ||
    call.tool === "t3_thread_organize" ||
    call.tool === "t3_queue"
  ) {
    return Effect.succeed({ sequence: NonNegativeInt.make(12) });
  }
  if (call.tool === "t3_thread_update") {
    return Effect.succeed({ sequence: NonNegativeInt.make(13), title: "Renamed title" });
  }
  if (call.tool === "t3_thread_transfer") {
    return Effect.succeed({
      sequence: NonNegativeInt.make(14),
      targetThreadId: ThreadId.make("thread-forked"),
    });
  }
  if (call.tool === "t3_attachment_prepare_upload") {
    return Effect.succeed({
      attachmentId: "pending-att-1",
      relativeUrl: "/api/attachments/upload/signed-payload",
      expiresAt: 1_800_000_000_000,
    });
  }
  if (call.tool === "t3_thread_send_attachments") {
    return Effect.succeed({
      threadId: THREAD_ID,
      messageId: MESSAGE_ID,
      runId: RUN_ID,
      status: "running",
    });
  }
  return Effect.fail(
    new OrchestratorMcpFailure({ code: "invalid_request", message: `Unexpected ${call.tool}` }),
  );
};

describe("PeerRemoteBridge", () => {
  it.effect("fetches, caches, refreshes, and invalidates catalog on write", () =>
    Effect.gen(function* () {
      const { calls, bridgeLayer } = makeTestLayer({
        link: makeLink("full-access"),
        onCall: defaultCatalogHandler,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const first = yield* bridge.listCatalog({ environmentId: PEER_ENV });
        expect(first.label).toBe("devbox_sg");
        expect(first.machineKind).toBe("laptop");
        expect(first.canWriteAllThreads).toBe(true);
        expect(first.projects).toHaveLength(1);
        expect(first.threads).toHaveLength(1);
        expect(calls.length).toBe(4);

        // Cached within TTL
        const second = yield* bridge.listCatalog({ environmentId: PEER_ENV });
        expect(second.fetchedAt).toEqual(first.fetchedAt);
        expect(calls.length).toBe(4);

        // Explicit refresh bypasses cache
        yield* bridge.listCatalog({ environmentId: PEER_ENV, refresh: true });
        expect(calls.length).toBe(8);

        // Writing invalidates cache
        const sent = yield* bridge.sendMessage({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          message: "check logs",
          mode: "auto",
          clientRequestId: "req-123",
        });
        expect(sent.delivery).toBe("started");
        expect(calls[8]).toMatchObject({
          tool: "t3_thread_send",
          arguments: {
            threadId: THREAD_ID,
            message: "check logs",
            mode: "auto",
            clientRequestId: "req-123",
          },
          limits: { runtimeMode: "full-access", interactionMode: "default" },
        });

        yield* bridge.listCatalog({ environmentId: PEER_ENV });
        expect(calls.length).toBe(13);
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("keeps archived pages separate and invalidates both catalogs after a write", () =>
    Effect.gen(function* () {
      const { calls, bridgeLayer } = makeTestLayer({
        link: makeLink("full-access"),
        onCall: defaultCatalogHandler,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const active = { environmentId: PEER_ENV };
        const archive = yield* decodeCatalogInput({
          ...active,
          archived: true,
        });
        const first = yield* bridge.listCatalog(active);
        const archived = yield* bridge.listCatalog(archive);
        const wire = yield* encodeCatalogResult(archived);
        expect(wire.threads).toHaveLength(2);
        expect(wire.supportsArchivedThreads).toBe(true);
        expect(wire.threads[1]).toMatchObject({
          archivedAt: NOW_ISO,
          snoozedUntil: null,
          settledAt: null,
          relationshipToParent: "subagent",
          latestRunId: RUN_ID,
          readOnly: true,
          blockedOnThreadWait: false,
        });
        expect(first.threads[0]).not.toHaveProperty("archivedAt");
        expect(first.threads[0]).not.toHaveProperty("readOnly");
        expect(yield* bridge.listCatalog({ ...active, archived: false })).toBe(first);
        expect(yield* bridge.listCatalog(archive)).toBe(archived);
        const listCalls = () => calls.filter((c) => c.tool === "t3_thread_list");
        expect(listCalls().map((c) => c.arguments.archived)).toEqual([undefined, true, true]);
        expect(listCalls()[2]?.arguments.cursor).toBe(1);
        yield* bridge.sendMessage({ ...active, threadId: THREAD_ID, message: "hello" });
        yield* bridge.listCatalog(active);
        yield* bridge.listCatalog(archive);
        expect(listCalls()).toHaveLength(6);
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("searches once within the requested projects and returns only message hits", () =>
    Effect.gen(function* () {
      const other = ProjectId.make("other");
      const hit = {
        threadId: THREAD_ID,
        projectId: PROJECT_ID,
        source: "user",
        snippet: "query",
        messageCreatedAt: NOW_ISO,
      };
      const reply = {
        ...hit,
        threadId: ThreadId.make("reply"),
        source: "assistant",
        messageCreatedAt: null,
      };
      const { calls, bridgeLayer } = makeTestLayer({
        link: makeLink("read-only"),
        onCall: () =>
          Effect.succeed({
            matches: [
              { threadId: THREAD_ID, projectId: PROJECT_ID, source: "title", title: "query" },
              { ...hit, projectId: other },
              { ...hit, title: "private", link: "private" },
              reply,
            ],
          }),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const input = { environmentId: PEER_ENV, query: "query", limit: 5 };
        expect(yield* bridge.searchThreads({ ...input, projectIds: [] })).toEqual({ matches: [] });
        expect(
          yield* bridge.searchThreads({
            ...input,
            projectIds: [PROJECT_ID, ProjectId.make("second")],
          }),
        ).toEqual({ matches: [hit, reply] });
        expect(calls).toEqual([
          {
            tool: "t3_thread_search",
            arguments: { query: "query", limit: 5 },
            limits: { runtimeMode: "approval-required", interactionMode: "default" },
          },
        ]);
        expect(yield* bridge.searchThreads({ ...input, projectIds: [PROJECT_ID] })).toEqual({
          matches: [hit, reply],
        });
        expect(calls[1]?.arguments).toEqual({ query: "query", limit: 5, projectId: PROJECT_ID });
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("preserves queue positions, including null, and both promotion responses", () =>
    Effect.gen(function* () {
      const { calls, bridgeLayer } = makeTestLayer({
        link: makeLink("full-access"),
        onCall: (call) =>
          call.arguments.action === "promote_to_steer" && call.arguments.targetRunId === undefined
            ? Effect.succeed({ delivery: "steered" })
            : defaultCatalogHandler(call),
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const input = { environmentId: PEER_ENV, threadId: THREAD_ID, queuedRunId: RUN_ID };
        const error = yield* bridge.manageQueue({ ...input, action: "reorder" }).pipe(Effect.flip);
        expect(error.reason).toBe("invalid_request");
        expect(calls).toHaveLength(0);
        for (const beforeRunId of [RunId.make("run-2"), null]) {
          const move = yield* decodeQueueInput({ ...input, action: "reorder", beforeRunId });
          expect(yield* bridge.manageQueue(move)).toEqual({ sequence: 12 });
          expect(calls.at(-1)).toMatchObject({
            tool: "t3_queue",
            arguments: { action: "reorder", beforeRunId },
          });
        }
        const promote = { ...input, action: "promote_to_steer" as const };
        expect(yield* encodeQueueResult(yield* bridge.manageQueue(promote))).toEqual({
          delivery: "steered",
        });
        expect(
          yield* bridge.manageQueue({ ...promote, targetRunId: RunId.make("active") }),
        ).toEqual({ sequence: 12 });
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("forwards launch, interrupt, question response, and configure calls", () =>
    Effect.gen(function* () {
      const { calls, bridgeLayer } = makeTestLayer({
        link: makeLink("full-access"),
        onCall: defaultCatalogHandler,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const launched = yield* bridge.launchThread({
          environmentId: PEER_ENV,
          projectId: PROJECT_ID,
          title: "New remote thread",
          message: "hello",
        });
        expect(launched.threadId).toBe(THREAD_ID);

        const stopped = yield* bridge.interruptThread({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
        });
        expect(stopped.status).toBe("interrupt_requested");

        const answered = yield* bridge.respondQuestion({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          requestId: REQUEST_ID,
          answers: { q1: "Yes" },
        });
        expect(answered.sequence).toBe(12);

        const configured = yield* bridge.configureThread({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          modelSelection: {
            instanceId: PROVIDER_INSTANCE_ID,
            model: "claude-sonnet-4-6",
          },
        });
        expect(configured.sequence).toBe(12);

        expect(calls.map((c) => c.tool)).toEqual([
          "t3_thread_launch",
          "t3_thread_interrupt",
          "t3_pending_request",
          "t3_thread_configure",
        ]);
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("forwards manageThread, manageQueue, forkThread, and sendAttachments calls", () =>
    Effect.gen(function* () {
      const { calls, uploadedUrls, bridgeLayer } = makeTestLayer({
        link: makeLink("full-access"),
        onCall: defaultCatalogHandler,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;

        const pinned = yield* bridge.manageThread({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          action: "pin",
        });
        expect(pinned.sequence).toBe(12);

        const renamed = yield* bridge.manageThread({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          action: "rename",
          title: "Renamed title",
        });
        expect(renamed.title).toBe("Renamed title");

        const cancelled = yield* bridge.manageQueue({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          action: "cancel",
          queuedRunId: RUN_ID,
        });
        expect(cancelled).toEqual({ sequence: 12 });

        const forked = yield* bridge.forkThread({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          runId: RUN_ID,
        });
        expect(forked.targetThreadId).toBe(ThreadId.make("thread-forked"));

        const sent = yield* bridge.sendAttachments({
          environmentId: PEER_ENV,
          threadId: THREAD_ID,
          message: "see attached",
          attachments: [
            {
              type: "image",
              name: "shot.png",
              mimeType: "image/png",
              dataBase64: Buffer.from("png-bytes").toString("base64"),
            },
          ],
        });
        expect(sent.messageId).toBe(MESSAGE_ID);
        expect(uploadedUrls).toEqual([
          "http://10.199.201.213:3773/api/attachments/upload/signed-payload",
        ]);

        expect(calls.map((c) => c.tool)).toEqual([
          "t3_thread_organize",
          "t3_thread_update",
          "t3_queue",
          "t3_thread_transfer",
          "t3_attachment_prepare_upload",
          "t3_thread_send_attachments",
        ]);
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );

  it.effect("refuses writes on read-only links while allowing catalog reads", () =>
    Effect.gen(function* () {
      const { bridgeLayer } = makeTestLayer({
        link: makeLink("read-only"),
        onCall: defaultCatalogHandler,
      });
      yield* Effect.gen(function* () {
        const bridge = yield* PeerRemoteBridge.PeerRemoteBridge;
        const catalog = yield* bridge.listCatalog({ environmentId: PEER_ENV });
        expect(catalog.canWriteAllThreads).toBe(false);
        expect(catalog.supportsThreadSearch).toBe(true);
        expect(catalog.supportsQueueReorder).toBe(true);
        const denied = yield* bridge
          .manageQueue({
            environmentId: PEER_ENV,
            threadId: THREAD_ID,
            queuedRunId: RUN_ID,
            action: "reorder",
            beforeRunId: null,
          })
          .pipe(Effect.flip);
        expect(denied.reason).toBe("denied");

        const err = yield* bridge
          .sendMessage({
            environmentId: PEER_ENV,
            threadId: THREAD_ID,
            message: "hi",
          })
          .pipe(Effect.flip);
        expect(err.reason).toBe("denied");
      }).pipe(Effect.provide(bridgeLayer));
    }),
  );
});
