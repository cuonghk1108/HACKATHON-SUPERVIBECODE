"use client";
import { useState } from "react";

/** Click-or-drop file target shared by the chat screenshot and purchase invoice readers. */
export function DropZone({ accept, title, hint, busy, busyText, disabled, art = "chat", onFile }: {
  accept: string; title: string; hint: string; busy: boolean; busyText: string;
  disabled?: boolean; art?: "chat" | "doc"; onFile: (file: File) => void;
}) {
  const [over, setOver] = useState(false);
  const off = disabled || busy;
  return (
    <label
      className={`drop${over ? " over" : ""}${busy ? " busy" : ""}`}
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => {
        e.preventDefault(); setOver(false);
        const file = e.dataTransfer.files?.[0]; if (file && !off) onFile(file);
      }}
    >
      <span className={`drop-art ${art}`} aria-hidden><i /><i /><i /></span>
      <strong>{busy ? busyText : over ? "Thả ra là đọc ngay" : title}</strong>
      <span>{hint}</span>
      <input type="file" accept={accept} disabled={off} onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ""; if (file) onFile(file);
      }} />
    </label>
  );
}
