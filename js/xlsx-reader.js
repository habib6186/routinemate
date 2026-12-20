// xlsx-reader.js
// A tiny .xlsx reader with no libraries.
//
// An .xlsx file is a ZIP archive full of XML files:
//   xl/workbook.xml          -> sheet names
//   xl/_rels/workbook.xml.rels -> which XML file belongs to which sheet
//   xl/sharedStrings.xml     -> every text value, stored once
//   xl/worksheets/sheetN.xml -> the cells of each sheet
//
// Steps: 1) read the ZIP directory, 2) unzip the files we need with the
// browser's built-in DecompressionStream, 3) pull cell values out of the XML.
// The result is a plain 2D array per sheet, with merged cells filled in.

const td = new TextDecoder();

// ---------- 1. ZIP ----------
function readZipEntries(buf) {
  const v = new DataView(buf);
  // The "end of central directory" record sits in the last ~64 KB.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file is not an .xlsx (zip) file.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true); // start of central directory
  const entries = {};
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const compSize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOffset = v.getUint32(p + 42, true);
    const name = td.decode(new Uint8Array(buf, p + 46, nameLen));
    entries[name] = { method, compSize, localOffset };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function unzipEntry(buf, entry) {
  const v = new DataView(buf);
  const o = entry.localOffset;
  const start = o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true);
  const data = new Uint8Array(buf, start, entry.compSize);
  if (entry.method === 0) return td.decode(data); // stored, not compressed
  if (entry.method !== 8) throw new Error('Unsupported zip compression.');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return td.decode(await new Response(stream).arrayBuffer());
}

// ---------- 2. XML helpers (regex is enough for these simple files) ----------
function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&');
}
function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"'));
  return m ? decodeXml(m[1]) : null;
}
function textOf(xml) {
  // Join every <t>...</t> inside (rich text has several pieces).
  let out = '';
  for (const m of xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) out += m[1];
  return decodeXml(out);
}

// "C12" -> { row: 11, col: 2 } (zero based)
export function cellRef(ref) {
  const m = ref.match(/^([A-Z]+)(\d+)$/);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: +m[2] - 1, col: col - 1 };
}

function parseSheet(xml, shared) {
  const grid = [];
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const tag = m[1], inner = m[2] || '';
    const ref = attr(tag, 'r');
    if (!ref) continue;
    const t = attr(tag, 't');
    let value = '';
    if (t === 'inlineStr') value = textOf(inner);
    else {
      const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
      if (!vm) continue;
      value = t === 's' ? (shared[+vm[1]] ?? '') : decodeXml(vm[1]);
    }
    const { row, col } = cellRef(ref);
    (grid[row] ||= [])[col] = String(value).trim();
  }
  // Merged cells: copy the top-left value into the whole area.
  for (const m of xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
    const a = cellRef(m[1]), b = cellRef(m[2]);
    const val = grid[a.row]?.[a.col];
    if (!val) continue;
    for (let r = a.row; r <= b.row; r++)
      for (let c = a.col; c <= b.col; c++) (grid[r] ||= [])[c] ??= val;
  }
  // Fill holes so every row is a real array of strings.
  for (let r = 0; r < grid.length; r++) {
    grid[r] = Array.from(grid[r] || [], x => x ?? '');
  }
  return grid;
}

// ---------- 3. Public function ----------
// Returns [{ name: 'Saturday', rows: [['Room', '08:30-10:00', ...], ...] }, ...]
export async function readXlsx(arrayBuffer) {
  const entries = readZipEntries(arrayBuffer);
  const get = async name => (entries[name] ? unzipEntry(arrayBuffer, entries[name]) : null);

  const sharedXml = await get('xl/sharedStrings.xml');
  const shared = sharedXml ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1])) : [];

  const workbook = await get('xl/workbook.xml');
  const rels = (await get('xl/_rels/workbook.xml.rels')) || '';
  if (!workbook) throw new Error('No workbook found inside this file.');

  const relTarget = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    relTarget[attr(m[0], 'Id')] = attr(m[0], 'Target');
  }

  const sheets = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    let target = relTarget[attr(m[0], 'r:id')] || '';
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    const xml = await get(target);
    if (xml) sheets.push({ name, rows: parseSheet(xml, shared) });
  }
  return sheets;
}
