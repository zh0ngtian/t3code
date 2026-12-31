import type { LinkedThreadTarget } from "@t3tools/client-runtime/linked-thread";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { createContext, useContext } from "react";

export interface ThreadFeedBridgeAdapter {
  readonly target: LinkedThreadTarget;
  readonly canFork: boolean;
  readonly forking: boolean;
  readonly onForkFromRun: (runId: RunId) => void;
}

export const ThreadFeedBridgeContext = createContext<ThreadFeedBridgeAdapter | null>(null);

export function useThreadFeedBridge(): ThreadFeedBridgeAdapter | null {
  return useContext(ThreadFeedBridgeContext);
}
