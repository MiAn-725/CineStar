const test = require('node:test');
const assert = require('node:assert/strict');

const {
  selectSeat,
  calculateTotal
} = require('../js/seatRules.cjs');

test('UT-SEAT-01: chọn ghế còn trống', () => {
  const result = selectSeat({
    seatCode: 'A18',
    bookedSeats: [],
    maintenanceSeats: [],
    selectedSeats: []
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.selectedSeats, ['A18']);
});

test('UT-SEAT-02: không cho chọn ghế đã đặt', () => {
  const result = selectSeat({
    seatCode: 'A18',
    bookedSeats: ['A18'],
    maintenanceSeats: [],
    selectedSeats: []
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.selectedSeats, []);
  assert.equal(result.reason, 'Ghế đã được đặt');
});

test('UT-SEAT-03: không cho chọn ghế bảo trì', () => {
  const result = selectSeat({
    seatCode: 'B10',
    bookedSeats: [],
    maintenanceSeats: ['B10'],
    selectedSeats: []
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'Ghế đang bảo trì');
});

test('UT-SEAT-04: bấm lại ghế đang chọn thì bỏ chọn', () => {
  const result = selectSeat({
    seatCode: 'A18',
    bookedSeats: [],
    maintenanceSeats: [],
    selectedSeats: ['A18']
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.selectedSeats, []);
});

test('UT-SEAT-05: chọn nhiều ghế', () => {
  const first = selectSeat({
    seatCode: 'A18',
    selectedSeats: []
  });

  const second = selectSeat({
    seatCode: 'A19',
    selectedSeats: first.selectedSeats
  });

  assert.deepEqual(second.selectedSeats, ['A18', 'A19']);
});

test('UT-SEAT-06: tính tổng tiền các ghế', () => {
  const total = calculateTotal(
    ['A18', 'B10', 'L05'],
    {
      A18: 55000,
      B10: 55000,
      L05: 80000
    }
  );

  assert.equal(total, 190000);
});