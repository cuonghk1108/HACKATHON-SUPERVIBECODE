"use client";
import { useState } from "react";
import { API_BASE } from "@/lib/api";

type Message = {msg_id:string; sent_at:string; masked:string};
export function ZaloInbox({disabled,onUse}:{disabled:boolean;onUse:(msg:Message)=>void}) {
  const [key,setKey] = useState("");
  const [rows,setRows] = useState<Message[]>([]);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  async function load() {
    setBusy(true); setRows([]); setNotice("");
    try {
      const res = await fetch(API_BASE + "/api/zalo/inbox", {
        headers:{Authorization:"Bearer "+key},cache:"no-store",
      });
      if (!res.ok) throw Error(res.status===401 ? "Khóa duyệt không hợp lệ." : "Không tải được hộp thư. Kiểm tra cấu hình OA.");
      const messages:Message[] = await res.json();
      setRows(messages); setKey("");
      if (!messages.length) setNotice("Chưa nhận tin nhắn.");
    } catch(e) {setNotice(e instanceof Error ? e.message : "Lỗi kết nối.");}
    finally {setBusy(false);}
  }
  return <details className="card"><summary>Nhận tin nhắn từ Zalo Official Account</summary>
    <label>Khóa duyệt hộp thư <input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>
    <button disabled={busy || !key} onClick={load}>{busy ? "Đang tải…" : "Lấy 50 tin mới nhất"}</button>
    <p role="status">{notice}</p>
    {rows.map(m=><div key={m.msg_id}><small>{m.sent_at}</small><blockquote>{m.masked}</blockquote>
      <button disabled={disabled} onClick={()=>{onUse(m);setRows([]);setNotice("Đã điền tin nhắn. Chọn hóa đơn để trích lời hẹn.");}}>Dùng tin này</button></div>)}
  </details>;
}
