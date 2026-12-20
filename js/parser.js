// parser.js
// Turns the cells of a routine spreadsheet into a flat list of classes:
//   { day, start, end, room, course, section, teacher }
//
// It expects the usual master-routine shape:
//   - a day name (sheet name, a title row, or a cell left of the room)
//   - a header row with time slots like "08:30-10:00"
//   - one row per room; under each time slot, the course + section and the
//     teacher initial (in one cell or in two cells side by side)

export const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

const TIME_RANGE = /(\d{1,2})\s*[:.]\s*(\d{2})\s*(?:[ap]\.?m\.?)?\s*(?:-|–|to)\s*(\d{1,2})\s*[:.]\s*(\d{2})/i;
const COURSE = /\b([A-Z]{2,4})\s*-?\s*(\d{3}[A-Z]?)\b/i;
const SECTION = /(\d{2,3})\s*[_\-]?\s*([A-Z]{1,3}\d?)\b/i;
const INITIAL = /^[A-Z]{2,5}$/;
const HEADER_WORD = /^(room|room no\.?|course|course code|teacher|teacher initial|time|day|section)$/i;

export function findDay(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  return DAYS.find(d => t === d.toLowerCase() || t === d.slice(0, 3).toLowerCase() ||
    t.startsWith(d.toLowerCase())) || null;
}

// "01:00" in a class routine means 1 PM. Classes start at 8 AM, so any hour
// below 8 is moved to the afternoon. Returns "HH:MM" in 24-hour time.
function to24(h, m) {
  h = +h;
  if (h < 8) h += 12;
  return String(h).padStart(2, '0') + ':' + m;
}

export function parseTimeRange(text) {
  const m = String(text || '').match(TIME_RANGE);
  if (!m) return null;
  return { start: to24(m[1], m[2]), end: to24(m[3], m[4]) };
}

// "CSE221(65_N)" -> { course: "CSE221", section: "65_N" }
export function parseCourseCell(text) {
  const s = String(text || '').toUpperCase();
  const c = s.match(COURSE);
  if (!c) return null;
  const course = c[1] + c[2];
  const rest = s.slice(0, c.index) + ' ' + s.slice(c.index + c[0].length);
  const sec = rest.match(SECTION);
  // "SE221-UC-A": a course open to all batches, section A
  const uc = !sec && rest.match(/\b(UC)\s*[-_]?\s*([A-Z]\d?)\b/);
  const section = sec ? `${sec[1]}_${sec[2]}` : uc ? `UC_${uc[2]}` : '';
  // A teacher initial may sit in the same cell: "CSE221(65_N) ARK"
  const leftover = rest.replace(sec ? sec[0] : '', ' ').replace(/[()[\],/|]/g, ' ')
    .split(/\s+/).filter(w => INITIAL.test(w) && w !== c[1]);
  return { course, section, teacher: leftover[0] || '' };
}

function isRoom(text) {
  const t = String(text || '').trim();
  return t !== '' && !HEADER_WORD.test(t) && !findDay(t) && !TIME_RANGE.test(t);
}

export function parseRoutine(sheets) {
  const entries = [];
  const slotSet = new Map();
  const roomSet = new Set(); // every room row, even rooms with no class

  for (const sheet of sheets) {
    let day = findDay(sheet.name);
    let slots = null;   // [{ col, start, end }]
    let roomCol = 0;

    for (const row of sheet.rows) {
      const cells = row.map(x => String(x ?? '').trim());
      const timeCols = [];
      cells.forEach((c, i) => {
        const t = parseTimeRange(c);
        // merged header cells repeat the same time, keep the first column only
        if (t && !(timeCols.length && timeCols.at(-1).start === t.start)) timeCols.push({ col: i, ...t });
      });

      // A header row with time slots starts a new block.
      if (timeCols.length >= 2) {
        slots = timeCols;
        const roomHeader = cells.findIndex(c => /^room/i.test(c));
        roomCol = roomHeader >= 0 ? roomHeader : Math.max(0, timeCols[0].col - 1);
        const dayHere = cells.slice(0, timeCols[0].col).map(findDay).find(Boolean);
        if (dayHere) day = dayHere;
        for (const s of slots) slotSet.set(s.start, s);
        continue;
      }

      // A row (or the cell left of the room) that names a day switches day.
      const firstFilled = cells.filter(Boolean);
      // (a merged day cell can repeat the day name across the whole row)
      if (firstFilled.length && findDay(firstFilled[0]) && firstFilled.every(c => findDay(c) === findDay(firstFilled[0]))) { day = findDay(firstFilled[0]); continue; }
      if (slots) {
        const dayLeft = cells.slice(0, roomCol).map(findDay).find(Boolean);
        if (dayLeft) day = dayLeft;
      }
      if (!slots || !day) continue;

      const room = cells[roomCol];
      if (!isRoom(room)) continue;
      roomSet.add(room.toUpperCase());

      slots.forEach((slot, k) => {
        const end = k + 1 < slots.length ? slots[k + 1].col : cells.length;
        const span = cells.slice(slot.col, end).filter(Boolean);
        let info = null, teacher = '';
        for (const c of span) {
          const parsed = parseCourseCell(c);
          if (parsed && !info) info = parsed;
          else if (INITIAL.test(c.toUpperCase())) teacher ||= c.toUpperCase();
        }
        if (!info) return;
        entries.push({
          day, start: slot.start, end: slot.end, room: room.toUpperCase(),
          course: info.course, section: info.section, teacher: teacher || info.teacher,
        });
      });
    }
  }

  const teachers = parseTeachers(sheets);
  const slots = [...slotSet.values()].sort((a, b) => a.start.localeCompare(b.start))
    .map(({ start, end }) => ({ start, end }));
  const rooms = [...roomSet].sort();
  return { slots, rooms, entries, teachers };
}

// Many routine files also carry a teachers' list (initial, name, designation,
// office room, email). Find any header row that has an "initial" column and a
// "name" column, and read the rows under it.
// Returns { ARK: { initial, name, designation, office, email, department }, ... }
const TEACHER_COLUMNS = {
  initial: /initial/i,
  name: /name/i,
  designation: /designation|post|position/i,
  office: /office|room|desk/i,
  email: /e-?mail/i,
  department: /^dept|department/i,
};

export function parseTeachers(sheets) {
  const teachers = {};
  for (const sheet of sheets) {
    let cols = null;
    for (const row of sheet.rows) {
      const cells = row.map(x => String(x ?? '').trim());
      const header = {};
      cells.forEach((c, i) => {
        for (const [key, re] of Object.entries(TEACHER_COLUMNS)) {
          if (header[key] === undefined && c.length < 40 && re.test(c)) { header[key] = i; break; }
        }
      });
      if (header.initial !== undefined && header.name !== undefined) { cols = header; continue; }
      if (!cols) continue;
      const initial = (cells[cols.initial] || '').toUpperCase();
      if (!INITIAL.test(initial)) continue;
      const pick = key => (cols[key] !== undefined ? cells[cols[key]] || '' : '');
      teachers[initial] = {
        initial, name: pick('name'), designation: pick('designation'),
        office: pick('office'), email: pick('email'), department: pick('department'),
      };
    }
  }
  return teachers;
}
