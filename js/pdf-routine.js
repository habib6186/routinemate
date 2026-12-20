// pdf-routine.js
// Reads the DIU class routine PDF and the exam seat plan PDF from positioned
// text ({ page, x, y, text }, see tools/pdf-lines.mjs).
//
// Class routine PDF, per day (a day can run over several pages):
//
//                                    SATURDAY
//        08:30-10:00                 10:00-11:30              ...
//   Room   Course      Teacher   Room   Course      Teacher   ...
//   KT-208 PHY101(72_B) MAK      KT-208 CSE431(65_D) MSS      ...
//
// The room is printed again in every time slot, so each room name is the
// anchor of one cell. Course and teacher text belongs to the nearest room
// to its left. Long sections wrap onto the next line ("CSE113(RE_C(3" / "C))").

import { DAYS, parseTimeRange } from './parser.js';

const ROOM = /^[A-Z]{1,4}\d?-\d{2,4}(\([A-Z]\))?$/;
const COURSE_START = /^([A-Z]{2,4})(\d{3})\s*\(\s*([A-Z0-9_]+)/;
const TEACHER = /^[A-Z][A-Z0-9+\-_]{1,7}$/;
const WRAP_PIECE = /^\(?\d*C\.?\)+$/;   // "C))", "3C))", "2C)", "(3C.))"

function findDayTitle(text) {
  const t = text.trim().toLowerCase();
  return DAYS.find(d => d.toLowerCase() === t) || null;
}

// Average x of each slot column, from rows that have a room in every slot.
function columnStarts(roomItems, slotCount) {
  const rows = [];
  for (const it of [...roomItems].sort((a, b) => a.y - b.y)) {
    const row = rows.find(r => Math.abs(r.y - it.y) < 4);
    if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  const full = rows.filter(r => r.items.length === slotCount);
  if (!full.length) return null;
  return Array.from({ length: slotCount }, (_, k) =>
    full.reduce((sum, r) => sum + r.items.sort((a, b) => a.x - b.x)[k].x, 0) / full.length);
}

export function parseClassRoutinePdfItems(items) {
  let slots = [];
  let day = null;
  const entries = [];
  const rooms = new Set();

  for (const p of [...new Set(items.map(i => i.page))].sort((a, b) => a - b)) {
    const its = items.filter(i => i.page === p);
    const title = its.map(i => findDayTitle(i.text)).find(Boolean);
    if (title) day = title;

    const times = its.filter(i => parseTimeRange(i.text) && i.text.length < 16).sort((a, b) => a.x - b.x);
    if (times.length >= 2) slots = times.map(t => parseTimeRange(t.text));
    if (!slots.length || !day) continue;

    const roomItems = its.filter(i => ROOM.test(i.text));
    const cols = columnStarts(roomItems, slots.length);
    if (!cols) continue;
    const slotOf = x => cols.reduce((best, c, k) => (c <= x + 8 ? k : best), 0);

    // one cell per room item
    const cells = roomItems.map(r => ({ room: r.text, x: r.x, y: r.y, slot: slotOf(r.x), parts: [] }));
    cells.forEach(c => rooms.add(c.room));
    for (const it of its) {
      if (ROOM.test(it.text) || parseTimeRange(it.text) || findDayTitle(it.text)) continue;
      const k = slotOf(it.x);
      let best = null;
      for (const c of cells) {
        if (c.slot !== k || it.x < c.x) continue;
        if (!best || Math.abs(c.y - it.y) < Math.abs(best.y - it.y)) best = c;
      }
      if (best && Math.abs(best.y - it.y) <= 30) best.parts.push(it);
    }

    for (const c of cells) {
      const parts = c.parts.sort((a, b) => a.y - b.y || a.x - b.x);
      const courseItem = parts.find(i => COURSE_START.test(i.text.replace(/\s+/g, '')));
      if (!courseItem) continue;
      const m = courseItem.text.replace(/\s+/g, '').match(COURSE_START);
      const teacher = parts.find(i => i !== courseItem && TEACHER.test(i.text) && !WRAP_PIECE.test(i.text));
      const slot = slots[c.slot];
      entries.push({
        day, start: slot.start, end: slot.end, room: c.room,
        course: m[1] + m[2], section: m[3], teacher: teacher ? teacher.text : '',
      });
    }
  }
  return {
    slots,
    rooms: [...rooms].sort(),
    entries,
    teachers: {},
  };
}

// ---------- exam seat plan PDF ----------
// Each page: "Date: 17-12-2026", "Slot: A (09:00 AM - 11:00 AM)", then a table
//   Course Code | Course Title | Tech. Int. | Section | Room No | Seat(s) | Total
// where a section's rooms are listed on the rows below it.

const SEAT_HEADERS = { course: /^course\s*code$/i, title: /^course\s*title$/i, teacher: /^tech|teacher|initial/i, section: /^section$/i, room: /^room/i, seats: /^seat/i, total: /^total$/i };

export function parseSeatPlanPdfItems(items) {
  const seats = [];
  for (const p of [...new Set(items.map(i => i.page))].sort((a, b) => a - b)) {
    const its = items.filter(i => i.page === p);
    const all = its.map(i => i.text).join(' ');
    const dm = all.match(/date\s*:\s*(\d{1,2})[\-\/.](\d{1,2})[\-\/.](\d{4})/i);
    const sm = all.match(/slot\s*:\s*([A-H])/i);
    if (!dm) continue;
    const date = `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
    const slot = sm ? sm[1].toUpperCase() : '';

    const heads = {};
    let headY = null;
    for (const it of its) {
      for (const [k, re] of Object.entries(SEAT_HEADERS)) {
        if (!(k in heads) && re.test(it.text.trim())) { heads[k] = it.x; headY ??= it.y; }
      }
    }
    if (heads.room === undefined || heads.section === undefined) continue;
    const colOf = x => Object.entries(heads).reduce((a, b) => (Math.abs(b[1] - x) < Math.abs(a[1] - x) ? b : a))[0];

    const lines = [];
    for (const it of its.filter(i => i.y > headY + 6).sort((a, b) => a.y - b.y || a.x - b.x)) {
      const line = lines.find(l => Math.abs(l.y - it.y) < 4);
      if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    let course = '', section = '', teacher = '';
    for (const line of lines) {
      const cell = {};
      for (const it of line.items) cell[colOf(it.x)] = ((cell[colOf(it.x)] || '') + ' ' + it.text).trim();
      // the left "Department of CSE" column sits next to the course code, so search inside the cell
      const code = (cell.course || '').match(/\b[A-Z]{2,4}\d{3}\b/);
      if (code) course = code[0];
      if (cell.section) { section = cell.section.toUpperCase(); teacher = cell.teacher || ''; }
      if (cell.room && course && section) {
        seats.push({
          date, slot, course, section, teacher, room: cell.room.toUpperCase(),
          seats: Number(cell.seats) || null,
          batch: (section.match(/^\d{2,3}/) || [''])[0],
        });
      }
    }
  }
  return seats;
}
