import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRoutine, parseCourseCell, parseTimeRange, findDay } from '../js/parser.js';
import { readXlsx } from '../js/xlsx-reader.js';

test('time ranges become 24-hour times', () => {
  assert.deepEqual(parseTimeRange('08:30-10:00'), { start: '08:30', end: '10:00' });
  assert.deepEqual(parseTimeRange('11:30 - 01:00'), { start: '11:30', end: '13:00' });
  assert.deepEqual(parseTimeRange('1.00-2.30 PM'), { start: '13:00', end: '14:30' });
  assert.equal(parseTimeRange('Room'), null);
});

test('course cells in different writing styles', () => {
  assert.deepEqual(parseCourseCell('CSE221(65_N)'), { course: 'CSE221', section: '65_N', teacher: '' });
  assert.deepEqual(parseCourseCell('CSE 221 (65-N)'), { course: 'CSE221', section: '65_N', teacher: '' });
  assert.deepEqual(parseCourseCell('CSE221(65_N) ARK'), { course: 'CSE221', section: '65_N', teacher: 'ARK' });
  assert.deepEqual(parseCourseCell('cse453 66_K'), { course: 'CSE453', section: '66_K', teacher: '' });
  assert.equal(parseCourseCell('Teacher'), null);
});

test('day names', () => {
  assert.equal(findDay('SATURDAY'), 'Saturday');
  assert.equal(findDay('Sun'), 'Sunday');
  assert.equal(findDay('KT-201'), null);
});

test('layout: day in a left column, course and teacher in one cell', () => {
  const sheets = [{ name: 'Sheet1', rows: [
    ['Day', 'Room', '08:30-10:00', '10:00-11:30'],
    ['Sunday', 'KT-301', 'CSE221(65_N) ARK', ''],
    ['', 'KT-302', '', 'MAT211(64_A) TAK'],
    ['Monday', 'KT-301', 'CSE222(65_N) MSH', ''],
  ] }];
  const r = parseRoutine(sheets);
  assert.equal(r.entries.length, 3);
  assert.deepEqual(r.entries[1], { day: 'Sunday', start: '10:00', end: '11:30', room: 'KT-302', course: 'MAT211', section: '64_A', teacher: 'TAK' });
  assert.equal(r.entries[2].day, 'Monday');
  assert.deepEqual(r.rooms, ['KT-301', 'KT-302']);
});

test('sample workbook is read end to end', async () => {
  const b = readFileSync(new URL('../tests/fixtures/sample-routine.xlsx', import.meta.url));
  const sheets = await readXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.equal(sheets.length, 7); // 6 days + teachers' list
  const r = parseRoutine(sheets);
  assert.equal(r.slots.length, 6);
  assert.ok(r.entries.length > 400);
  assert.ok(r.entries.every(e => e.course && e.section && e.teacher && e.room));
  assert.equal(Object.keys(r.teachers).length, 18);
  assert.equal(r.teachers.ARK.office, 'KT-1004');
});
