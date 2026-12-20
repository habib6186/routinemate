// routine.js
// Small, pure functions that answer questions about the routine data.
// They never touch the page, so they are easy to test.

import { DAYS } from './parser.js';

const byTime = (a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.start.localeCompare(b.start);
const norm = s => String(s || '').toUpperCase().replace(/[\s\-]/g, '_');

// "69_I" also matches lab groups "69_I1" and "69_I2".
export function classesForSection(data, section) {
  const s = norm(section);
  return data.entries.filter(e => {
    const es = norm(e.section);
    return es === s || (es.startsWith(s) && /^\d$/.test(es.slice(s.length)));
  }).sort(byTime);
}
export function classesForTeacher(data, initial) {
  const t = norm(initial);
  return data.entries.filter(e => norm(e.teacher) === t).sort(byTime);
}
export function classesForRoom(data, room) {
  const r = norm(room);
  return data.entries.filter(e => norm(e.room) === r).sort(byTime);
}
export function classesForCourse(data, course) {
  const c = norm(course).replace(/_/g, '');
  return data.entries.filter(e => norm(e.course).replace(/_/g, '') === c).sort(byTime);
}

// Rooms with no class on that day and time slot.
export function freeRooms(data, day, start) {
  const used = new Set(data.entries.filter(e => e.day === day && e.start === start).map(e => e.room));
  return data.rooms.filter(r => !used.has(r));
}

// For each teaching day, the time slots where the teacher has no class.
// (Saturday to Thursday; Friday is off.)
export function teacherFreeSlots(data, initial) {
  const classes = classesForTeacher(data, initial);
  return DAYS.slice(0, 6).map(day => ({
    day,
    free: data.slots.filter(s => !classes.some(c => c.day === day && c.start === s.start)),
    busy: classes.filter(c => c.day === day),
  }));
}

// Everything the app knows about one teacher: details from the teachers'
// list (if the file had one) plus their classes.
export function teacherProfile(data, initial) {
  const ini = String(initial || '').toUpperCase().trim();
  const info = data.teachers?.[ini] || { initial: ini };
  const classes = classesForTeacher(data, ini);
  return {
    ...info,
    initial: ini,
    classes,
    courses: [...new Set(classes.map(c => c.course))].sort(),
    sections: [...new Set(classes.map(c => c.section))].sort(),
    week: teacherFreeSlots(data, ini),
  };
}

// All teachers: everyone in the routine plus everyone in the teachers' list.
export function allTeachers(data) {
  // only real initials (the routine also has placeholders like "EEE-1" or "NT-4")
  const set = new Set([...listOf(data, 'teacher'), ...Object.keys(data.teachers || {})].filter(t => /^[A-Z]{2,6}$/.test(t)));
  return [...set].sort().map(ini => ({ initial: ini, name: data.teachers?.[ini]?.name || '' }));
}

// Lists for the search boxes.
export function listOf(data, key) {
  return [...new Set(data.entries.map(e => e[key]).filter(Boolean))].sort();
}

// Group a list of classes by day, in week order.
export function groupByDay(classes) {
  const out = {};
  for (const c of classes) (out[c.day] ||= []).push(c);
  return DAYS.filter(d => out[d]).map(d => ({ day: d, classes: out[d] }));
}

// JS Date -> "Saturday" etc. (getDay(): 0 = Sunday)
export function dayName(date) {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
}
const hhmm = date => String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');

// The class going on right now, and the next one today.
export function nowAndNext(classes, date = new Date()) {
  const today = classes.filter(c => c.day === dayName(date));
  const t = hhmm(date);
  return {
    now: today.find(c => c.start <= t && t < c.end) || null,
    next: today.find(c => c.start > t) || null,
    today,
  };
}

// "13:00" -> "1:00 PM"
export function prettyTime(t) {
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}
