import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoutine } from '../js/parser.js';
import { parseLtsRoutinePdfItems } from '../js/pdf-routine.js';
import { parseListExamPdfItems, examsForSection } from '../js/exam-parser.js';
import { classesForSection, classesForCourse } from '../js/routine.js';

test('SWE-style sheet: day name repeated across the row, course-batch-section cells', () => {
  const sheets = [{ name: 'Student Version', rows: [
    ['', '08:30-10:00', '08:30-10:00', '10:00-11:30', '10:00-11:30'],
    ['Class', 'Course', 'Teacher', 'Course', 'Teacher'],
    ['Saturday', 'Saturday', 'Saturday', 'Saturday', 'Saturday'],
    ['101A', 'SE441-40-E', 'ST', 'DS421-41-DSC', 'FH'],
    ['1415A', 'SE221-UC-A', 'SKS', '', ''],
  ] }];
  const r = parseRoutine(sheets);
  assert.deepEqual(r.entries.map(e => [e.day, e.start, e.room, e.course, e.section, e.teacher]), [
    ['Saturday', '08:30', '101A', 'SE441', '40_E', 'ST'],
    ['Saturday', '10:00', '101A', 'DS421', '41_DSC', 'FH'],
    ['Saturday', '08:30', '1415A', 'SE221', 'UC_A', 'SKS']]);
});

test('EEE-style PDF: L-T-S, numeric course code and teacher initial per slot', () => {
  const it = (x, y, text) => ({ page: 1, x, y, text });
  const items = [
    it(405, 112, 'Saturday'),
    it(33, 124, 'Room'), it(83, 124, '8:30-9:30'), it(159, 124, '9:30-10:30'), it(237, 124, '10:30-11:30'),
    it(60, 136, 'L-T-S'), it(86, 136, 'Course'), it(122, 136, 'TI'), it(137, 136, 'L-T-S'), it(164, 136, 'Course'), it(200, 136, 'TI'),
    it(215, 136, 'L-T-S'), it(242, 136, 'Course'), it(279, 136, 'TI'),
    it(36, 148, '301'), it(61, 148, '4-2 D'), it(82, 148, '0713-325 D'), it(119, 148, 'SKS'), it(216, 148, '1-2 B'), it(237, 148, '0713-121 B'), it(276, 148, 'MW'),
    it(36, 160, '302'), it(61, 160, '1-1 B'), it(80, 160, '0231-112 B1'), it(118, 160, 'MNA'),
    it(36, 172, '108'),
  ];
  const r = parseLtsRoutinePdfItems(items);
  assert.deepEqual(r.entries.map(e => [e.day, e.start, e.room, e.course, e.section, e.teacher]), [
    ['Saturday', '08:30', '301', '0713-325', '4-2_D', 'SKS'],
    ['Saturday', '10:30', '301', '0713-121', '1-2_B', 'MW'],
    ['Saturday', '08:30', '302', '0231-112', '1-1_B1', 'MNA']]);
  assert.deepEqual(r.rooms, ['108', '301', '302']);
  assert.equal(classesForSection(r, '1-1 B').length, 1);
  assert.equal(classesForCourse(r, '0713-325').length, 1);
});

test('list-style exam routine: merged date and slot cells', () => {
  const it = (x, y, text) => ({ page: 1, x, y, text });
  const items = [
    it(60, 140, 'Exam Date'), it(390, 140, 'Course Code'), it(493, 140, 'Course Title'), it(599, 140, 'Faculty Initial'),
    it(259, 165, '253 [2-2]'), it(314, 165, 'A, B, C'), it(405, 165, '0713-223'), it(485, 165, 'Energy Conversion II'), it(610, 165, 'NR, RS'), it(704, 165, '364'),
    it(131, 180, '9:00 AM -11:00 AM'), it(225, 182, 'A'),
    it(259, 200, '263 [1-1]'), it(324, 200, 'A, R'), it(405, 200, '0533-111'), it(510, 200, 'Physics'), it(623, 200, 'MMR'), it(704, 200, '262'),
    it(61, 215, '17/12/2026'),
    it(259, 225, '243 [3-2]'), it(324, 225, 'A, B'), it(405, 225, '0713-325'), it(461, 225, 'Measurement'), it(620, 225, 'NH'), it(704, 225, '250'),
    it(130, 230, '11:45 AM -01:45 PM'), it(225, 230, 'B'),
    it(259, 240, '262 [1-2]'), it(319, 240, 'A'), it(405, 240, '0531-121'), it(505, 240, 'Chemistry'), it(613, 240, 'AAA'), it(704, 240, '289'),
  ];
  const r = parseListExamPdfItems(items);
  assert.deepEqual(r.slots, [{ label: 'A', start: '09:00', end: '11:00' }, { label: 'B', start: '11:45', end: '13:45' }]);
  assert.deepEqual(r.exams.map(e => [e.date, e.slot, e.course, e.batch, e.level, e.sections.join('')]), [
    ['2026-12-17', 'A', '0713-223', '253', '2-2', 'ABC'],
    ['2026-12-17', 'A', '0533-111', '263', '1-1', 'AR'],
    ['2026-12-17', 'B', '0713-325', '243', '3-2', 'AB'],
    ['2026-12-17', 'B', '0531-121', '262', '1-2', 'A']]);
  assert.equal(r.exams[0].title, 'Energy Conversion II');
  assert.deepEqual(examsForSection(r.exams, '2-2 B').map(e => e.course), ['0713-223']);
  assert.deepEqual(examsForSection(r.exams, '253_C').map(e => e.course), ['0713-223']);
});
