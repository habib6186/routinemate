import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/routine.js';
import { buildIcs } from '../js/ics.js';

const data = {
  slots: [{ start: '08:30', end: '10:00' }, { start: '10:00', end: '11:30' }],
  rooms: ['KT-301', 'KT-302', 'KT-303'],
  entries: [
    { day: 'Sunday', start: '10:00', end: '11:30', room: 'KT-301', course: 'CSE222', section: '65_N', teacher: 'MSH' },
    { day: 'Saturday', start: '08:30', end: '10:00', room: 'KT-302', course: 'CSE221', section: '65_N', teacher: 'ARK' },
    { day: 'Saturday', start: '08:30', end: '10:00', room: 'KT-301', course: 'MAT211', section: '64_A', teacher: 'ARK' },
  ],
};

test('section search is sorted by day and time and accepts 65-N', () => {
  const r = R.classesForSection(data, '65-n');
  assert.deepEqual(r.map(c => c.course), ['CSE221', 'CSE222']);
});

test('teacher, room and course search', () => {
  assert.equal(R.classesForTeacher(data, 'ark').length, 2);
  assert.equal(R.classesForRoom(data, 'kt-301').length, 2);
  assert.equal(R.classesForCourse(data, 'cse 221').length, 1);
});

test('free rooms leave out the busy ones', () => {
  assert.deepEqual(R.freeRooms(data, 'Saturday', '08:30'), ['KT-303']);
  assert.deepEqual(R.freeRooms(data, 'Monday', '08:30'), ['KT-301', 'KT-302', 'KT-303']);
});

test('now and next', () => {
  const sat = new Date(2026, 11, 19, 9, 0); // Saturday 9:00
  const r = R.nowAndNext(R.classesForSection(data, '65_N'), sat);
  assert.equal(r.now.course, 'CSE221');
  assert.equal(r.next, null);
});

test('teacher profile: details, free slots per day', () => {
  const d = { ...data, teachers: { ARK: { initial: 'ARK', name: 'Arif Rahman Khan', office: 'KT-1004' } } };
  const t = R.teacherProfile(d, 'ark');
  assert.equal(t.name, 'Arif Rahman Khan');
  assert.equal(t.office, 'KT-1004');
  assert.deepEqual(t.courses, ['CSE221', 'MAT211']);
  const sat = t.week.find(w => w.day === 'Saturday');
  assert.deepEqual(sat.free.map(s => s.start), ['10:00']);
  assert.equal(t.week.find(w => w.day === 'Monday').free.length, 2);
  assert.deepEqual(R.allTeachers(d).map(x => x.initial), ['ARK', 'MSH']);
});

test('pretty time', () => {
  assert.equal(R.prettyTime('13:00'), '1:00 PM');
  assert.equal(R.prettyTime('08:30'), '8:30 AM');
});

test('calendar file has one weekly event per class', () => {
  const ics = buildIcs(R.classesForSection(data, '65_N'), { from: new Date(2026, 11, 20) });
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /DTSTART;TZID=Asia\/Dhaka:20261226T083000/); // next Saturday
  assert.match(ics, /RRULE:FREQ=WEEKLY;COUNT=16/);
});
