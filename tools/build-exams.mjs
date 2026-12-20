// Build data/exams.json from an exam routine (.pdf or .xlsx) and, if you have
// it, a seat plan (.pdf, .xlsx or .csv).
// Usage: node tools/build-exams.mjs exam-routine.pdf [seat-plan.csv] ["Title"] [--sample]
import { readFileSync, writeFileSync } from 'node:fs';
import { readXlsx } from '../js/xlsx-reader.js';
import { parseExamGrid, parseExamPdfItems, parseSeatPlan } from '../js/exam-parser.js';
import { pdfItems } from './pdf-lines.mjs';
import { parseSeatPlanPdfItems } from '../js/pdf-routine.js';

const args = process.argv.slice(2);
const sample = args.includes('--sample');
const [routine, seatFile, title = 'Exam routine'] = args.filter(a => a !== '--sample');
if (!routine) { console.error('Usage: node tools/build-exams.mjs exam-routine.pdf [seat-plan.csv] ["Title"]'); process.exit(1); }

const bytes = path => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const csvSheets = text => [{ name: 'csv', rows: text.split(/\r?\n/).map(l => l.split(',').map(c => c.trim())) }];

const parsed = routine.endsWith('.pdf')
  ? parseExamPdfItems(await pdfItems(bytes(routine)))
  : parseExamGrid(await readXlsx(bytes(routine)));
let seats = [];
if (seatFile) {
  seats = seatFile.endsWith('.pdf') ? parseSeatPlanPdfItems(await pdfItems(bytes(seatFile)))
    : parseSeatPlan(seatFile.endsWith('.csv') ? csvSheets(readFileSync(seatFile, 'utf8')) : await readXlsx(bytes(seatFile)));
}
const data = { meta: { title, updated: new Date().toISOString().slice(0, 10), sample }, ...parsed, seats };
writeFileSync(new URL('../data/exams.json', import.meta.url), JSON.stringify(data));
console.log(`Saved ${parsed.exams.length} exams and ${seats.length} seat plan rows.`);
