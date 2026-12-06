"use client";

interface AlertDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function AlertDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: AlertDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F0F10]/60 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="alert-dialog-title"
      aria-describedby="alert-dialog-desc"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-[15px] border border-[#CFC6B4] bg-[#ECE9E0] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id="alert-dialog-title"
          className="text-[20px] font-semibold text-[#201F1D] text-balance dark:text-[#ECE9E0]"
        >
          {title}
        </h2>
        <p
          id="alert-dialog-desc"
          className="mt-2 text-[14px] leading-relaxed text-[#454036] text-pretty dark:text-[#DBD1C0]"
        >
          {description}
        </p>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-[3px] border border-[#CFC6B4] bg-transparent px-4 py-2 text-[14px] font-medium text-[#454036] transition-colors duration-150 hover:bg-[#DBD1C0] dark:border-[#35312A] dark:text-[#DBD1C0] dark:hover:bg-[#292621]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-[3px] bg-[#8C2D19] px-4 py-2 text-[14px] font-medium text-[#ECE9E0] transition-colors duration-150 hover:bg-[#A13720]"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
