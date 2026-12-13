// VietQR (NAPAS 247) payload: EMVCo TLV fields + CRC16-CCITT, scannable by Vietnamese banking apps.
// Demo receiving account by default; set the env vars to a real account to receive real transfers.
export const VIETQR_BIN = process.env.NEXT_PUBLIC_VIETQR_BIN || "970436"; // Vietcombank
export const VIETQR_ACCOUNT = process.env.NEXT_PUBLIC_VIETQR_ACCOUNT || "0011000000000";

const tlv = (id: string, value: string) => id + String(value.length).padStart(2, "0") + value;

/** CRC16-CCITT-FALSE (poly 0x1021, init 0xFFFF), as EMVCo field 63 requires. */
export function crc16(s: string) {
  let crc = 0xffff;
  for (const ch of s) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Dynamic VietQR for a bank transfer; `note` (the payment reference) lands in the transfer content. */
export function vietqrPayload(amountVnd: number, note: string, bin = VIETQR_BIN, account = VIETQR_ACCOUNT) {
  const body =
    tlv("00", "01") +
    tlv("01", "12") +
    tlv("38", tlv("00", "A000000727") + tlv("01", tlv("00", bin) + tlv("01", account)) + tlv("02", "QRIBFTTA")) +
    tlv("53", "704") +
    tlv("54", String(Math.round(amountVnd))) +
    tlv("58", "VN") +
    tlv("62", tlv("08", note.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 25))) +
    "6304";
  return body + crc16(body);
}
