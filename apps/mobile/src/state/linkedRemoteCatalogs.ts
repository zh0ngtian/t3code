import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import {
  EMPTY_LINKED_REMOTE_CATALOG_PROJECTION,
  type LinkedRemoteCatalogInputEntry,
  type LinkedRemoteCatalogProjection,
  type LinkedRemoteEnvironmentInfo,
  type PeerLinkRemoteManageThreadAction,
  projectLinkedRemoteCatalogs,
} from "@t3tools/client-runtime/linked-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  IsoDateTime,
  type EnvironmentId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, useMessages } from "gt-react-native";
import { useContext } from "react";

import * as Dialog from "../components/ui/Dialog";
import { peerLinkEnvironment } from "./peerLinks";
import { environmentPresentations } from "./presentation";
import type { ThreadRowPermissions } from "./thread-row-permissions";
import { useAtomCommand } from "./use-atom-command";

export const LINKED_REMOTE_READ_ONLY_ROW_PERMISSIONS: ThreadRowPermissions = {
  canOperateThread: false,
  triageOnly: false,
  canShareWithGuest: false,
  canMoveThreads: false,
  canGroupThreads: false,
};

export const LINKED_REMOTE_WRITABLE_ROW_PERMISSIONS: ThreadRowPermissions = {
  canOperateThread: true,
  triageOnly: false,
  canShareWithGuest: false,
  canMoveThreads: false,
  canGroupThreads: false,
};

export const linkedRemoteCatalogsAtom = Atom.make((get): LinkedRemoteCatalogProjection => {
  const presentations = get(environmentPresentations.presentationsAtom);
  const connectedIds = new Set<EnvironmentId>();
  const hosts: Array<{ readonly environmentId: EnvironmentId; readonly label: string }> = [];
  for (const [environmentId, presentation] of presentations) {
    if (presentation.connection.phase !== "connected") continue;
    connectedIds.add(environmentId);
    if (offersLinkedEnvironmentRemoteBridge(presentation.serverConfig)) {
      hosts.push({ environmentId, label: presentation.entry.target.label });
    }
  }
  if (hosts.length === 0) return EMPTY_LINKED_REMOTE_CATALOG_PROJECTION;

  const entries: LinkedRemoteCatalogInputEntry[] = [];
  const seenRemoteIds = new Set<EnvironmentId>();
  for (const host of hosts) {
    const namesResult = get(
      peerLinkEnvironment.names({ environmentId: host.environmentId, input: {} }),
    );
    const links = AsyncResult.getOrElse(namesResult, () => null)?.links ?? [];
    for (const link of links) {
      if (connectedIds.has(link.environmentId) || seenRemoteIds.has(link.environmentId)) continue;
      seenRemoteIds.add(link.environmentId);
      const catalogResult = get(
        peerLinkEnvironment.remoteCatalog({
          environmentId: host.environmentId,
          input: { environmentId: link.environmentId },
        }),
      );
      const catalog = AsyncResult.getOrElse(catalogResult, () => null);
      if (catalog !== null) {
        entries.push({
          viaEnvironmentId: host.environmentId,
          viaLabel: host.label,
          catalog,
        });
      }
    }
  }
  return projectLinkedRemoteCatalogs(entries);
}).pipe(Atom.withLabel("mobile:linked-remote-catalogs"));

export function useLinkedRemoteCatalogs(): LinkedRemoteCatalogProjection {
  return useAtomValue(linkedRemoteCatalogsAtom);
}

export function refreshLinkedRemoteCatalogs(registry: AtomRegistry.AtomRegistry): void {
  const projection = registry.get(linkedRemoteCatalogsAtom);
  for (const environment of projection.environments) {
    registry.refresh(
      peerLinkEnvironment.remoteCatalog({
        environmentId: environment.viaEnvironmentId,
        input: { environmentId: environment.environmentId, refresh: true },
      }),
    );
  }
}

export function useLinkedRemoteThreadActions(
  viaByEnvironmentId: ReadonlyMap<EnvironmentId, LinkedRemoteEnvironmentInfo>,
) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const manageThread = useAtomCommand(peerLinkEnvironment.remoteManageThread, {
    reportFailure: false,
  });

  const runAction = async (
    thread: EnvironmentThreadShell,
    action: PeerLinkRemoteManageThreadAction,
    extra?: { readonly snoozedUntil?: string; readonly title?: string },
  ): Promise<boolean> => {
    const linked = viaByEnvironmentId.get(thread.environmentId);
    if (!linked || linked.access === "read-only") return false;
    const result = await manageThread({
      environmentId: linked.viaEnvironmentId,
      input: {
        environmentId: thread.environmentId,
        threadId: thread.id,
        action,
        ...(extra?.snoozedUntil ? { snoozedUntil: IsoDateTime.make(extra.snoozedUntil) } : {}),
        ...(extra?.title ? { title: TrimmedNonEmptyString.make(extra.title) } : {}),
      },
    });
    if (result._tag === "Failure") {
      Dialog.alert(m(msg("Action failed")), Cause.pretty(result.cause));
      return false;
    }
    registry.refresh(
      peerLinkEnvironment.remoteCatalog({
        environmentId: linked.viaEnvironmentId,
        input: { environmentId: linked.environmentId, refresh: true },
      }),
    );
    return true;
  };

  return {
    pinThread: (thread: EnvironmentThreadShell) => runAction(thread, "pin"),
    unpinThread: (thread: EnvironmentThreadShell) => runAction(thread, "unpin"),
    settleThread: (thread: EnvironmentThreadShell) => runAction(thread, "settle"),
    unsettleThread: (thread: EnvironmentThreadShell) => {
      void runAction(thread, "unsettle");
    },
    snoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) =>
      runAction(thread, "snooze", { snoozedUntil }),
    unsnoozeThread: (thread: EnvironmentThreadShell) => runAction(thread, "unsnooze"),
    archiveThread: (thread: EnvironmentThreadShell) => {
      void runAction(thread, "archive");
    },
    regenerateThreadTitle: (thread: EnvironmentThreadShell) =>
      runAction(thread, "regenerate_title"),
    renameThread: (thread: EnvironmentThreadShell) => {
      Dialog.prompt({
        title: m(msg("Rename thread")),
        initialValue: thread.title,
        confirmText: m(msg({ context: "verb, confirms renaming a thread" })`Rename`),
        onConfirm: (nextTitle) => {
          const trimmed = nextTitle.trim();
          if (trimmed === "" || trimmed === thread.title) return;
          void runAction(thread, "rename", { title: trimmed });
        },
      });
    },
  };
}
