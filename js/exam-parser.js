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
  // EEE-style sections name the level and term: "2-2 A"
  const lt = String(section || '').toUpperCase().match(/^\s*([1-5])\s*[-_]\s*([1-3])\s*[_\-\s]?\s*([A-Z])?/);
  if (lt) return exams.filter(e => e.level === `${lt[1]}-${lt[2]}` && (!e.sections?.length || !lt[3] || e.sections.includes(lt[3])));
  const batch = batchOf(section);
  const letter = (String(section || '').toUpperCase().match(/\d{2,3}\s*[_\-\s]?\s*([A-Z])/) || [])[1];
  return exams.filter(e => e.batch === batch && (!e.sections?.length || !letter || e.sections.includes(letter)));
}

// Exam routines written as a list (EEE and others): one row per course with
// columns Exam Date | Time | Slot | Batch [Level-Term] | Section | Course Code |
// Course Title | Faculty Initial | No. of students. The date, time and slot
// cells are merged down the rows they cover, so their text sits in the middle
// of a group of rows. Each label is given the run of rows whose middle is
// closest to it (worked out for dates and slots separately).
function groupRows(rowYs, labelYs) {
  const n = rowYs.length, m = labelYs.length;
  if (!m) return rowYs.map(() => -1);
  if (m >= n) return rowYs.map((y, i) => i);
  const INF = 1e9;
  const cost = (i, j, k) => Math.abs(labelYs[k] - (rowYs[i] + rowYs[j]) / 2); // rows i..j for label k
  const best = Array.from({ length: m + 1 }, () => Array(n + 1).fill(INF));
  const from = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= m; k++) for (let j = k; j <= n; j++) for (let i = k - 1; i < j; i++) {
    const c = best[k - 1][i] + cost(i, j - 1, k - 1);
    if (c < best[k][j]) { best[k][j] = c; from[k][j] = i; }
  }
  const out = Array(n).fill(-1);
  for (let k = m, j = n; k > 0; k--) { const i = from[k][j]; for (let r = i; r < j; r++) out[r] = k - 1; j = i; }
  return out;
}

// Dates are given whole runs of slots (A, B, C), and a date's slots go
// forward in order, so a run never starts again at an earlier slot.
function groupDates(ys, slotOf, slots, dateYs) {
  const units = [];
  ys.forEach((y, r) => {
    const last = units.at(-1);
    if (last && last.slot === slotOf[r]) { last.rows.push(r); last.y1 = y; }
    else units.push({ slot: slotOf[r], letter: slots[slotOf[r]]?.text || '', rows: [r], y0: y, y1: y });
  });
  const g = groupRowsBy(units, dateYs);
  const out = Array(ys.length).fill(-1);
  units.forEach((u, k) => u.rows.forEach(r => { out[r] = g[k]; }));
  return out;
}
function groupRowsBy(units, labelYs) {
  const n = units.length, m = labelYs.length;
  if (!m) return units.map(() => -1);
  const INF = 1e9;
  const ok = (i, j) => { for (let k = i + 1; k <= j; k++) if (units[k].letter && units[k - 1].letter && units[k].letter <= units[k - 1].letter) return false; return true; };
  const cost = (i, j, k) => (ok(i, j) ? Math.abs(labelYs[k] - (units[i].y0 + units[j].y1) / 2) : INF);
  const best = Array.from({ length: m + 1 }, () => Array(n + 1).fill(INF));
  const from = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= m; k++) for (let j = k; j <= n; j++) for (let i = k - 1; i < j; i++) {
    const c = best[k - 1][i] + cost(i, j - 1, k - 1);
    if (c < best[k][j]) { best[k][j] = c; from[k][j] = i; }
  }
  if (best[m][n] >= INF) return groupRows(units.map(u => (u.y0 + u.y1) / 2), labelYs);
  const out = Array(n).fill(-1);
  for (let k = m, j = n; k > 0; k--) { const i = from[k][j]; for (let r = i; r < j; r++) out[r] = k - 1; j = i; }
  return out;
}

const LIST_COURSE = /^\d{4}\s*-\s*\d{3}\+?$|^[A-Z]{2,4}\s*-?\s*\d{3}[A-Z]?\+?$/;

export function parseListExamPdfItems(items) {
  const exams = [];
  const slotTimes = {};
  let lastDate = null;
  for (const p of [...new Set(items.map(i => i.page))].sort((a, b) => a - b)) {
    const page = items.filter(i => i.page === p);
    const head = page.find(i => /^course\s*code$/i.test(i.text));
    const courseX = head ? head.x : null;
    const anchors = page.filter(i => LIST_COURSE.test(i.text) && (courseX === null || Math.abs(i.x - courseX) < 40))
      .sort((a, b) => a.y - b.y);
    if (!anchors.length) continue;
    const left = Math.min(...anchors.map(a => a.x));
    const dates = page.filter(i => parseDate(i.text) && i.x < left).sort((a, b) => a.y - b.y);
    const batchX = Math.min(left - 80, ...page.filter(i => /^\d{2,3}\s*\[/.test(i.text)).map(i => i.x - 5));
    const slots = page.filter(i => /^[A-F]$/.test(i.text) && i.x < batchX).sort((a, b) => a.y - b.y);
    const times = page.filter(i => /\d{1,2}:\d{2}\s*[AP]M?\s*-\s*\d{1,2}:\d{2}/i.test(i.text));
    for (const s of slots) {
      const t = times.reduce((b, i) => (Math.abs(i.y - s.y) < Math.abs((b?.y ?? 1e9) - s.y) ? i : b), null);
      const m = t && t.text.match(/(\d{1,2}):(\d{2})\s*([AP])M?\s*-\s*(\d{1,2}):(\d{2})\s*([AP])?/i);
      if (m && !slotTimes[s.text]) {
        const h = (hh, ap) => String((+hh % 12) + (/p/i.test(ap || '') ? 12 : 0)).padStart(2, '0');
        slotTimes[s.text] = { label: s.text, start: `${h(m[1], m[3])}:${m[2]}`, end: `${h(m[4], m[6] || m[3])}:${m[5]}` };
      }
    }
    const ys = anchors.map(a => a.y);
    const slotOf = groupRows(ys, slots.map(s => s.y));
    const dateOf = groupDates(ys, slotOf, slots, dates.map(d => d.y));
    const titleHead = page.find(i => /^course\s*title$/i.test(i.text));
    const facHead = page.find(i => /^faculty/i.test(i.text));
    anchors.forEach((a, r) => {
      const lo = r ? (ys[r - 1] + a.y) / 2 : a.y - 15, hi = r + 1 < ys.length ? (ys[r + 1] + a.y) / 2 : a.y + 15;
      const near = page.filter(i => i.y > lo && i.y <= hi);
      const onRow = page.filter(i => Math.abs(i.y - a.y) <= 4);
      // the batch and sections may sit a line above or below on a two-course row
      const row = onRow.some(i => /^\d{2,3}\s*\[/.test(i.text)) ? onRow : near.filter(i => !LIST_COURSE.test(i.text) || i === a);
      const batchItem = row.find(i => /^\d{2,3}\s*\[\s*\d\s*-\s*\d\s*\]$/.test(i.text) || /^\d{2,3}$/.test(i.text) && i.x < a.x);
      const bm = batchItem?.text.match(/^(\d{2,3})\s*(?:\[\s*(\d)\s*-\s*(\d)\s*\])?/);
      const secText = row.filter(i => batchItem && i.x > batchItem.x && i.x < a.x).map(i => i.text).join(' ');
      const after = row.filter(i => i.x > a.x).sort((x, y) => x.x - y.x);
      const title = (titleHead && facHead
        ? near.filter(i => i.x > a.x + 30 && i.x < facHead.x - 5).sort((x, y) => x.y - y.y || x.x - y.x)
        : after.filter(i => !/^[A-Z]{2,5}(,\s*[A-Z]{2,5})*$|^\d+(\+\d+)?$/.test(i.text))).map(i => i.text).join(' ').replace(/\s+/g, ' ');
      const teachers = (after.find(i => /^[A-Z]{2,5}([,+]\s*[A-Z]{2,5})*$/.test(i.text))?.text || '').split(/[,+]\s*/).filter(Boolean);
      const students = +((after.find(i => /^\d+(\+\d+)?$/.test(i.text))?.text || '0').split('+').reduce((s, v) => s + +v, 0));
      const date = dateOf[r] >= 0 ? parseDate(dates[dateOf[r]].text) : lastDate;
      if (date) lastDate = date;
      const slot = slotOf[r] >= 0 ? slots[slotOf[r]].text : '';
      const t = slotTimes[slot] || {};
      // "0713-441+" over "0714-451": an elective pair sharing one row
      const prev = exams.at(-1);
      if (!bm && prev && /\+$/.test(anchors[r - 1]?.text || '')) {
        exams.push({ ...prev, course: a.text.replace(/\s+|\+$/g, ''), title: title.replace(/^\/\s*/, '') });
        return;
      }
      exams.push({
        date, day: date ? dayOf(date) : '', slot, start: t.start || '', end: t.end || '',
        course: a.text.replace(/\s+|\+$/g, ''), title: title.replace(/\+\s*$/, ''), students,
        batch: bm?.[1] || '', level: bm?.[2] ? `${bm[2]}-${bm[3]}` : '',
        sections: (secText.toUpperCase().match(/\b[A-Z]\b/g) || []), teachers,
      });
    });

  }
  return { slots: Object.values(slotTimes).sort((a, b) => a.label.localeCompare(b.label)), exams };
}
