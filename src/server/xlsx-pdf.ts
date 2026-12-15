/**
 * Zero-dependency OOXML (.xlsx) Reader/Writer & PDF 1.4 Generator/Text-Extractor
 * using only Node.js built-in `node:zlib` and `Buffer`.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";

// ---------------------------------------------------------------------------
// CRC32 table for ZIP generation
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// Minimal Standards-Compliant ZIP Writer & Reader (Store=0 & Deflate=8)
// ---------------------------------------------------------------------------
function createZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lfh.writeUInt16LE(8, 8); // compression method: deflate
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0x5821, 12); // mod date
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, compressed);

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(8, 10); // deflate
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5821, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attr
    cdh.writeUInt32LE(0, 38); // external attr
    cdh.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_ENTRY_BYTES = 15 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_XLSX_COLS = 256;
const MAX_PDF_STREAM_BYTES = 15 * 1024 * 1024;

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  // Locate End of Central Directory (EOCD) scanning backwards
  const minPos = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("Tệp không phải định dạng Excel (.xlsx) hợp lệ.");
  }

  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error("Tệp Excel chứa quá nhiều thành phần nén.");
  }
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  const files = new Map<string, Buffer>();
  let totalUncompressed = 0;

  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Cấu trúc ZIP của tệp Excel bị hỏng.");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > buf.length) {
      throw new Error("Cấu trúc ZIP của tệp Excel bị hỏng.");
    }
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (uncompSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error("Nội dung giải nén của tệp Excel vượt giới hạn an toàn.");
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart < 0 || dataStart + compSize > buf.length) {
      throw new Error("Dữ liệu nén trong tệp Excel bị cắt cụt hoặc hỏng.");
    }
    const compSlice = buf.subarray(dataStart, dataStart + compSize);

    let extracted: Buffer | null = null;
    if (method === 0) {
      extracted = Buffer.from(compSlice);
    } else if (method === 8) {
      extracted = zlib.inflateRawSync(compSlice, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
    }
    if (extracted) {
      totalUncompressed += extracted.length;
      if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
        throw new Error("Tổng dung lượng giải nén của tệp Excel vượt giới hạn an toàn.");
      }
      files.set(name, extracted);
    }
  }

  return files;
}

// ---------------------------------------------------------------------------
// XML helpers & XLSX Builder / Parser
// ---------------------------------------------------------------------------
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function colLetter(idx: number): string {
  let res = "";
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    n = Math.floor((n - 1) / 26);
    res = String.fromCharCode(65 + rem) + res;
  }
  return res;
}

function colIndexFromRef(ref: string): number {
  const m = /^([A-Z]+)/i.exec(ref);
  if (!m) return 0;
  let idx = 0;
  for (const ch of m[1].toUpperCase()) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64);
  }
  return idx - 1;
}

export function buildXlsxBuffer(
  sheets: Array<{ name: string; rows: Array<Array<string | number | null | undefined>> }>,
): Buffer {
  const entries: Array<{ name: string; data: Buffer }> = [];
  const sheetXmlRefs: string[] = [];
  const relsXmlRefs: string[] = [];
  const overrideXmlRefs: string[] = [];

  sheets.forEach((sheet, i) => {
    const idx = i + 1;
    const safeTitle = sheet.name.replace(/[\\/*?:[\]]/g, "").slice(0, 31) || `Sheet${idx}`;
    sheetXmlRefs.push(`<sheet name="${xmlEscape(safeTitle)}" sheetId="${idx}" r:id="rId${idx}"/>`);
    relsXmlRefs.push(
      `<Relationship Id="rId${idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx}.xml"/>`,
    );
    overrideXmlRefs.push(
      `<Override PartName="/xl/worksheets/sheet${idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );

    const rowParts: string[] = [];
    sheet.rows.forEach((row, rIdx) => {
      const rNum = rIdx + 1;
      const cellParts: string[] = [];
      row.forEach((val, cIdx) => {
        const ref = `${colLetter(cIdx)}${rNum}`;
        if (typeof val === "number" && Number.isFinite(val)) {
          cellParts.push(`<c r="${ref}"><v>${val}</v></c>`);
        } else {
          const text = val === null || val === undefined ? "" : String(val);
          cellParts.push(`<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(text)}</t></is></c>`);
        }
      });
      rowParts.push(`<row r="${rNum}">${cellParts.join("")}</row>`);
    });

    const wsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<sheetData>${rowParts.join("")}</sheetData>` +
      `</worksheet>`;
    entries.push({ name: `xl/worksheets/sheet${idx}.xml`, data: Buffer.from(wsXml, "utf8") });
  });

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    overrideXmlRefs.join("") +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetXmlRefs.join("")}</sheets>` +
    `</workbook>`;

  const wbRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    relsXmlRefs.join("") +
    `</Relationships>`;

  entries.push(
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(wbRels, "utf8") },
  );

  return createZipBuffer(entries);
}

export function parseXlsxBuffer(buf: Buffer): { sheetName: string; rows: Array<{ rowNum: number; values: string[] }> } {
  const files = readZipEntries(buf);

  // Shared strings table (used by Excel/Google Sheets)
  const sharedStrings: string[] = [];
  const sstBuf = files.get("xl/sharedStrings.xml");
  if (sstBuf) {
    const sstXml = sstBuf.toString("utf8");
    const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRegex.exec(sstXml)) !== null) {
      const inner = siMatch[1];
      const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tMatch: RegExpExecArray | null;
      const parts: string[] = [];
      while ((tMatch = tRegex.exec(inner)) !== null) {
        parts.push(xmlUnescape(tMatch[1]));
      }
      sharedStrings.push(parts.join(""));
    }
  }

  const book = files.get("xl/workbook.xml")?.toString("utf8") || "";
  const sheets = [...book.matchAll(/<sheet\b[^>]*>/gi)];
  const orderIndex = Math.max(0, sheets.findIndex(([tag]) => /\bname="Orders"/i.test(tag)));
  const selected = sheets[orderIndex]?.[0] || "";
  const sheetName = xmlUnescape(/\bname="([^"]+)"/i.exec(selected)?.[1] || "Orders");
  const relId = /\br:id="([^"]+)"/.exec(selected)?.[1];
  const relations = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") || "";
  const relation = relId && [...relations.matchAll(/<Relationship\b[^>]*>/g)]
    .find(([tag]) => /\bId="([^"]+)"/.exec(tag)?.[1] === relId)?.[0];
  const target = relation ? /\bTarget="([^"]+)"/.exec(relation)?.[1] : "";
  const sheetKey = target
    ? (target.startsWith("/") ? target.slice(1) : path.posix.normalize("xl/" + target))
    : "xl/worksheets/sheet" + (orderIndex + 1) + ".xml";
  if (!files.has(sheetKey)) {
    throw new Error("Không tìm thấy trang tính (worksheet) trong tệp Excel.");
  }

  const wsXml = files.get(sheetKey)!.toString("utf8");
  const rows: Array<{ rowNum: number; values: string[] }> = [];
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let seqRow = 0;

  while ((rowMatch = rowRegex.exec(wsXml)) !== null) {
    seqRow += 1;
    const rowAttrs = rowMatch[1];
    const rowBody = rowMatch[2];
    const rAttr = /\br="(\d+)"/.exec(rowAttrs);
    const rowNum = rAttr ? Number(rAttr[1]) : seqRow;

    const cells = new Map<number, string>();
    let maxCol = 0;
    const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackCol = 0;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const cAttrs = cellMatch[1];
      const cBody = cellMatch[2] || "";
      const refMatch = /\br="([A-Z]+\d+)"/i.exec(cAttrs);
      const colIdx = refMatch ? colIndexFromRef(refMatch[1]) : fallbackCol;
      if (colIdx < 0 || colIdx >= MAX_XLSX_COLS) {
        throw new Error("Tệp Excel chứa tham chiếu cột vượt giới hạn cho phép.");
      }
      fallbackCol = colIdx + 1;
      if (colIdx > maxCol) maxCol = colIdx;

      const typeMatch = /\bt="([^"]+)"/.exec(cAttrs);
      const cType = typeMatch ? typeMatch[1] : "";
      let val = "";

      if (cType === "s") {
        const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/.exec(cBody);
        const sIdx = vMatch ? Number(vMatch[1].trim()) : -1;
        val = Number.isInteger(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : "";
      } else if (cType === "inlineStr") {
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        const parts: string[] = [];
        while ((tMatch = tRegex.exec(cBody)) !== null) {
          parts.push(xmlUnescape(tMatch[1]));
        }
        val = parts.join("");
      } else {
        const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/.exec(cBody);
        val = vMatch ? xmlUnescape(vMatch[1].trim()) : "";
      }

      cells.set(colIdx, val.trim());
    }

    const values: string[] = [];
    for (let i = 0; i <= maxCol; i++) {
      values.push(cells.get(i) ?? "");
    }
    if (values.some((v) => v !== "")) {
      rows.push({ rowNum, values });
    }
  }

  return { sheetName, rows };
}

// ---------------------------------------------------------------------------
// Pure PDF 1.4 Generator & Basic PDF Text Extractor
// ---------------------------------------------------------------------------
function buildSimplePdf(streamLines: string[]): Buffer {
  const streamBuf = Buffer.from(streamLines.join("\n"), "latin1");
  const objects: Buffer[] = [
    Buffer.from("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n", "ascii"),
    Buffer.from("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n", "ascii"),
    Buffer.from(
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj\n",
      "ascii",
    ),
    Buffer.from("4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n", "ascii"),
    Buffer.from("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n", "ascii"),
    Buffer.concat([
      Buffer.from(`6 0 obj << /Length ${streamBuf.length} >> stream\n`, "ascii"),
      streamBuf,
      Buffer.from("\nendstream endobj\n", "ascii"),
    ]),
  ];

  const header = Buffer.from("%PDF-1.4\n", "ascii");
  const parts: Buffer[] = [header];
  const offsets: number[] = [0];
  let cursor = header.length;

  for (const obj of objects) {
    offsets.push(cursor);
    parts.push(obj);
    cursor += obj.length;
  }

  const xrefPos = cursor;
  const xrefLines = [`xref\n0 ${offsets.length}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  xrefLines.push(`trailer << /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  parts.push(Buffer.from(xrefLines.join(""), "ascii"));

  return Buffer.concat(parts);
}

type InvoicePdfData = {
  invoiceId: string;
  orderId?: string;
  customer: string;
  issuedOn: string;
  dueOn: string;
  totalVnd: number;
  demo: boolean;
  items: Array<{ sku: string; product_name: string; qty: number; unit_price_vnd: number; line_total_vnd: number }>;
};

export async function buildInvoicePdfBuffer(invoice: InvoicePdfData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fontFile = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans.ttf");
  const font = await pdf.embedFont(fs.readFileSync(/* turbopackIgnore: true */ fontFile), { subset: true });
  const glyphs = new Set(font.getCharacterSet());
  const red = rgb(0.73, 0.07, 0.12);
  const black = rgb(0.12, 0.15, 0.20);
  const money = (value: number) => value.toLocaleString("vi-VN") + " đ";
  let page = pdf.addPage([595, 842]);
  let y = 782;
  function line(value: string, size = 11, color = black) {
    const text = Array.from(value.normalize("NFC").replace(/[\r\n\t]/g, " "))
      .map((character) => glyphs.has(character.codePointAt(0)!) ? character : "?").join("");
    const maxWidth = 499;
    let part = "";
    const draw = (chunk: string) => {
      if (y < 55) {
        page = pdf.addPage([595, 842]);
        y = 782;
      }
      page.drawText(chunk, { x: 48, y, size, font, color });
      y -= size + 8;
    };
    for (const character of text) {
      if (part && font.widthOfTextAtSize(part + character, size) > maxWidth) {
        draw(part);
        part = "";
      }
      part += character;
    }
    if (part) draw(part);
  }
  pdf.setTitle("Hóa đơn bán hàng " + invoice.invoiceId);
  line("HÓA ĐƠN BÁN HÀNG", 22);
  if (invoice.demo) line("Demo — Chứng từ minh họa", 13, red);
  line("Mã hóa đơn: " + invoice.invoiceId);
  if (invoice.orderId) line("Mã đơn hàng: " + invoice.orderId);
  line("Khách hàng: " + invoice.customer);
  line("Ngày lập: " + invoice.issuedOn + "   |   Hạn thanh toán: " + invoice.dueOn);
  y -= 12;
  line("Chi tiết hàng hóa", 13, red);
  for (const item of invoice.items) {
    line(item.sku + " · " + item.product_name);
    line("Số lượng: " + item.qty + "   |   Đơn giá: " + money(item.unit_price_vnd) + "   |   Thành tiền: " + money(item.line_total_vnd), 10);
  }
  y -= 12;
  line("TỔNG CỘNG: " + money(invoice.totalVnd), 15, red);
  // Keep the document title and embedded ToUnicode map available to PDF readers.
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

export function buildSampleInboundPdfBuffer(): Buffer {
  // Prefer existing fixture PDF on disk if present
  const candidates = [
    path.join(process.cwd(), "fixtures", "ai02", "IN-2026-01.pdf"),
    path.join(process.cwd(), "..", "fixtures", "ai02", "IN-2026-01.pdf"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ p)) return fs.readFileSync(/*turbopackIgnore: true*/ p);
    } catch {
      // fall through
    }
  }

  const lines = [
    "BT /F2 16 Tf 48 770 Td (HOA DON GIA TRI GIA TANG - DAU VAO) Tj ET",
    "0.84 0.10 0.13 RG 1.2 w 48 756 m 547 756 l S 0 0 0 RG",
    "BT /F1 11 Tf 48 728 Td (Supplier: Cong ty TNHH Nong San Tay Nguyen) Tj ET",
    "BT /F1 11 Tf 48 708 Td (Invoice No: IN-2026-01) Tj ET",
    "BT /F1 11 Tf 48 688 Td (Issued: 10/12/2026) Tj ET",
    "BT /F1 11 Tf 48 668 Td (Due: 12/12/2026) Tj ET",
    "BT /F2 11 Tf 48 636 Td (Chi tiet hang hoa:) Tj ET",
    "BT /F1 10 Tf 48 614 Td (COF001 | 50 | 1200000 | 60000000) Tj ET",
    "0.85 0.86 0.88 RG 0.8 w 48 596 m 547 596 l S 0 0 0 RG",
    "BT /F2 13 Tf 48 570 Td (Total: 60.000.000 VND) Tj ET",
    "BT /F1 9 Tf 48 540 Td (Chung tu mau kiem thu OCR Fastpath - CashFlow Guard AI.) Tj ET",
  ];
  return buildSimplePdf(lines);
}

function decodeAscii85(input: string): Buffer | null {
  const cleaned = input.replace(/\s+/g, "").replace(/~>$/, "");
  if (!cleaned) return null;
  const out: number[] = [];
  let i = 0;
  while (i < cleaned.length) {
    if (cleaned[i] === "z") {
      out.push(0, 0, 0, 0);
      i += 1;
      continue;
    }
    const chunk = cleaned.slice(i, i + 5);
    const pad = 5 - chunk.length;
    let acc = 0;
    for (let k = 0; k < 5; k++) {
      const code = k < chunk.length ? chunk.charCodeAt(k) : 117; // 'u'
      if (code < 33 || code > 117) return null;
      acc = acc * 85 + (code - 33);
    }
    const bytes = [(acc >>> 24) & 0xff, (acc >>> 16) & 0xff, (acc >>> 8) & 0xff, acc & 0xff];
    for (let k = 0; k < 4 - pad; k++) out.push(bytes[k]);
    i += chunk.length;
  }
  return Buffer.from(out);
}

function unescapePdfLiteral(raw: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") {
        bytes.push(10);
        i++;
      } else if (next === "r") {
        bytes.push(13);
        i++;
      } else if (next === "t") {
        bytes.push(9);
        i++;
      } else if (next === "(" || next === ")" || next === "\\") {
        bytes.push(next.charCodeAt(0));
        i++;
      } else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)![0];
        bytes.push(parseInt(oct, 8) & 0xff);
        i += oct.length;
      } else {
        bytes.push(next.charCodeAt(0));
        i++;
      }
    } else {
      bytes.push(raw.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export function extractTextFromPdfBuffer(buf: Buffer): string {
  const rawLatin = buf.toString("latin1");
  const decodedStreams: string[] = [];
  const cmap = new Map<number, string>();

  // 1. Decode all streams (raw, FlateDecode, ASCII85+FlateDecode)
  const streamRe = /stream(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)?endstream/g;
  let sm: RegExpExecArray | null;
  while ((sm = streamRe.exec(rawLatin)) !== null) {
    const slice = sm[1];
    let textCandidate = slice;
    let inflated = false;

    try {
      textCandidate = zlib.inflateSync(Buffer.from(slice, "latin1"), { maxOutputLength: MAX_PDF_STREAM_BYTES }).toString("latin1");
      inflated = true;
    } catch {
      // try ASCII85 + FlateDecode (used by ReportLab)
      const a85 = decodeAscii85(slice);
      if (a85) {
        try {
          textCandidate = zlib.inflateSync(a85, { maxOutputLength: MAX_PDF_STREAM_BYTES }).toString("latin1");
          inflated = true;
        } catch {
          textCandidate = a85.toString("latin1");
        }
      }
    }

    // Parse ToUnicode CMap if present
    if (textCandidate.includes("beginbfchar") || textCandidate.includes("beginbfrange")) {
      const bfCharRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let cm: RegExpExecArray | null;
      while ((cm = bfCharRe.exec(textCandidate)) !== null) {
        const src = parseInt(cm[1], 16);
        const dstHex = cm[2];
        let unicode = "";
        for (let k = 0; k < dstHex.length; k += 4) {
          unicode += String.fromCharCode(parseInt(dstHex.slice(k, k + 4), 16));
        }
        if (unicode) cmap.set(src, unicode);
      }
      continue;
    }

    if (inflated || textCandidate.includes("Tj") || textCandidate.includes("TJ")) {
      decodedStreams.push(textCandidate);
    }
  }

  const mapBytes = (b: Buffer): string => {
    if (cmap.size === 0) return b.toString("latin1");
    let out = "";
    for (let i = 0; i < b.length; i++) {
      const code = b[i];
      out += cmap.has(code) ? cmap.get(code)! : String.fromCharCode(code);
    }
    return out;
  };

  const textChunks: string[] = [];
  for (const content of decodedStreams) {
    // Split on BT..ET or extract Tj / TJ in order
    const opRe = /(\((?:[^()\\]|\\.)*\)\s*Tj|\[(?:[^\]\\]|\\.)*\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj)/g;
    let m: RegExpExecArray | null;
    while ((m = opRe.exec(content)) !== null) {
      const token = m[1];
      if (token.endsWith("TJ")) {
        const strRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F]+)>/g;
        let partM: RegExpExecArray | null;
        const lineParts: string[] = [];
        while ((partM = strRe.exec(token)) !== null) {
          if (partM[1] !== undefined) lineParts.push(mapBytes(unescapePdfLiteral(partM[1])));
          else if (partM[2] !== undefined) lineParts.push(mapBytes(Buffer.from(partM[2], "hex")));
        }
        if (lineParts.length) textChunks.push(lineParts.join(""));
      } else if (token.startsWith("<")) {
        const hex = m[2] || "";
        textChunks.push(mapBytes(Buffer.from(hex, "hex")));
      } else {
        const inner = token.slice(1, token.lastIndexOf(")"));
        textChunks.push(mapBytes(unescapePdfLiteral(inner)));
      }
    }
  }

  return textChunks.join("\n").trim();
}
