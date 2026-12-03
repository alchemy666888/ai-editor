import { describe, expect, it } from "vitest";
import { decodeFile, encodeDocument } from "../../lib/files";

describe("file fidelity", () => {
  it("round-trips UTF-8 BOM with CRLF", () => {
    const original = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("café\r\n雪\r\n")]);
    const decoded = decodeFile(original);
    expect(decoded).toMatchObject({ text: "café\n雪\n", encoding: "UTF-8 BOM", lineEnding: "CRLF" });
    expect(encodeDocument(decoded.text.replace("café", "CAFÉ"), "UTF-8 BOM", "CRLF"))
      .toEqual(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("CAFÉ\r\n雪\r\n")]));
  });

  it("round-trips UTF-8 without BOM with LF", () => {
    const original = new TextEncoder().encode("café\n雪\n");
    const decoded = decodeFile(original);
    expect(decoded).toMatchObject({ text: "café\n雪\n", encoding: "UTF-8", lineEnding: "LF" });
    expect(encodeDocument(decoded.text.replace("café", "CAFÉ"), "UTF-8", "LF"))
      .toEqual(new TextEncoder().encode("CAFÉ\n雪\n"));
  });

  it("flags mixed endings and unsupported encodings before overwrite", () => {
    expect(decodeFile(new TextEncoder().encode("a\r\nb\n"))).toMatchObject({ lineEnding: "Mixed" });
    expect(decodeFile(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toMatchObject({ encoding: "Unsupported" });
  });
});
