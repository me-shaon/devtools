import { useDeferredValue, useMemo, useState } from "react";
import { Container, Download } from "lucide-react";
import { toast } from "sonner";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { saveFile } from "@/lib/desktop";
import { dockerRunToCompose } from "@/utils/docker-compose";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";

const FILE_NAME = "compose.yaml";

const PLACEHOLDER = `docker run -d --name web \\
  -p 8080:80 \\
  -v data:/usr/share/nginx/html \\
  --restart unless-stopped \\
  nginx:1.27`;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Which flags are converted?",
    a: "Ports, volumes, --mount, environment, env files, labels, restart, user, workdir, networks, hostname, entrypoint, DNS, extra hosts, capabilities, devices, tmpfs, ulimits, memory, CPUs, shm size, healthcheck, logging, GPUs, sysctls, and security options. The notice lists every flag that was not converted.",
  },
  {
    q: "Why are -d and --rm dropped?",
    a: "docker compose up -d starts services in the background, so -d has no key in the file. Compose keeps containers between runs and has no --rm key. For a one-off container, use docker compose run --rm.",
  },
  {
    q: "Can I convert several commands?",
    a: "Yes. Put one command on each line, or join them with && or a semicolon. Each command becomes one service. Other commands, such as docker network create, are skipped.",
  },
  {
    q: "Why is my network marked external?",
    a: "docker run uses a network that already exists. Compose creates its own networks, so the file marks yours as external. Delete external: true to let Compose create it.",
  },
  {
    q: "Does the tool connect to Docker?",
    a: "No. It only reads the text you paste. It does not run commands or read your containers.",
  },
];

async function download(yaml: string) {
  try {
    if (await saveFile(new Blob([yaml], { type: "application/yaml" }), FILE_NAME)) toast.success(`Saved ${FILE_NAME}.`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Could not save the file.");
  }
}

export function DockerCompose() {
  const [input, setInput] = useState("");
  const command = useDeferredValue(input);

  const result = useMemo(() => {
    if (!command.trim()) return null;
    try {
      return { ...dockerRunToCompose(command), error: "" };
    } catch (error) {
      return { yaml: "", warnings: [], services: [], error: error instanceof Error ? error.message : "Could not read the command." };
    }
  }, [command]);

  const current = input.trim() ? result : null;
  const yaml = current?.yaml ?? "";

  return (
    <ToolWorkspace
      id="docker-compose"
      notice={
        current?.error ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {current.error}
          </div>
        ) : current?.warnings.length ? (
          <div className="workspace-notice" data-tone="warning">
            <ul aria-label="Warnings" className="list-disc space-y-0.5 pl-4">
              {current.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        ) : undefined
      }
      first={
        <EditorPane
          title="docker run"
          htmlFor="docker-compose-input"
          scroll={false}
          actions={
            input ? (
              <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>
                Clear
              </button>
            ) : undefined
          }
        >
          <CodeTextarea
            id="docker-compose-input"
            // A docker run command is often one long line, so it wraps to stay readable.
            wrap="soft"
            placeholder={PLACEHOLDER}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoFocus
          />
        </EditorPane>
      }
      second={
        <EditorPane
          title={FILE_NAME}
          htmlFor={yaml ? "docker-compose-output" : undefined}
          scroll={false}
          actions={
            yaml ? (
              <>
                <CopyButton value={yaml} ariaLabel={`Copy ${FILE_NAME}`} />
                <button type="button" className="toolbar-text-button" aria-label={`Download ${FILE_NAME}`} onClick={() => void download(yaml)}>
                  <Download size={14} aria-hidden="true" />
                  Download
                </button>
              </>
            ) : undefined
          }
        >
          {yaml ? (
            <CodeTextarea id="docker-compose-output" wrap="off" value={yaml} readOnly />
          ) : (
            <PaneEmpty
              icon={<Container size={20} aria-hidden="true" />}
              title={current?.error ? "Check your command" : "No command yet"}
              hint={current?.error ? undefined : "Paste one or more docker run commands. Each one becomes a service."}
            />
          )}
        </EditorPane>
      }
      status={yaml ? <span>{`${current?.services.length} ${current?.services.length === 1 ? "service" : "services"}`}</span> : undefined}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
