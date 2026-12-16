# CineStar - Đồng bộ ghế bằng SQL Server

## Thành phần
- Frontend: HTML/CSS/JavaScript hiện có.
- Backend: Node.js + Express.
- Database: Microsoft SQL Server.
- API khóa ghế: ghế được giữ 5 phút khi khách vào bước thanh toán; thanh toán thành công thì khóa chuyển thành SOLD.
- SQL Server có khóa duy nhất `(ShowtimeId, SeatCode)`, ngăn hai máy cùng bán một ghế trong một suất chiếu.

## 1. Yêu cầu
- Windows 10/11.
- Node.js LTS.
- SQL Server Express/Developer và SQL Server Management Studio (SSMS).
- SQL Server bật TCP/IP và cho phép kết nối TCP (mặc định cổng 1433 nếu cấu hình như vậy).

## 2. Tạo database
1. Mở SSMS và kết nối SQL Server.
2. Mở file `db/schema.sql`.
3. Execute (F5). Script tạo database `CineStarDB` và các bảng cần thiết.

## 3. Tạo tài khoản SQL cho ứng dụng (khuyến nghị)
Có thể dùng SQL Server Authentication. Trong SSMS, tạo Login riêng tên `cinestar_app`, đặt mật khẩu mạnh; trong database `CineStarDB`, cấp quyền `db_datareader` và `db_datawriter`.
Không dùng tài khoản `sa` trong ứng dụng.

## 4. Cấu hình Backend
Mở PowerShell tại thư mục `CineStar_fix_anh`:

```powershell
Copy-Item .env.example .env
notepad .env
```

Điền đúng `DB_USER`, `DB_PASSWORD`, `DB_SERVER`, `DB_PORT`, `DB_DATABASE`.
Nếu SQL Server là instance mặc định trên máy đang chạy Node, thường dùng `DB_SERVER=localhost`. Nếu là máy khác trong mạng LAN, dùng IP máy chủ SQL Server.
Không gửi file `.env` hoặc mật khẩu SQL cho người khác.

Cài thư viện và chạy:

```powershell
npm install
npm start
```

Mở `http://localhost:3000` trên máy chạy Backend.

## 5. Cho máy khác trong cùng mạng LAN truy cập
1. Đảm bảo máy Backend và các máy khác cùng mạng LAN.
2. Cho phép Node.js/port 3000 qua Windows Firewall trên máy Backend.
3. Trên máy Backend chạy `ipconfig` để xem IPv4, ví dụ `192.168.1.20`.
4. Máy khác mở `http://192.168.1.20:3000` (thay bằng IPv4 thật).
5. Tất cả máy phải mở ứng dụng qua địa chỉ Backend này; không mở `index.html` bằng `file://`.

## 6. Kiểm tra
- Mở `http://localhost:3000/api/health`, kết quả mong đợi: `{"ok":true,"database":"CineStarDB"}`.
- Trên máy A, chọn ghế và vào bước thanh toán. Ghế được giữ trên SQL Server.
- Trên máy B, mở cùng suất chiếu. Ghế đang giữ/đã bán sẽ hiển thị không khả dụng (ứng dụng làm mới dữ liệu mỗi 5 giây).
- Xác nhận thanh toán trên máy A. Ghế chuyển thành SOLD và tiếp tục bị khóa.
- Nếu khách không thanh toán, ghế tự được giải phóng sau 5 phút.

## Lưu ý quan trọng
- Luồng thanh toán trong dự án gốc là mô phỏng: nút “Xác nhận thanh toán thành công” không xác thực giao dịch thật với ngân hàng/cổng thanh toán. Backend ở bản này chỉ ghi nhận trạng thái do giao diện gửi lên. Khi triển khai thật, phải xác minh callback/webhook có chữ ký từ cổng thanh toán ở Backend trước khi chuyển vé thành đã thanh toán.
- Bản này tập trung đồng bộ ghế và vé giữa các máy. Đăng nhập/tài khoản và nhiều dữ liệu quản trị khác của dự án vẫn còn lưu ở localStorage, chưa chuyển thành xác thực và lưu trữ tập trung.
- API hiện phù hợp chạy thử trong mạng LAN/làm đồ án. Trước khi đưa lên Internet cần bổ sung đăng nhập Backend, phân quyền server-side, HTTPS, kiểm tra dữ liệu đầu vào và bảo vệ endpoint bootstrap.
- Dữ liệu vé/ghế cũ được nhập bổ sung từ localStorage trên máy đầu tiên mở ứng dụng. Hãy sao lưu dữ liệu trước khi thử nghiệm.
