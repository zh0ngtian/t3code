import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import {
  type EnvironmentId,
  IsoDateTime,
  ProjectId,
  RunId,
  RuntimeRequestId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type {
  PeerLinkRemoteCatalogResult,
  PeerLinkRemoteProject,
  PeerLinkRemoteThread,
} from "@t3tools/contracts/peerLink";
import * as DateTime from "effect/DateTime";

import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
  presentThreadShell,
} from "./state/models.ts";
import type { ThreadListProvider } from "./state/threadListEnvironments.ts";

export interface LinkedRemoteCatalogInputEntry {
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly catalog: PeerLinkRemoteCatalogResult;
}

export interface LinkedRemoteEnvironmentInfo {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly access: AuthMcpClientAccess;
  readonly canWriteAllThreads: boolean;
  readonly catalog: PeerLinkRemoteCatalogResult;
}

export interface LinkedRemoteCatalogProjection {
  readonly environments: ReadonlyArray<LinkedRemoteEnvironmentInfo>;
  readonly viaByEnvironmentId: ReadonlyMap<EnvironmentId, LinkedRemoteEnvironmentInfo>;
  readonly environmentLabelsById: ReadonlyMap<EnvironmentId, string>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly providersByEnvironmentId: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>;
}

export const EMPTY_LINKED_REMOTE_CATALOG_PROJECTION: LinkedRemoteCatalogProjection = {
  environments: [],
  viaByEnvironmentId: new Map(),
  environmentLabelsById: new Map(),
  projects: [],
  threads: [],
  providersByEnvironmentId: new Map(),
};

const FAR_FUTURE_SNOOZE_UTC = DateTime.makeUnsafe("2099-01-01T00:00:00.000Z");

function toUtc(iso: string, fallback: DateTime.Utc): DateTime.Utc {
  try {
    return DateTime.makeUnsafe(iso);
  } catch {
    return fallback;
  }
}

function isActiveStatus(status: PeerLinkRemoteThread["status"]): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function toEnvironmentProject(
  environmentId: EnvironmentId,
  project: PeerLinkRemoteProject,
  fallbackIso: IsoDateTime,
): EnvironmentProject {
  const title = TrimmedNonEmptyString.make(project.title.trim() || "Untitled");
  const workspaceRoot = TrimmedNonEmptyString.make(project.workspaceRoot.trim() || "/");
  return {
    environmentId,
    id: project.projectId,
    title,
    workspaceRoot,
    defaultModelSelection: null,
    scripts: [],
    archivedAt: project.archivedAt ?? null,
    createdAt: fallbackIso,
    updatedAt: fallbackIso,
  };
}

function toEnvironmentThreadShell(
  environmentId: EnvironmentId,
  thread: PeerLinkRemoteThread,
  fallbackUtc: DateTime.Utc,
): EnvironmentThreadShell {
  const createdAt = toUtc(thread.createdAt, fallbackUtc);
  const updatedAt = toUtc(thread.updatedAt, fallbackUtc);
  const active = isActiveStatus(thread.status);
  const syntheticRunId = RunId.make(`linked-remote-run:${thread.threadId}`);
  const modelSelection: ModelSelection = {
    instanceId: thread.providerInstanceId,
    model: thread.model,
  };
  const shell: OrchestrationV2ThreadShell = {
    createdBy: "user",
    creationSource: "mcp",
    id: thread.threadId,
    projectId: thread.projectId ?? ProjectId.make(`linked-unassigned:${environmentId}`),
    title: thread.title,
    providerInstanceId: thread.providerInstanceId,
    modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      rootThreadId: thread.threadId,
      relationshipToParent: null,
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: active || thread.status !== "idle" ? syntheticRunId : null,
    latestRunStartedAt: active ? updatedAt : null,
    latestRunCompletedAt: active ? null : updatedAt,
    activeRunId: active ? syntheticRunId : null,
    status: thread.status,
    pendingRuntimeRequest:
      thread.waitingForInput === true
        ? {
            id: RuntimeRequestId.make(`linked-remote-input:${thread.threadId}`),
            kind: "user_input",
            createdAt: updatedAt,
          }
        : null,
    latestVisibleMessage: null,
    latestUserMessageAt: updatedAt,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [thread.providerInstanceId],
    itemCount: thread.itemCount,
    visibleItemCount: thread.itemCount,
    createdAt,
    updatedAt,
    archivedAt: null,
    settledOverride: thread.settled ? "settled" : null,
    settledAt: thread.settled ? updatedAt : null,
    snoozedUntil: thread.snoozed ? FAR_FUTURE_SNOOZE_UTC : null,
    snoozedAt: thread.snoozed ? updatedAt : null,
    pinnedAt: thread.pinned ? updatedAt : null,
    deletedAt: null,
  };
  return presentThreadShell(environmentId, shell);
}

/**
 * Projects bridged remote catalogs into standard EnvironmentProject / EnvironmentThreadShell
 * records so linked environments merge directly into the main Chats list, filters, and search.
 */
export function projectLinkedRemoteCatalogs(
  entries: ReadonlyArray<LinkedRemoteCatalogInputEntry>,
): LinkedRemoteCatalogProjection {
  if (entries.length === 0) return EMPTY_LINKED_REMOTE_CATALOG_PROJECTION;

  const environments: LinkedRemoteEnvironmentInfo[] = [];
  const viaByEnvironmentId = new Map<EnvironmentId, LinkedRemoteEnvironmentInfo>();
  const environmentLabelsById = new Map<EnvironmentId, string>();
  const projects: EnvironmentProject[] = [];
  const threads: EnvironmentThreadShell[] = [];
  const providersByEnvironmentId = new Map<EnvironmentId, ReadonlyArray<ThreadListProvider>>();

  for (const entry of entries) {
    const { catalog } = entry;
    if (viaByEnvironmentId.has(catalog.environmentId)) continue;

    const info: LinkedRemoteEnvironmentInfo = {
      environmentId: catalog.environmentId,
      label: catalog.label,
      viaEnvironmentId: entry.viaEnvironmentId,
      viaLabel: entry.viaLabel,
      access: catalog.access,
      canWriteAllThreads: catalog.canWriteAllThreads,
      catalog,
    };
    environments.push(info);
    viaByEnvironmentId.set(catalog.environmentId, info);
    environmentLabelsById.set(catalog.environmentId, catalog.label);

    const fetchedIso = IsoDateTime.make(DateTime.formatIso(catalog.fetchedAt));
    for (const project of catalog.projects) {
      projects.push(toEnvironmentProject(catalog.environmentId, project, fetchedIso));
    }
    for (const thread of catalog.threads) {
      if (thread.parentThreadId !== null) continue;
      threads.push(toEnvironmentThreadShell(catalog.environmentId, thread, catalog.fetchedAt));
    }

    providersByEnvironmentId.set(
      catalog.environmentId,
      catalog.providers.map((provider) => ({
        instanceId: provider.providerInstanceId,
        driver: provider.driverKind,
        enabled: true,
        displayName: provider.displayName ?? provider.driverKind,
      })),
    );
  }

  return {
    environments,
    viaByEnvironmentId,
    environmentLabelsById,
    projects,
    threads,
    providersByEnvironmentId,
  };
}
