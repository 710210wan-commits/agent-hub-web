import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import styles from "./users.module.css";

export function AdminDialog({
  title,
  children,
  onCancel,
  busy,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={styles.modal}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <header className={styles.bar}>
        <h3>{title}</h3>
        <button
          type="button"
          className={styles.icon}
          aria-label="关闭"
          onClick={onCancel}
          disabled={busy}
        >
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
