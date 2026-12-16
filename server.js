require('dotenv').config();
const express = require('express');
const sql = require('mssql');
const path = require('path');

const app = express();
app.use(express.json({ limit: '2mb' }));

const dbConfig = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER || 'localhost',
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_DATABASE || 'CineStarDB',
  options: {
    encrypt: String(process.env.DB_ENCRYPT || 'false') === 'true',
    trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERTIFICATE || 'true') === 'true'
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 }
};

let poolPromise;
function db() {
  if (!poolPromise) poolPromise = sql.connect(dbConfig);
  return poolPromise;
}
function fail(res, error, status = 500) {
  console.error(error);
  return res.status(status).json({ message: error.message || 'Lỗi máy chủ dữ liệu.' });
}
function validateShowtime(st) {
  if (!st || !st.id || !Number.isInteger(Number(st.room))) throw new Error('Thông tin suất chiếu không hợp lệ.');
}
async function upsertShowtime(tx, st) {
  validateShowtime(st);
  await new sql.Request(tx)
    .input('id', sql.NVarChar(50), String(st.id))
    .input('movieId', sql.Int, Number(st.movieId) || null)
    .input('room', sql.Int, Number(st.room))
    .input('date', sql.NVarChar(20), st.date || null)
    .input('time', sql.NVarChar(10), st.startTime || st.time || null)
    .query(`
      IF EXISTS (SELECT 1 FROM dbo.CineStarShowtimes WHERE ShowtimeId=@id)
        UPDATE dbo.CineStarShowtimes SET MovieId=@movieId, RoomNo=@room, ShowDate=@date, StartTime=@time WHERE ShowtimeId=@id;
      ELSE
        INSERT dbo.CineStarShowtimes(ShowtimeId,MovieId,RoomNo,ShowDate,StartTime) VALUES(@id,@movieId,@room,@date,@time);
    `);
}
function cleanExpired(tx) {
  return new sql.Request(tx).query(`
    DELETE FROM dbo.CineStarSeatLocks
    WHERE LockStatus='HELD' AND ExpiresAt <= SYSUTCDATETIME();
    UPDATE dbo.CineStarTickets
    SET TicketStatus=N'Đã hủy', PaymentStatus=N'Hết thời gian giữ ghế'
    WHERE TicketStatus=N'Chờ thanh toán' AND ExpiresAt <= SYSUTCDATETIME();
  `);
}
async function insertTicketAndLocks(tx, order, showtime, status) {
  if (!order || !order.id || !Array.isArray(order.seats) || !order.seats.length) throw new Error('Đơn vé hoặc danh sách ghế không hợp lệ.');
  await upsertShowtime(tx, showtime);
  await new sql.Request(tx)
    .input('ticketId', sql.NVarChar(80), String(order.id))
    .input('showtimeId', sql.NVarChar(50), String(showtime.id))
    .input('seats', sql.NVarChar(sql.MAX), JSON.stringify(order.seats))
    .input('total', sql.Decimal(18,2), Number(order.total) || 0)
    .input('method', sql.NVarChar(50), order.method || null)
    .input('channel', sql.NVarChar(30), order.channel || null)
    .input('customer', sql.NVarChar(200), order.customer || null)
    .input('status', sql.NVarChar(30), status)
    .input('paymentStatus', sql.NVarChar(50), status === 'SOLD' ? 'Thành công' : 'Chưa thanh toán')
    .input('expiresAt', sql.DateTime2, status === 'HELD' ? new Date(Date.now() + 5 * 60 * 1000) : null)
    .query(`
      INSERT dbo.CineStarTickets(TicketId,ShowtimeId,SeatsJson,Total,PaymentMethod,Channel,CustomerName,TicketStatus,PaymentStatus,ExpiresAt,PaidAt)
      VALUES(@ticketId,@showtimeId,@seats,@total,@method,@channel,@customer,
        CASE WHEN @status='SOLD' THEN N'Đã thanh toán' ELSE N'Chờ thanh toán' END,
        @paymentStatus,@expiresAt,CASE WHEN @status='SOLD' THEN SYSUTCDATETIME() ELSE NULL END);
    `);
  for (const seat of order.seats) {
    await new sql.Request(tx)
      .input('showtimeId', sql.NVarChar(50), String(showtime.id))
      .input('seat', sql.NVarChar(10), String(seat))
      .input('ticketId', sql.NVarChar(80), String(order.id))
      .input('status', sql.NVarChar(10), status)
      .input('expiresAt', sql.DateTime2, status === 'HELD' ? new Date(Date.now() + 5 * 60 * 1000) : null)
      .query(`INSERT dbo.CineStarSeatLocks(ShowtimeId,SeatCode,TicketId,LockStatus,ExpiresAt) VALUES(@showtimeId,@seat,@ticketId,@status,@expiresAt);`);
  }
}

app.get('/api/health', async (_req, res) => {
  try { await db(); res.json({ ok: true, database: dbConfig.database }); }
  catch (e) { fail(res, e); }
});

app.get('/api/seats', async (_req, res) => {
  try {
    const pool = await db();
    await pool.request().query(`DELETE FROM dbo.CineStarSeatLocks WHERE LockStatus='HELD' AND ExpiresAt <= SYSUTCDATETIME();`);
    const result = await pool.request().query(`
      SELECT ShowtimeId AS showtimeId, SeatCode AS seatCode, LockStatus AS status
      FROM dbo.CineStarSeatLocks
      WHERE LockStatus='SOLD' OR (LockStatus='HELD' AND ExpiresAt > SYSUTCDATETIME());
    `);
    res.json({ seats: result.recordset });
  } catch (e) { fail(res, e); }
});

app.post('/api/bootstrap', async (req, res) => {
  const tx = new sql.Transaction(await db());
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const shows = Array.isArray(req.body.showtimes) ? req.body.showtimes : [];
    for (const st of shows) await upsertShowtime(tx, st);
    // Import paid legacy tickets from this browser so old booked seats are not lost.
    const legacyTickets = Array.isArray(req.body.tickets) ? req.body.tickets : [];
    for (const ticket of legacyTickets) {
      if (!ticket || !ticket.showtimeId || !Array.isArray(ticket.seats) || !ticket.seats.length) continue;
      if (!['Đã thanh toán', 'Đã Check-in'].includes(ticket.status)) continue;
      const st = shows.find(x => String(x.id) === String(ticket.showtimeId));
      if (!st) continue;
      const existingTicket = await new sql.Request(tx).input('id', sql.NVarChar(80), String(ticket.id))
        .query('SELECT 1 AS found FROM dbo.CineStarTickets WHERE TicketId=@id;');
      if (!existingTicket.recordset.length) {
        await new sql.Request(tx)
          .input('id', sql.NVarChar(80), String(ticket.id).slice(0,80))
          .input('sid', sql.NVarChar(50), String(ticket.showtimeId))
          .input('seats', sql.NVarChar(sql.MAX), JSON.stringify(ticket.seats))
          .input('total', sql.Decimal(18,2), Number(ticket.total) || 0)
          .input('method', sql.NVarChar(50), ticket.method || null)
          .input('channel', sql.NVarChar(30), ticket.channel || null)
          .input('customer', sql.NVarChar(200), ticket.customer || null)
          .query(`INSERT dbo.CineStarTickets(TicketId,ShowtimeId,SeatsJson,Total,PaymentMethod,Channel,CustomerName,TicketStatus,PaymentStatus,PaidAt)
                  VALUES(@id,@sid,@seats,@total,@method,@channel,@customer,N'Đã thanh toán',N'Dữ liệu chuyển từ trình duyệt',SYSUTCDATETIME());`);
      }
      for (const seat of ticket.seats) {
        const locked = await new sql.Request(tx).input('sid', sql.NVarChar(50), String(ticket.showtimeId))
          .input('seat', sql.NVarChar(10), String(seat))
          .query('SELECT 1 AS found FROM dbo.CineStarSeatLocks WITH (UPDLOCK,HOLDLOCK) WHERE ShowtimeId=@sid AND SeatCode=@seat;');
        if (!locked.recordset.length) {
          await new sql.Request(tx).input('sid', sql.NVarChar(50), String(ticket.showtimeId))
            .input('seat', sql.NVarChar(10), String(seat)).input('id', sql.NVarChar(80), String(ticket.id).slice(0,80))
            .query(`INSERT dbo.CineStarSeatLocks(ShowtimeId,SeatCode,TicketId,LockStatus) VALUES(@sid,@seat,@id,'SOLD');`);
        }
      }
    }
    // Import only as additive legacy data. Existing SQL seat locks are never deleted.
    const bookedMap = req.body.bookedSeatsByShowtime || {};
    for (const [showtimeId, seats] of Object.entries(bookedMap)) {
      if (!Array.isArray(seats)) continue;
      const st = shows.find(x => String(x.id) === String(showtimeId));
      if (!st) continue;
      for (const seat of seats) {
        const legacyId = `LEGACY-${showtimeId}-${seat}`.slice(0, 80);
        const exists = await new sql.Request(tx)
          .input('showtimeId', sql.NVarChar(50), String(showtimeId))
          .input('seat', sql.NVarChar(10), String(seat))
          .query(`SELECT 1 AS found FROM dbo.CineStarSeatLocks WITH (UPDLOCK,HOLDLOCK) WHERE ShowtimeId=@showtimeId AND SeatCode=@seat;`);
        if (!exists.recordset.length) {
          const ticketExists = await new sql.Request(tx).input('id', sql.NVarChar(80), legacyId)
            .query('SELECT 1 AS found FROM dbo.CineStarTickets WHERE TicketId=@id;');
          if (!ticketExists.recordset.length) {
            await new sql.Request(tx)
              .input('id', sql.NVarChar(80), legacyId).input('sid', sql.NVarChar(50), String(showtimeId))
              .query(`INSERT dbo.CineStarTickets(TicketId,ShowtimeId,SeatsJson,Total,TicketStatus,PaymentStatus,PaidAt)
                      VALUES(@id,@sid,N'[]',0,N'Đã thanh toán',N'Dữ liệu cũ',SYSUTCDATETIME());`);
          }
          await new sql.Request(tx)
            .input('sid', sql.NVarChar(50), String(showtimeId)).input('seat', sql.NVarChar(10), String(seat))
            .input('id', sql.NVarChar(80), legacyId)
            .query(`INSERT dbo.CineStarSeatLocks(ShowtimeId,SeatCode,TicketId,LockStatus) VALUES(@sid,@seat,@id,'SOLD');`);
        }
      }
    }
    await tx.commit();
    res.json({ ok: true });
  } catch (e) {
    try { await tx.rollback(); } catch {}
    fail(res, e, 400);
  }
});

app.post('/api/reservations', async (req, res) => {
  const tx = new sql.Transaction(await db());
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await cleanExpired(tx);
    await insertTicketAndLocks(tx, req.body.order, req.body.showtime, 'HELD');
    await tx.commit();
    res.status(201).json({ ok: true, expiresInSeconds: 300 });
  } catch (e) {
    try { await tx.rollback(); } catch {}
    const duplicate = e.number === 2627 || e.number === 2601;
    fail(res, duplicate ? new Error('Một hoặc nhiều ghế vừa được người khác giữ/đặt. Vui lòng chọn ghế khác.') : e, duplicate ? 409 : 400);
  }
});

app.post('/api/reservations/:id/pay', async (req, res) => {
  const tx = new sql.Transaction(await db());
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const ticketId = req.params.id;
    const found = await new sql.Request(tx).input('id', sql.NVarChar(80), ticketId)
      .query(`SELECT ShowtimeId FROM dbo.CineStarTickets WITH (UPDLOCK,HOLDLOCK) WHERE TicketId=@id AND TicketStatus=N'Chờ thanh toán' AND ExpiresAt > SYSUTCDATETIME();`);
    if (!found.recordset.length) throw new Error('Đơn giữ ghế đã hết hạn hoặc không tồn tại. Vui lòng đặt lại.');
    await new sql.Request(tx)
      .input('id', sql.NVarChar(80), ticketId)
      .input('method', sql.NVarChar(50), req.body.method || null)
      .input('total', sql.Decimal(18,2), Number(req.body.total) || 0)
      .query(`UPDATE dbo.CineStarTickets SET TicketStatus=N'Đã thanh toán',PaymentStatus=N'Thành công',PaymentMethod=@method,Total=@total,ExpiresAt=NULL,PaidAt=SYSUTCDATETIME() WHERE TicketId=@id;`);
    await new sql.Request(tx).input('id', sql.NVarChar(80), ticketId)
      .query(`UPDATE dbo.CineStarSeatLocks SET LockStatus='SOLD',ExpiresAt=NULL WHERE TicketId=@id;`);
    await tx.commit();
    res.json({ ok: true });
  } catch (e) {
    try { await tx.rollback(); } catch {}
    fail(res, e, 400);
  }
});

app.post('/api/reservations/:id/cancel', async (req, res) => {
  try {
    const pool = await db();
    await pool.request().input('id', sql.NVarChar(80), req.params.id)
      .query(`DELETE FROM dbo.CineStarSeatLocks WHERE TicketId=@id AND LockStatus='HELD';
              UPDATE dbo.CineStarTickets SET TicketStatus=N'Đã hủy',PaymentStatus=N'Khách hủy' WHERE TicketId=@id AND TicketStatus=N'Chờ thanh toán';`);
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

app.post('/api/counter-sales', async (req, res) => {
  const tx = new sql.Transaction(await db());
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await cleanExpired(tx);
    await insertTicketAndLocks(tx, req.body.order, req.body.showtime, 'SOLD');
    await tx.commit();
    res.status(201).json({ ok: true });
  } catch (e) {
    try { await tx.rollback(); } catch {}
    const duplicate = e.number === 2627 || e.number === 2601;
    fail(res, duplicate ? new Error('Ghế vừa được người khác đặt/bán. Vui lòng tải lại sơ đồ ghế.') : e, duplicate ? 409 : 400);
  }
});

// Chỉ công khai tài nguyên frontend; không public server.js, .env hoặc thư mục db.
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`CineStar đang chạy tại http://localhost:${port}`);
});
