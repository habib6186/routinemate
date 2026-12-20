// Build data/routine.json from a class routine (.xlsx or .pdf), using the same parsers as the app.
// Usage: node tools/build-data.mjs path/to/routine.pdf "Fall 2026 CSE (V5.1)" [--sample]
import { readFileSync, writeFileSync } from 'node:fs';
import { readXlsx } from '../js/xlsx-reader.js';
import { parseRoutine } from '../js/parser.js';
import { parseClassRoutinePdfItems } from '../js/pdf-routine.js';
import { pdfItems } from './pdf-lines.mjs';

const [file, title = 'Class routine', flag] = process.argv.slice(2);
if (!file) { console.error('Usage: node tools/build-data.mjs routine.xlsx "Title"'); process.exit(1); }

const buf = readFileSync(file);
const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const parsed = file.toLowerCase().endsWith('.pdf')
  ? parseClassRoutinePdfItems(await pdfItems(bytes))
  : parseRoutine(await readXlsx(bytes));
const data = {
  meta: { title, updated: new Date().toISOString().slice(0, 10), sample: flag === '--sample' },
  ...parsed,
};
writeFileSync(new URL('../data/routine.json', import.meta.url), JSON.stringify(data));
console.log(`Saved ${parsed.entries.length} classes, ${parsed.rooms.length} rooms, ${parsed.slots.length} time slots.`);
