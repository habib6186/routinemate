// Turn a class routine PDF into spreadsheet-like rows, so parser.js can read it.
// Text items on the same height become one row; the time-slot header line
// decides which column each item falls into.
import { parseTimeRange, findDay } from '../js/parser.js';

export function pdfItemsToSheets(items) {
  const sheets = [];
  for (const p of [...new Set(items.map(i => i.page))]) {
    const lines = [];
    for (const it of items.filter(i => i.page === p).sort((a, b) => a.y - b.y || a.x - b.x)) {
      const line = lines.find(l => Math.abs(l.y - it.y) < 3);
      if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    let starts = null;
    const rows = [];
    for (const line of lines) {
      const its = line.items.sort((a, b) => a.x - b.x);
      const times = its.filter(i => parseTimeRange(i.text));
      if (times.length >= 2) {
        starts = times.map(t => t.x - 5);
        rows.push(['Room', ...times.map(t => t.text)]);
        continue;
      }
      if (!starts) { rows.push(its.map(i => i.text)); continue; }
      const row = Array(starts.length + 1).fill('');
      for (const it of its) {
        let k = 0;
        while (k < starts.length && it.x >= starts[k]) k++;
        row[k] = (row[k] + ' ' + it.text).trim();
      }
      // a day name sitting alone on the left belongs to its own row
      if (findDay(row[0]) && row.slice(1).every(c => !c)) { rows.push([row[0]]); continue; }
      rows.push(row);
    }
    sheets.push({ name: `Page ${p}`, rows });
  }
  return sheets;
}
