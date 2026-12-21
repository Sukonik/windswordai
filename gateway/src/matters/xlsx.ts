// Minimal .xlsx writer (no dependencies): an OOXML workbook in a store-only zip. Strings are written as
// inline text, so nothing is ever interpreted as a formula. Enough for Clio-style tabular imports.
import { crc32 } from "node:zlib";
export interface Table { name: string; rows: (string | number | boolean | null)[][] }

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const col = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const sheetName = (n: string) => esc(n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet");

function sheetXml(rows: Table["rows"]) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === null || v === "") return "";
    const ref = `${col(ci)}${ri + 1}`;
    return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
  }).join("")}</row>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name); const crc = crc32(f.data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(0x21, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, f.data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(0x21, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(f.data.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + f.data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

export function toXlsx(tables: Table[]): Buffer {
  const T = "http://schemas.openxmlformats.org/";
  const files = [
    { name: "[Content_Types].xml", x: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${T}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` },
    { name: "_rels/.rels", x: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${T}package/2006/relationships"><Relationship Id="rId1" Type="${T}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", x: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${T}spreadsheetml/2006/main" xmlns:r="${T}officeDocument/2006/relationships"><sheets>${tables.map((t, i) => `<sheet name="${sheetName(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", x: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${T}package/2006/relationships">${tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${T}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>` },
    ...tables.map((t, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, x: sheetXml(t.rows) })),
  ];
  return zip(files.map((f) => ({ name: f.name, data: Buffer.from(f.x) })));
}
