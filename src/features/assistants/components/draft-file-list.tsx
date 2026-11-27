"use client";

import { FileText, RefreshCw, Trash2 } from "lucide-react";
import type { UploadDraftItem, useUploadDraft } from "../resume-screening/use-upload-draft";

export function AssistantDraftFileList({
  items,
  upload,
  disabled,
}: {
  items: UploadDraftItem[];
  upload: ReturnType<typeof useUploadDraft>;
  disabled: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="assistant-file-list">
      {items.map((item) => (
        <li className={`assistant-file-chip is-${item.status}`} key={item.localId}>
          <span><FileText aria-hidden size={14} /><strong>{item.file.name}</strong><small>{fileStatus(item)}</small></span>
          <span className="assistant-file-actions">
            {item.status === "failed" ? (
              <button aria-label={`重试 ${item.file.name}`} disabled={disabled} onClick={() => upload.retryFile(item.localId)} type="button"><RefreshCw aria-hidden size={13} /></button>
            ) : null}
            <button aria-label={`移除 ${item.file.name}`} disabled={disabled || item.status === "removing"} onClick={() => void upload.removeFile(item.localId)} type="button"><Trash2 aria-hidden size={13} /></button>
          </span>
        </li>
      ))}
    </ul>
  );
}

function fileStatus(item: UploadDraftItem): string {
  if (item.status === "uploading") return "上传中";
  if (item.status === "removing") return "移除中";
  if (item.status === "failed") return item.error ?? "上传失败";
  return `${Math.max(1, Math.round(item.file.size / 1024))} KiB`;
}
