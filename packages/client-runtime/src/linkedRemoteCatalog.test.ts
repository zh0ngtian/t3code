import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "@effect/vitest";

import {
  type PeerLinkRemoteCatalogResult,
  projectLinkedRemoteCatalogs,
} from "./linkedRemoteCatalog.ts";
import { WsRpcClientGroup } from "./rpc/clientGroup.ts";
import {
  PEER_BRIDGE_GUARDED_RPC_SCOPES,
  PEER_BRIDGE_RPC_METHOD_LIST,
  PEER_BRIDGE_WS_METHODS,
  resolveClientRpcRequiredScopes,
} from "./rpc/peerBridgeRpc.ts";

const VIA_ENV = EnvironmentId.make("env-termux");
const REMOTE_ENV = EnvironmentId.make("env-devbox");
const PROJECT_A = ProjectId.make("proj-a");
const THREAD_RUNNING = ThreadId.make("thread-running");
const THREAD_CHILD = ThreadId.make("thread-child");
const THREAD_SETTLED = ThreadId.make("thread-settled");
const PROVIDER_AGY = ProviderInstanceId.make("antigravity");

function makeCatalog(): PeerLinkRemoteCatalogResult {
  return {
    environmentId: REMOTE_ENV,
    label: "devbox_sg",
    machineKind: "cloud",
    access: "full-access",
    canWriteAllThreads: true,
    projects: [
      {
        projectId: PROJECT_A,
        title: "bytenn_rt",
        workspaceRoot: "/work/bytenn_rt",
        archivedAt: null,
      },
    ],
    threads: [
      {
        threadId: THREAD_RUNNING,
        projectId: PROJECT_A,
        title: "sol attn analysis",
        status: "running",
        providerInstanceId: PROVIDER_AGY,
        model: "gemini-4-neon",
        runtimeMode: "full-access",
        interactionMode: "default",
        pullRequests: [
          {
            host: TrimmedNonEmptyString.make("github.com"),
            repository: TrimmedNonEmptyString.make("org/bytenn_rt"),
            number: PositiveInt.make(482),
            url: TrimmedNonEmptyString.make("https://github.com/org/bytenn_rt/pull/482"),
            source: "manual",
            state: "open",
            watching: false,
            watchStartedAt: null,
          },
        ],
        settled: false,
        snoozed: false,
        pinned: true,
        waitingForInput: true,
        parentThreadId: null,
        itemCount: NonNegativeInt.make(4),
        createdAt: IsoDateTime.make("2026-12-31T10:00:00.000Z"),
        updatedAt: IsoDateTime.make("2026-12-31T11:00:00.000Z"),
      },
      {
        threadId: THREAD_CHILD,
        projectId: PROJECT_A,
        title: "subagent child",
        status: "running",
        providerInstanceId: PROVIDER_AGY,
        model: "gemini-4-neon",
        runtimeMode: "full-access",
        interactionMode: "default",
        pullRequests: [
          {
            host: TrimmedNonEmptyString.make("github.com"),
            repository: TrimmedNonEmptyString.make("org/bytenn_rt"),
            number: PositiveInt.make(482),
            url: TrimmedNonEmptyString.make("https://github.com/org/bytenn_rt/pull/482"),
            source: "manual",
            state: "open",
            watching: false,
            watchStartedAt: null,
          },
        ],
        settled: false,
        snoozed: false,
        parentThreadId: THREAD_RUNNING,
        itemCount: NonNegativeInt.make(2),
        createdAt: IsoDateTime.make("2026-12-31T10:10:00.000Z"),
        updatedAt: IsoDateTime.make("2026-12-31T10:20:00.000Z"),
      },
      {
        threadId: THREAD_SETTLED,
        projectId: PROJECT_A,
        title: "done task",
        status: "idle",
        providerInstanceId: PROVIDER_AGY,
        model: "gemini-4-neon",
        runtimeMode: "full-access",
        interactionMode: "default",
        settled: true,
        snoozed: false,
        parentThreadId: null,
        itemCount: NonNegativeInt.make(1),
        createdAt: IsoDateTime.make("2026-12-31T08:00:00.000Z"),
        updatedAt: IsoDateTime.make("2026-12-31T09:00:00.000Z"),
      },
    ],
    providers: [
      {
        providerInstanceId: PROVIDER_AGY,
        driverKind: ProviderDriverKind.make("antigravity"),
        displayName: "Antigravity",
        models: [{ id: "gemini-4-neon", label: "Gemini Neon" }],
        canRunChildTask: true,
        canRunCrossProviderChildTask: true,
        constraints: [],
      },
    ],
    fetchedAt: DateTime.makeUnsafe("2026-12-31T11:05:00.000Z"),
  };
}

describe("projectLinkedRemoteCatalogs", () => {
  it("projects top-level threads, projects, environments, and providers into standard shells", () => {
    const projected = projectLinkedRemoteCatalogs([
      { viaEnvironmentId: VIA_ENV, viaLabel: "Termux Linux", catalog: makeCatalog() },
    ]);

    expect(projected.environments).toHaveLength(1);
    expect(projected.environmentLabelsById.get(REMOTE_ENV)).toBe("devbox_sg");
    expect(projected.machineByEnvironmentId.get(REMOTE_ENV)).toBe("cloud");
    expect(projected.viaByEnvironmentId.get(REMOTE_ENV)?.viaEnvironmentId).toBe(VIA_ENV);

    expect(projected.projects).toHaveLength(1);
    expect(projected.projects[0]?.id).toBe(PROJECT_A);
    expect(projected.projects[0]?.title).toBe("bytenn_rt");

    expect(projected.threads.map((t) => t.id)).toEqual([THREAD_RUNNING, THREAD_SETTLED]);

    const running = projected.threads[0]!;
    expect(running.runtime?.status).toBe("running");
    expect(running.pinnedAt).toBe("2026-12-31T11:00:00.000Z");
    expect(running.hasPendingUserInput).toBe(true);
    expect(running.pullRequests).toHaveLength(1);
    expect(running.pullRequests?.[0]?.number).toBe(482);
    expect(running.settledAt).toBeNull();

    const settled = projected.threads[1]!;
    expect(settled.runtime).toBeNull();
    expect(settled.settledAt).toBe("2026-12-31T09:00:00.000Z");

    const providers = projected.providersByEnvironmentId.get(REMOTE_ENV);
    expect(providers).toHaveLength(1);
    expect(providers?.[0]?.driver).toBe("antigravity");
  });

  it("registers all bridged RPCs and write permission scopes in client-runtime", () => {
    for (const method of PEER_BRIDGE_RPC_METHOD_LIST) {
      expect(WsRpcClientGroup.requests.has(method)).toBe(true);
    }
    expect(
      resolveClientRpcRequiredScopes(PEER_BRIDGE_WS_METHODS.peerLinksRemoteCatalog, {}),
    ).toEqual([]);
    for (const method of Object.keys(PEER_BRIDGE_GUARDED_RPC_SCOPES)) {
      expect(resolveClientRpcRequiredScopes(method, {})).toEqual([AuthOrchestrationOperateScope]);
    }
  });
});
