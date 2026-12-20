import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { examsInText, parseExamGrid, parseExamPdfItems, parseSeatPlan, roomsFor, examsForSection, parseDate, slotTimesFromText } from '../js/exam-parser.js';
import { pdfItems } from '../tools/pdf-lines.mjs';

test('exam entries in a cell, written like the DIU routine', () => {
  const e = examsInText('CSE326 Social and Professional Issues in Computing [730] Batch-65 ENG102:Writing and Comprehension [550] Batch-71');
  assert.equal(e.length, 2);
  assert.deepEqual(e[0], { course: 'CSE326', title: 'Social and Professional Issues in Computing', students: 730, batch: '65', sections: [] });
  assert.equal(e[1].course, 'ENG102');
  assert.deepEqual(examsInText('CSE222: OOP Lab [700] Batch-65_N')[0].sections, ['N']);
  assert.deepEqual(examsInText('CSE222: OOP Lab Batch-65 (A, B)')[0].sections, ['A', 'B']);
});

test('dates and slot times', () => {
  assert.equal(parseDate('19/08/2026 Wednesday'), '2026-08-19');
  assert.deepEqual(slotTimesFromText('Slot A: 9:00 AM to 11:00 AM, Slot C: 3:00 PM to 5:00 PM'),
    { A: { start: '09:00', end: '11:00' }, C: { start: '15:00', end: '17:00' } });
});

test('exam routine as a spreadsheet grid', () => {
  const r = parseExamGrid([{ name: 'Final', rows: [
    ['Date', 'Slot A (09:00-11:00)', 'Slot B (12:00-02:00)'],
    ['05/01/2027', 'CSE221: OOP [780] Batch-65', 'CSE321: Networks [800] Batch-64'],
    ['', 'MAT211: Math [500] Batch-66', ''],
    ['07/01/2027', '', 'CSE331: Compiler [650] Batch-64'],
  ] }]);
  assert.equal(r.exams.length, 4);
  assert.deepEqual(r.exams.map(e => [e.date, e.slot, e.start, e.course]), [
    ['2027-01-05', 'A', '09:00', 'CSE221'], ['2027-01-05', 'A', '09:00', 'MAT211'],
    ['2027-01-05', 'B', '12:00', 'CSE321'], ['2027-01-07', 'B', '12:00', 'CSE331']]);
});

test('exam routine PDF (sample file shaped like the real one)', async () => {
  const items = await pdfItems(readFileSync(new URL('./fixtures/sample-exam-routine.pdf', import.meta.url)));
  const r = parseExamPdfItems(items);
  assert.equal(r.slots.length, 3);
  assert.equal(r.slots[1].start, '12:00');
  assert.equal(r.exams.length, 7);
  const lab = r.exams.find(e => e.course === 'CSE222');
  assert.equal(lab.date, '2027-01-07');
  assert.deepEqual(lab.sections, ['N']);
});

test('seat plan rooms by section and by student ID range', () => {
  const seats = parseSeatPlan([{ name: 's', rows: [
    ['Batch', 'Section', 'Course', 'Room', 'ID From', 'ID To'],
    ['65', '65_N', '', 'KT-805', '', ''],
    ['64', '', 'CSE321', 'AB4-601', '241-15-001', '241-15-200'],
    ['64', '', 'CSE321', 'AB4-602', '241-15-201', '241-15-400'],
  ] }]);
  assert.equal(seats.length, 3);
  const net = { batch: '64', course: 'CSE321', date: '2027-01-05' };
  assert.equal(roomsFor(seats, net, '64_C', '').length, 2);
  assert.deepEqual(roomsFor(seats, net, '64_C', '241-15-250').map(s => s.room), ['AB4-602']);
  assert.deepEqual(roomsFor(seats, { batch: '65', course: 'CSE221' }, '65_N').map(s => s.room), ['KT-805']);
  assert.equal(roomsFor(seats, { batch: '65', course: 'CSE221' }, '65_A').length, 0);
});

test('exams for a section: whole batch plus exams that name the section', () => {
  const list = [
    { batch: '65', course: 'CSE221', sections: [] },
    { batch: '65', course: 'CSE222', sections: ['N'] },
    { batch: '65', course: 'CSE223', sections: ['A'] },
    { batch: '64', course: 'CSE321', sections: [] },
  ];
  assert.deepEqual(examsForSection(list, '65_N').map(e => e.course), ['CSE221', 'CSE222']);
});
