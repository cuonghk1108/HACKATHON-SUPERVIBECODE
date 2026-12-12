import { test } from "node:test";
import assert from "node:assert/strict";
import { crc16, vietqrPayload } from "./vietqr.ts";

test("crc16 matches the CCITT-FALSE check value", () => assert.equal(crc16("123456789"), "29B1"));

test("payload carries amount, reference and a valid CRC", () => {
  const p = vietqrPayload(20_000_000, "CFG0001", "970436", "0011000000000");
  assert.ok(p.startsWith("000201010212"));
  assert.ok(p.includes("38570010A00000072701270006970436011300110000000000208QRIBFTTA"));
  assert.ok(p.includes("54082000000058"));
  assert.ok(p.includes("62110807CFG0001"));
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
});
