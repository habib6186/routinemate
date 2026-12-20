// exam-parser.js
// Reads an exam routine and a seat plan into simple lists.
//
// Exam routine (what DIU publishes): a grid. One row per date, one column per
// time slot (Slot A, Slot B, ...). Each cell lists exams like
//   "CSE221: Object Oriented Programming [780] Batch-68"
// It may come as a PDF (positioned text, see tools/pdf-lines.mjs) or as a
// spreadsheet (rows of cells). Both are turned into cells keyed by date and
// slot, and the same pattern pulls the exams out of each cell.
//
// Seat plan: a table with a room for each batch / section (and maybe course,
// date or a student ID range).

import { parseTimeRange } from './parser.js';

const DATE = /\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/;
const SLOT_LABEL = /\bslot\s*[-:]?\s*([A-H])\b/i;
const EXAM = /([A-Z]{2,4})\s*-?\s*(\d{3})\s*[:\-]?\s*([^\[\]]*?)\s*(?:\[\s*(\d+)\s*\])?\s*batch\s*[-:]?\s*(\d{2,3})((?:[_\-][A-Z]\b|\s*\(\s*[A-Z](?:\s*[,&]\s*[A-Z])*\s*\))?)/gi;
const EXAM_ONE = new RegExp(EXAM.source, 'i');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// "19/08/2026" -> "2026-08-19"
export function parseDate(text) {
  const m = String(text || '').match(DATE);
  if (!m) return null;
  let [, d, mo, y] = m;
  if (y.length === 2) y = '20' + y;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}
export function dayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return DAYS[new Date(y, m - 1, d).getDay()];
}

// "65_N" or "65-N" or "65" -> "65"
export const batchOf = section => (String(section || '').match(/\d{2,3}/) || [''])[0];

// Pull every exam out of one cell's text.
export function examsInText(text) {
  const out = [];
  const s = String(text || '').replace(/\s+/g, ' ');
  for (const m of s.matchAll(EXAM)) {
    const sections = (m[6] || '').toUpperCase().match(/[A-Z]/g) || [];
    out.push({
      course: (m[1] + m[2]).toUpperCase(),
      title: m[3].replace(/^[:\-\s]+|[:\-\s]+$/g, ''),
      students: m[4] ? +m[4] : null,
      batch: m[5],
      sections, // empty = the whole batch
    });
  }
  return out;
}

// Slot labels with times, often written once in the notice: "Slot A: 9:00 AM to 11:00 AM"
export function slotTimesFromText(text) {
  const times = {};
  const re = /slot\s*[-:]?\s*([A-H])\s*[:\-–(]*\s*(\d{1,2}\s*[:.]\s*\d{2}\s*(?:[ap]\.?m\.?)?\s*(?:-|–|to)\s*\d{1,2}\s*[:.]\s*\d{2})/gi;
  for (const m of String(text || '').matchAll(re)) times[m[1].toUpperCase()] = parseTimeRange(m[2]);
  return times;
}

function slotFromHeader(text, index, known) {
  const label = (String(text).match(SLOT_LABEL) || [])[1]?.toUpperCase() || String.fromCharCode(65 + index);
  const time = parseTimeRange(text) || known[label] || null;
  return { label, start: time?.start || '', end: time?.end || '' };
}

// cells: Map "date|slotIndex" -> text ; slots: [{label,start,end}]
function examsFromCells(cells, slots) {
  const exams = [];
  for (const [key, text] of cells) {
    const [date, k] = key.split('|');
    const slot = slots[+k];
    for (const e of examsInText(text)) {
      exams.push({ date, day: dayOf(date), slot: slot.label, start: slot.start, end: slot.end, ...e });
    }
  }
  return exams.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot));
}

// ---------- spreadsheet grid ----------
// rows: 2D array. A header row has 2+ cells that are slot labels or time ranges.
export function parseExamGrid(sheets, extraText = '') {
  const allText = sheets.flatMap(s => s.rows.flat()).join(' ') + ' ' + extraText;
  const known = slotTimesFromText(allText);
  const cells = new Map();
  let slots = [];
  for (const sheet of sheets) {
    let cols = null;
    let date = null;
    for (const row of sheet.rows) {
      const c = row.map(x => String(x ?? '').trim());
      const headerCols = c.map((t, i) => (SLOT_LABEL.test(t) || (parseTimeRange(t) && !parseDate(t)) ? i : -1)).filter(i => i >= 0);
      // merged header cells repeat the same text: keep the first of each run
      const uniq = headerCols.filter((i, n) => n === 0 || c[i] !== c[headerCols[n - 1]]);
      if (uniq.length >= 2) {
        cols = uniq;
        slots = uniq.map((i, n) => slotFromHeader(c[i], n, known));
        continue;
      }
      if (!cols) continue;
      const d = c.slice(0, cols[0]).map(parseDate).find(Boolean);
      if (d) date = d;
      if (!date) continue;
      cols.forEach((col, k) => {
        const end = k + 1 < cols.length ? cols[k + 1] : c.length;
        const text = c.slice(col, end).filter(Boolean).join(' ');
        if (text) cells.set(`${date}|${k}`, ((cells.get(`${date}|${k}`) || '') + ' ' + text).trim());
      });
    }
  }
  return { slots, exams: examsFromCells(cells, slots) };
}

// ---------- PDF (positioned text) ----------
// The DIU exam routine PDF looks like this, block after block:
//
//        Slot A:            Batch      Slot B:             Batch   ...   <- header row (repeats)
//   09:00 am – 11:00 am               11:45 am – 01:45 pm
//            CSE112                            CSE113
//   17.12.2026  Computer Fundamentals  Batch-73   Programming ...   Batch-72
//            [826]                             [1020]
//
// Each "Batch-NN" is an anchor: the course code, title and [students] around
// it (same block, same slot column, nearest in height) belong to it. A block
// can run onto the next page without a new header; those items join the last
// block of the page before.
//
// items: [{ page, x, y, text }] where y grows downwards on each page.

const HEADER_LABEL = /^slot\s*[-:]?\s*([A-H])\s*:?$/i;
const BATCH_ANCHOR = /batch\s*[-:]?\s*(\d{2,3})((?:[_\-][A-Z]\b|\s*\(\s*[A-Z](?:\s*[,&]\s*[A-Z])*\s*\))?)/i;
const DAY_ONLY = /^\(?\s*(sat|sun|mon|tue|wed|thu|thr|fri)[a-z]*\s*\)?$/i;
const COURSE_CODE = /([A-Z]{2,4})\s*-?\s*(\d{3})/g;

// Split one exam's text into its courses (electives share one batch):
// "CSE437 Computer Vision [509]/ CSE443 Web Computing[150]" -> 2 courses
export function coursesInText(text) {
  const s = String(text || '').replace(/\s+/g, ' ');
  const codes = [...s.matchAll(COURSE_CODE)];
  return codes.map((m, i) => {
    const seg = s.slice(m.index + m[0].length, i + 1 < codes.length ? codes[i + 1].index : s.length);
    const count = seg.match(/\[\s*(\d+)\s*\]/);
    return {
      course: (m[1] + m[2]).toUpperCase(),
      title: seg.replace(/\[\s*\d+\s*\]/g, ' ').replace(/[\/:]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s.,;-]+$/, ''),
      students: count ? +count[1] : null,
    };
  });
}

// Group numbers that sit close together: [235, 241, 462, 469] -> [[235, 241], [462, 469]]
function clusters(values, gap) {
  const out = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && v - last.at(-1) <= gap) last.push(v); else out.push([v]);
  }
  return out;
}

export function parseExamPdfItems(items) {
  const known = slotTimesFromText(items.map(i => i.text).join(' '));
  let slots = [];
  let cols = null;        // right edge of each slot column (its "Batch" column)
  let carry = null;       // last block of the previous page: { date, cells }
  const blocks = [];

  for (const p of [...new Set(items.map(i => i.page))].sort((a, b) => a - b)) {
    const its = items.filter(i => i.page === p);

    // header rows: "Slot A:" labels at about the same height
    const labels = its.filter(i => HEADER_LABEL.test(i.text) || (SLOT_LABEL.test(i.text) && i.text.length < 12));
    const headerYs = clusters(labels.map(l => l.y), 8).map(c => c[0]);
    if (labels.length) {
      const first = labels.filter(l => Math.abs(l.y - headerYs[0]) <= 8).sort((a, b) => a.x - b.x);
      slots = first.map((l, n) => {
        const label = (l.text.match(SLOT_LABEL) || [])[1]?.toUpperCase() || String.fromCharCode(65 + n);
        // the time sits just under its label
        const t = its.filter(i => i.y > l.y && i.y < l.y + 25 && parseTimeRange(i.text))
          .sort((a, b) => Math.abs(a.x - l.x) - Math.abs(b.x - l.x))[0];
        const time = (t && parseTimeRange(t.text)) || known[label] || null;
        return { label, start: time?.start || '', end: time?.end || '' };
      });
    }

    // slot columns, from where the "Batch" words sit on this page
    const batchXs = its.filter(i => /^batch\b/i.test(i.text) || BATCH_ANCHOR.test(i.text)).map(i => i.x);
    const found = clusters(batchXs, 40).map(c => Math.max(...c) + 30);
    if (found.length >= Math.max(2, slots.length)) cols = found.slice(-slots.length || undefined);
    if (!cols || !slots.length) continue;
    const slotOf = x => { const k = cols.findIndex(c => x < c); return k < 0 ? cols.length - 1 : k; };

    // blocks on this page; whatever is above the first header continues `carry`
    const pageBlocks = headerYs.map((y, n) => ({ top: y, bottom: headerYs[n + 1] ?? Infinity, date: null, items: [] }));
    const prefix = { top: -Infinity, bottom: headerYs[0] ?? Infinity, date: carry?.date || null, items: [], carry: true };
    const blockOf = y => (y < prefix.bottom ? prefix : pageBlocks.find(b => y >= b.top && y < b.bottom));

    for (const it of its) {
      const b = blockOf(it.y);
      if (!b) continue;
      const date = parseDate(it.text);
      if (date) { b.date = date; continue; }
      if (labels.includes(it) || DAY_ONLY.test(it.text) || /^batch$/i.test(it.text)) continue;
      if (parseTimeRange(it.text) && it.y < b.top + 25) continue;
      b.items.push(it);
    }
    if (prefix.items.length && (carry || prefix.date)) blocks.push({ ...prefix, slotOf, slots });
    for (const b of pageBlocks) blocks.push({ ...b, slotOf, slots });
    const last = pageBlocks.at(-1) || prefix;
    carry = { date: last.date };
  }

  const exams = [];
  for (const b of blocks) {
    if (!b.date) continue;
    b.slots.forEach((slot, k) => {
      const inSlot = b.items.filter(i => b.slotOf(i.x) === k);
      const anchors = inSlot.filter(i => BATCH_ANCHOR.test(i.text));
      if (!anchors.length) return;
      const groups = new Map(anchors.map(a => [a, []]));
      for (const it of inSlot) {
        if (groups.has(it)) continue;
        const near = anchors.reduce((a, c) => (Math.abs(c.y - it.y) < Math.abs(a.y - it.y) ? c : a));
        // far away text (notes at the bottom of the page) belongs to no exam
        if (Math.abs(near.y - it.y) <= 45) groups.get(near).push(it);
      }
      for (const [a, parts] of groups) {
        const m = a.text.match(BATCH_ANCHOR);
        const rest = a.text.replace(m[0], ' ');
        const text = [...parts, { ...a, text: rest }].sort((x, y) => x.y - y.y || x.x - y.x).map(i => i.text).join(' ');
        const sections = (m[2] || '').toUpperCase().match(/[A-Z]/g) || [];
        for (const c of coursesInText(text)) {
          exams.push({ date: b.date, day: dayOf(b.date), slot: slot.label, start: slot.start, end: slot.end, ...c, batch: m[1], sections });
        }
      }
    });
  }
  exams.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot) || a.course.localeCompare(b.course));
  return { slots, exams };
}

// ---------- seat plan ----------
const SEAT_COLUMNS = {
  room: /room/i,
  section: /section|sec\b/i,
  batch: /batch/i,
  course: /course|code/i,
  date: /date/i,
  idFrom: /(id|roll).*(from|start)|^from$|^start/i,
  idTo: /(id|roll).*(to|end)|^to$|^end/i,
  idRange: /(id|roll)\s*(range|no)|^ids?$/i,
};

export function parseSeatPlan(sheets) {
  const seats = [];
  for (const sheet of sheets) {
    let cols = null;
    for (const row of sheet.rows) {
      const c = row.map(x => String(x ?? '').trim());
      const h = {};
      c.forEach((t, i) => {
        if (t.length > 40) return;
        for (const [key, re] of Object.entries(SEAT_COLUMNS)) if (h[key] === undefined && re.test(t)) { h[key] = i; break; }
      });
      if (h.room !== undefined && (h.section !== undefined || h.batch !== undefined)) { cols = h; continue; }
      if (!cols) continue;
      const get = k => (cols[k] !== undefined ? c[cols[k]] || '' : '');
      const room = get('room').toUpperCase();
      if (!room) continue;
      let idFrom = get('idFrom'), idTo = get('idTo');
      const range = get('idRange').match(/([\d\-]+)\s*(?:-|–|to)\s*([\d\-]+)$/i);
      if (range && !idFrom) { idFrom = range[1]; idTo = range[2]; }
      const sec = get('section').toUpperCase().replace(/[\s\-]/g, '_');
      seats.push({
        room,
        batch: get('batch').match(/\d{2,3}/)?.[0] || batchOf(sec),
        section: /[A-Z]/.test(sec) ? sec : '',
        course: get('course').toUpperCase().replace(/[\s\-:]/g, '').match(/[A-Z]{2,4}\d{3}/)?.[0] || '',
        date: parseDate(get('date')) || '',
        idFrom, idTo,
      });
    }
  }
  return seats;
}

// Student IDs like 232-15-288: compare them as plain numbers.
const idNum = id => Number(String(id || '').replace(/\D/g, '')) || null;

// The rooms that fit one exam for this student.
export function roomsFor(seats, exam, section, studentId) {
  const sec = String(section || '').toUpperCase().replace(/[\s\-]/g, '_');
  const id = idNum(studentId);
  return seats.filter(s =>
    s.batch === exam.batch &&
    (!s.section || s.section === sec) &&
    (!s.course || s.course === exam.course) &&
    (!s.date || s.date === exam.date) &&
    (!id || !s.idFrom || (idNum(s.idFrom) <= id && id <= idNum(s.idTo || s.idFrom))));
}

// The exams for one section: exams of its batch that are for the whole batch or name its letter.
export function examsForSection(exams, section) {
  const batch = batchOf(section);
  const letter = (String(section || '').toUpperCase().match(/\d{2,3}\s*[_\-\s]?\s*([A-Z])/) || [])[1];
  return exams.filter(e => e.batch === batch && (!e.sections?.length || !letter || e.sections.includes(letter)));
}
