import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironmentRemoteBridge } from "@t3tools/client-runtime/link-request";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import type {
  PeerLinkRemoteCatalogResult,
  PeerLinkRemoteThread,
} from "@t3tools/contracts/peerLink";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Link2Icon,
  MessageSquareIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import * as Cause from "effect/Cause";
import { useContext, useState } from "react";

import { useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarGroup, useSidebarMobile } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

const SCRATCH_PROJECT_VALUE = "__scratch__";
const DEFAULT_MODEL_VALUE = "__default__";
const INITIAL_VISIBLE_THREADS = 8;

let nextRequestSeq = 0;
function makeClientRequestId(): string {
  nextRequestSeq += 1;
  return `web-peer-${Date.now()}-${nextRequestSeq}`;
}

function isRemoteThreadWorking(status: PeerLinkRemoteThread["status"]): boolean {
  return status === "running" || status === "queued";
}

function modelOptionsFromProviders(
  providers: ReadonlyArray<OrchestratorMcpProviderCapability>,
): ReadonlyArray<{
  readonly key: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly label: string;
}> {
  const options: Array<{
    readonly key: string;
    readonly providerInstanceId: ProviderInstanceId;
    readonly model: string;
    readonly label: string;
  }> = [];
  for (const provider of providers) {
    const providerLabel = provider.displayName ?? provider.driverKind;
    for (const model of provider.models) {
      options.push({
        key: `${provider.providerInstanceId}::${model.id}`,
        providerInstanceId: provider.providerInstanceId,
        model: model.id,
        label: `${providerLabel} · ${model.label ?? model.id}`,
      });
    }
  }
  return options;
}

function LaunchLinkedThreadDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly viaEnvironmentId: EnvironmentId;
  readonly catalog: PeerLinkRemoteCatalogResult;
}) {
  const { viaEnvironmentId, catalog } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const launch = useAtomCommand(peerLinkEnvironment.remoteLaunchThread, { reportFailure: false });
  const activeProjects = catalog.projects.filter((project) => project.archivedAt == null);
  const modelOptions = modelOptionsFromProviders(catalog.providers);
  const [selectedProject, setSelectedProject] = useState<string>(
    activeProjects[0]?.projectId ?? SCRATCH_PROJECT_VALUE,
  );
  const [selectedModel, setSelectedModel] = useState<string>(DEFAULT_MODEL_VALUE);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedPrompt = prompt.trim();
    const trimmedTitle = title.trim() || trimmedPrompt.slice(0, 72) || gt`New thread`;
    const chosenModel =
      selectedModel === DEFAULT_MODEL_VALUE
        ? undefined
        : modelOptions.find((item) => item.key === selectedModel);
    setSubmitting(true);
    try {
      const launched = await launch({
        environmentId: viaEnvironmentId,
        input: {
          environmentId: catalog.environmentId,
          ...(selectedProject === SCRATCH_PROJECT_VALUE
            ? { scratch: true }
            : { projectId: selectedProject as ProjectId }),
          title: trimmedTitle,
          ...(title.trim() === "" ? { generateTitle: true } : {}),
          ...(chosenModel
            ? {
                modelSelection: {
                  instanceId: chosenModel.providerInstanceId,
                  model: chosenModel.model,
                },
              }
            : {}),
          ...(trimmedPrompt !== "" ? { message: trimmedPrompt } : {}),
          clientRequestId: makeClientRequestId(),
        },
      });
      if (launched._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Could not start thread on ${{ label: catalog.label }}`,
          description: Cause.pretty(launched.cause),
        });
        return;
      }
      props.onOpenChange(false);
      setTitle("");
      setPrompt("");
      void navigate({
        to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
        params: {
          viaEnvironmentId,
          linkedEnvironmentId: catalog.environmentId,
          linkedThreadId: launched.value.threadId,
        },
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not start thread on ${{ label: catalog.label }}`,
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        <form onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>
                New thread on <Var>{catalog.label}</Var>
              </T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`linked-project-${catalog.environmentId}`}>
                  <T>Project</T>
                </Label>
                <Select
                  value={selectedProject}
                  onValueChange={(value) => {
                    if (typeof value === "string") setSelectedProject(value);
                  }}
                >
                  <SelectTrigger id={`linked-project-${catalog.environmentId}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {activeProjects.map((project) => (
                      <SelectItem key={project.projectId} value={project.projectId}>
                        {project.title}
                      </SelectItem>
                    ))}
                    <SelectItem value={SCRATCH_PROJECT_VALUE}>
                      <T>Scratch folder</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
              {modelOptions.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`linked-model-${catalog.environmentId}`}>
                    <T>Model</T>
                  </Label>
                  <Select
                    value={selectedModel}
                    onValueChange={(value) => {
                      if (typeof value === "string") setSelectedModel(value);
                    }}
                  >
                    <SelectTrigger id={`linked-model-${catalog.environmentId}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={DEFAULT_MODEL_VALUE}>
                        <T>Default model</T>
                      </SelectItem>
                      {modelOptions.map((option) => (
                        <SelectItem key={option.key} value={option.key}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`linked-title-${catalog.environmentId}`}>
                  <T>Title (optional)</T>
                </Label>
                <Input
                  id={`linked-title-${catalog.environmentId}`}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={gt`Auto-generated from your prompt`}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`linked-prompt-${catalog.environmentId}`}>
                  <T>Prompt</T>
                </Label>
                <Textarea
                  id={`linked-prompt-${catalog.environmentId}`}
                  rows={4}
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder={gt`What should run on ${{ label: catalog.label }}?`}
                />
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" type="button" />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Spinner size="sm" /> : null}
              <T>Start thread</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function LinkedEnvironmentSidebarSection(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly linkedEnvironmentId: EnvironmentId;
  readonly label: string;
  readonly activePathname: string;
}) {
  const { viaEnvironmentId, viaLabel, linkedEnvironmentId, label } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const registry = useContext(RegistryContext);
  const [expanded, setExpanded] = useState(true);
  const [showAllThreads, setShowAllThreads] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(false);
  const canLaunchPerm = useAtomValue(
    peerLinkEnvironment.remoteLaunchThread.permissionAtom(viaEnvironmentId),
  );
  const catalogQuery = useEnvironmentQuery(
    expanded
      ? peerLinkEnvironment.remoteCatalog({
          environmentId: viaEnvironmentId,
          input: { environmentId: linkedEnvironmentId },
        })
      : null,
  );
  const catalog = catalogQuery.data;
  const projectNames = new Map(
    (catalog?.projects ?? []).map((project) => [project.projectId, project.title] as const),
  );
  const visibleThreads = (catalog?.threads ?? []).filter(
    (thread) => thread.parentThreadId === null,
  );
  const canLaunch = canLaunchPerm && catalog != null && catalog.access !== "read-only";

  const handleRefresh = () => {
    registry.refresh(
      peerLinkEnvironment.remoteCatalog({
        environmentId: viaEnvironmentId,
        input: { environmentId: linkedEnvironmentId },
      }),
    );
  };

  return (
    <div className="flex flex-col gap-0.5 py-1">
      <div className="flex items-center gap-1 px-2">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {expanded ? (
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
          )}
          <Link2Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-foreground">{label}</span>
          <span className="shrink-0 text-2xs text-muted-foreground">{gt`via ${{ viaLabel }}`}</span>
        </button>
        {canLaunch ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`New thread on ${{ label }}`}
            onClick={() => setLaunchOpen(true)}
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </Button>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Refresh ${{ label }}`}
          onClick={handleRefresh}
        >
          <RefreshCwIcon
            aria-hidden
            className={catalogQuery.isPending ? "size-3 animate-spin" : "size-3"}
          />
        </Button>
      </div>
      {expanded ? (
        <div className="flex flex-col gap-0.5 pl-3">
          {catalogQuery.isPending && catalog == null ? (
            <div className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground">
              <Spinner size="sm" />
              <T>Loading threads…</T>
            </div>
          ) : catalogQuery.error !== null && catalog == null ? (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              <T>Could not reach linked environment.</T>
            </div>
          ) : visibleThreads.length === 0 ? (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              <T>No threads yet.</T>
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {(showAllThreads
                ? visibleThreads
                : visibleThreads.slice(0, INITIAL_VISIBLE_THREADS)
              ).map((thread) => {
                const targetPath = `/linked/${encodeURIComponent(viaEnvironmentId)}/${encodeURIComponent(linkedEnvironmentId)}/${encodeURIComponent(thread.threadId)}`;
                const isActive = props.activePathname === targetPath;
                const projectTitle =
                  thread.projectId === null ? undefined : projectNames.get(thread.projectId);
                const working = isRemoteThreadWorking(thread.status);
                return (
                  <li key={thread.threadId} className="list-none">
                    <button
                      type="button"
                      onClick={() => {
                        if (isMobile) setOpenMobile(false);
                        void navigate({
                          to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
                          params: {
                            viaEnvironmentId,
                            linkedEnvironmentId,
                            linkedThreadId: thread.threadId,
                          },
                        });
                      }}
                      className={
                        isActive
                          ? "flex w-full items-center gap-2 rounded-lg bg-accent px-2 py-1.5 text-left text-xs text-accent-foreground"
                          : "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-foreground/90 transition-colors hover:bg-accent/60"
                      }
                    >
                      {working ? (
                        <Spinner size="sm" />
                      ) : thread.waitingForInput === true ? (
                        <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
                      ) : (
                        <MessageSquareIcon
                          aria-hidden
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">
                          {thread.title || gt`Untitled thread`}
                        </span>
                        {projectTitle ? (
                          <span className="truncate text-2xs text-muted-foreground">
                            {projectTitle}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
              {visibleThreads.length > INITIAL_VISIBLE_THREADS ? (
                <li className="list-none pt-0.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowAllThreads((current) => !current)}
                  >
                    {showAllThreads
                      ? gt`Show fewer`
                      : gt`Show all (${{ count: visibleThreads.length }})`}
                  </Button>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      ) : null}
      {catalog != null && launchOpen ? (
        <LaunchLinkedThreadDialog
          open={launchOpen}
          onOpenChange={setLaunchOpen}
          viaEnvironmentId={viaEnvironmentId}
          catalog={catalog}
        />
      ) : null}
    </div>
  );
}

function HostLinkedEnvironments(props: {
  readonly viaEnvironmentId: EnvironmentId;
  readonly viaLabel: string;
  readonly connectedIds: ReadonlySet<EnvironmentId>;
  readonly activePathname: string;
}) {
  const namesQuery = useEnvironmentQuery(
    peerLinkEnvironment.names({ environmentId: props.viaEnvironmentId, input: {} }),
  );
  const remoteLinks = (namesQuery.data?.links ?? []).filter(
    (link) => !props.connectedIds.has(link.environmentId),
  );
  if (remoteLinks.length === 0) return null;
  return (
    <>
      {remoteLinks.map((link) => (
        <LinkedEnvironmentSidebarSection
          key={`${props.viaEnvironmentId}:${link.environmentId}`}
          viaEnvironmentId={props.viaEnvironmentId}
          viaLabel={props.viaLabel}
          linkedEnvironmentId={link.environmentId}
          label={link.label}
          activePathname={props.activePathname}
        />
      ))}
    </>
  );
}

export function SidebarLinkedEnvironments() {
  const { environments } = useEnvironments();
  const activePathname = useRouterState({ select: (state) => state.location.pathname });
  const connectedIds = new Set(
    environments
      .filter((environment) => environment.connection.phase === "connected")
      .map((environment) => environment.environmentId),
  );
  const hosts = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      offersLinkedEnvironmentRemoteBridge(environment.serverConfig),
  );
  if (hosts.length === 0) return null;
  return (
    <SidebarGroup>
      <div className="border-t border-sidebar-border/60 pt-2">
        {hosts.map((host) => (
          <HostLinkedEnvironments
            key={host.environmentId}
            viaEnvironmentId={host.environmentId}
            viaLabel={host.label}
            connectedIds={connectedIds}
            activePathname={activePathname}
          />
        ))}
      </div>
    </SidebarGroup>
  );
}
