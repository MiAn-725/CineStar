function selectSeat({
  seatCode,
  bookedSeats = [],
  maintenanceSeats = [],
  selectedSeats = []
}) {
  if (!seatCode) {
    return {
      ok: false,
      selectedSeats: [...selectedSeats],
      reason: 'Mã ghế không hợp lệ'
    };
  }

  if (bookedSeats.includes(seatCode)) {
    return {
      ok: false,
      selectedSeats: [...selectedSeats],
      reason: 'Ghế đã được đặt'
    };
  }

  if (maintenanceSeats.includes(seatCode)) {
    return {
      ok: false,
      selectedSeats: [...selectedSeats],
      reason: 'Ghế đang bảo trì'
    };
  }

  const isSelected = selectedSeats.includes(seatCode);

  const nextSeats = isSelected
    ? selectedSeats.filter(seat => seat !== seatCode)
    : [...selectedSeats, seatCode];

  return {
    ok: true,
    selectedSeats: nextSeats,
    reason: isSelected ? 'Đã bỏ chọn ghế' : 'Đã chọn ghế'
  };
}

function calculateTotal(seats, priceBySeat) {
  if (!Array.isArray(seats)) {
    throw new Error('Danh sách ghế không hợp lệ');
  }

  return seats.reduce((total, seat) => {
    return total + Number(priceBySeat[seat] || 0);
  }, 0);
}

module.exports = {
  selectSeat,
  calculateTotal
};