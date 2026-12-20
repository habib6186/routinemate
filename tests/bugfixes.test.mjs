import test from 'node:test';
import assert from 'node:assert/strict';
import { dhakaNow, weekDays, freeRooms, teacherFreeSlots, dayName } from '../js/routine.js';
import { seatsFor } from '../tools/update-from-website.mjs';

test('Dhaka time does not depend on the phone time zone', () => {
  // 23:40 UTC on Sunday is 05:40 on Monday in Dhaka
  const d = dhakaNow(new Date('2026-12-20T23:40:00Z'));
  assert.equal(dayName(d), 'Monday');
  assert.equal(d.getHours(), 5);
  assert.equal(d.getMinutes(), 40);
});

test('Friday shows only when the routine has Friday classes', () => {
  assert.deepEqual(weekDays({ entries: [{ day: 'Monday' }] }), ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday']);
  assert.ok(weekDays({ entries: [{ day: 'Friday' }] }).includes('Friday'));
});

test('a lab running across two slots keeps its room busy in both', () => {
  const data = {
    slots: [{ start: '08:30', end: '10:00' }, { start: '10:00', end: '11:30' }],
    rooms: ['301', '302'],
    entries: [{ day: 'Sunday', start: '08:30', end: '11:30', room: '301', course: 'CSE112', section: '73_A', teacher: 'ABC' }],
  };
  assert.deepEqual(freeRooms(data, 'Sunday', '10:00'), ['302']);
  const sun = teacherFreeSlots(data, 'ABC').find(d => d.day === 'Sunday');
  assert.deepEqual(sun.free, []);
});

test("last semester's seat plan is dropped when a new exam routine comes", () => {
  const seats = [{ date: '2026-08-20', room: '301', section: '65_A' }];
  assert.deepEqual(seatsFor(seats, [{ date: '2026-12-17' }]), []);
  assert.deepEqual(seatsFor(seats, [{ date: '2026-08-20' }]), seats);
});
