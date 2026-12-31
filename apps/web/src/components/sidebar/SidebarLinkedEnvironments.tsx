import type { LinkedRemoteEnvironmentInfo } from "@t3tools/client-runtime/linked-remote-catalog";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { peerLinkEnvironment } from "../../state/peerLinks";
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
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

const SCRATCH_PROJECT_VALUE = "__scratch__";
const DEFAULT_MODEL_VALUE = "__default__";

let nextRequestSeq = 0;
function makeClientRequestId(): string {
  nextRequestSeq += 1;
  return `web-peer-${Date.now()}-${nextRequestSeq}`;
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

export interface LaunchLinkedThreadDialogTarget {
  readonly remote: LinkedRemoteEnvironmentInfo;
  readonly initialProjectId?: ProjectId | null;
}

export function LaunchLinkedThreadDialog(props: {
  readonly target: LaunchLinkedThreadDialogTarget | null;
  readonly onClose: () => void;
}) {
  const { target, onClose } = props;
  if (target === null) return null;
  return (
    <LaunchLinkedThreadDialogInner
      key={`${target.remote.environmentId}:${target.initialProjectId ?? SCRATCH_PROJECT_VALUE}`}
      target={target}
      onClose={onClose}
    />
  );
}

function LaunchLinkedThreadDialogInner(props: {
  readonly target: LaunchLinkedThreadDialogTarget;
  readonly onClose: () => void;
}) {
  const { remote, initialProjectId } = props.target;
  const { viaEnvironmentId, catalog } = remote;
  const gt = useGT();
  const navigate = useNavigate();
  const launch = useAtomCommand(peerLinkEnvironment.remoteLaunchThread, { reportFailure: false });
  const activeProjects = catalog.projects.filter((project) => project.archivedAt == null);
  const modelOptions = modelOptionsFromProviders(catalog.providers);
  const [selectedProject, setSelectedProject] = useState<string>(
    initialProjectId ?? activeProjects[0]?.projectId ?? SCRATCH_PROJECT_VALUE,
  );
  const [selectedModel, setSelectedModel] = useState<string>(DEFAULT_MODEL_VALUE);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const selectedProjectLabel =
    selectedProject === SCRATCH_PROJECT_VALUE
      ? gt`Scratch folder`
      : (activeProjects.find((project) => project.projectId === selectedProject)?.title ??
        gt`Project`);
  const selectedModelLabel =
    selectedModel === DEFAULT_MODEL_VALUE
      ? gt`Default model`
      : (modelOptions.find((option) => option.key === selectedModel)?.label ?? gt`Default model`);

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
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
      props.onClose();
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
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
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
                    <SelectValue>{selectedProjectLabel}</SelectValue>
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
                      <SelectValue>{selectedModelLabel}</SelectValue>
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
                  placeholder={gt`Auto-generated from message`}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`linked-prompt-${catalog.environmentId}`}>
                  <T>Message</T>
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
            <DialogClose render={<Button type="button" variant="outline" />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={submitting}>
              {submitting ? <T>Starting…</T> : <T>Start thread</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
