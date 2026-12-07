import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, CircleHelp, CircleX, FileSignature, LoaderCircle } from "lucide-react";
import { ToolDialog } from "@/components/tools/ToolDialog";
import { formatBytes } from "@/utils/hash";
import type { PdfSignature, SignatureReport, SignatureStatus } from "@/utils/pdf-signature";

const STATUS_LABELS: Record<SignatureStatus, string> = {
  valid: "Valid",
  invalid: "Invalid",
  changed: "Changed after signing",
  unreadable: "Cannot read",
  unsupported: "Cannot check",
};

const STATUS_STYLE: Record<SignatureStatus, { icon: typeof CircleCheck; className: string }> = {
  valid: { icon: CircleCheck, className: "text-success" },
  invalid: { icon: CircleX, className: "text-destructive" },
  changed: { icon: CircleAlert, className: "text-warning" },
  unreadable: { icon: CircleHelp, className: "text-muted-foreground" },
  unsupported: { icon: CircleHelp, className: "text-muted-foreground" },
};

const formatTime = (date: Date) => date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function SignatureCard({ signature, fileSize, numbered }: { signature: PdfSignature; fileSize: number; numbered: boolean }) {
  const { icon: Icon, className } = STATUS_STYLE[signature.status];
  const label = STATUS_LABELS[signature.status];
  const [, , c, d] = signature.byteRange;
  const problem =
    signature.error ??
    (signature.digestMatches === false
      ? "The signed bytes were changed."
      : signature.signatureValid === false
        ? "The signature does not match the signer's certificate."
        : null);
  const notes = [...signature.notes];
  if (signature.hasTimestamp) notes.push("Has a timestamp token (not checked).");
  return (
    <li className="rounded-md border border-border bg-background p-3 text-sm" aria-label={numbered ? `Signature ${signature.index}` : "Signature"}>
      <div className="flex items-center gap-2">
        <Icon size={18} className={`shrink-0 ${className}`} aria-hidden="true" />
        <span className="font-semibold">{label}</span>
        {numbered && <span className="ml-auto text-xs text-muted-foreground">Signature {signature.index}</span>}
      </div>
      {problem && <p className="mt-1 text-destructive">{problem}</p>}
      <dl className="mt-2 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1">
        {signature.signer && <Row label="Signer">{signature.signer}</Row>}
        {signature.signingTime && <Row label="Signed">{formatTime(signature.signingTime)}</Row>}
        {signature.algorithm && <Row label="Algorithm">{signature.algorithm}</Row>}
        <Row label="Coverage">{signature.coversWholeDocument ? "Whole document" : `First ${formatBytes(c + d)} of ${formatBytes(fileSize)}`}</Row>
        {signature.chain && (
          <Row label="Chain">
            {signature.certificates.length > 1 && (
              <ol aria-label="Issuers">
                {signature.certificates.slice(1).map((cert, i) => (
                  <li key={`${cert.subject}-${i}`}>{cert.name}</li>
                ))}
              </ol>
            )}
            <span className={`${signature.certificates.length > 1 ? "block text-xs" : ""} ${signature.chain.ok ? "text-muted-foreground" : "text-warning"}`}>{signature.chain.message}</span>
          </Row>
        )}
      </dl>
      {notes.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Shows the result of the signature check for one PDF. `report` is null while the check runs. */
export function PdfSignatureDialog({ fileName, fileSize, report, onClose }: { fileName: string; fileSize: number; report: SignatureReport | null; onClose: () => void }) {
  let content: ReactNode;
  if (!report) {
    content = (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
        <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
        Checking…
      </div>
    );
  } else if (report.error) {
    content = (
      <div className="workspace-notice" data-tone="error" role="alert">
        {report.error}
      </div>
    );
  } else if (!report.signatures.length) {
    content = (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        <FileSignature size={22} aria-hidden="true" />
        This PDF has no digital signatures.
      </div>
    );
  } else {
    content = (
      <>
        <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto" aria-label="Signatures">
          {report.signatures.map((signature) => (
            <SignatureCard key={signature.index} signature={signature} fileSize={fileSize} numbered={report.signatures.length > 1} />
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Revocation is not checked. Trust is not checked.</p>
      </>
    );
  }
  return (
    <ToolDialog title="Signatures" onClose={onClose}>
      <p className="truncate text-xs text-muted-foreground" title={fileName}>{fileName}</p>
      {content}
    </ToolDialog>
  );
}
