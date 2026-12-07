import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useDialogFocus } from "@/components/app/useDialogFocus";

/** A modal dialog for a tool: a title bar with a close button, then the body. Escape and the backdrop close it. */
export function ToolDialog({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useDialogFocus(true, onClose);
  return (
    <div className="modal-backdrop fixed inset-0 z-[75] flex items-center justify-center p-4 sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} className="modal-surface db-dialog" data-wide={wide || undefined}>
        <div className="modal-header flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={`Close ${title.toLowerCase()}`}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="modal-body db-dialog-body">{children}</div>
      </div>
    </div>
  );
}
