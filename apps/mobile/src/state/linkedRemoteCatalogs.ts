import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import {
  EMPTY_LINKED_REMOTE_CATALOG_PROJECTION,
  type LinkedRemoteCatalogInputEntry,
  type LinkedRemoteCatalogProjection,
  projectLinkedRemoteCatalogs,
} from "@t3tools/client-runtime/linked-remote-catalog";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { peerLinkEnvironment } from "./peerLinks";
import { environmentPresentations } from "./presentation";
import type { ThreadRowPermissions } from "./thread-row-permissions";

export const LINKED_REMOTE_READ_ONLY_ROW_PERMISSIONS: ThreadRowPermissions = {
  canOperateThread: false,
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
