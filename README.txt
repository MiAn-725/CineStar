CINESTAR - SOURCE CODE ĐÃ BỔ SUNG NGHIỆP VỤ

CẤU TRÚC
- index.html: trang chính
- css/style.css: giao diện và CSS in vé
- js/app.js: chức năng website
- assets/: hình ảnh, logo, mã QR và tài nguyên phim

CHỨC NĂNG BỔ SUNG
1. Giữ ghế khi tạo đơn thanh toán trực tuyến: đơn có trạng thái Chờ thanh toán, giữ ghế tối đa 5 phút; hết hạn/hủy thì giải phóng ghế.
2. Kiểm tra ghế trùng: ghế đã bán, đang được giữ hoặc bảo trì không thể chọn; kiểm tra lại ngay trước khi thanh toán/bán vé. Dữ liệu đồng bộ giữa các tab cùng trình duyệt qua localStorage.
3. Bán vé tại quầy: tài khoản nhân viên vào Cổng quản trị > BÁN VÉ TẠI QUẦY; chọn suất chiếu, ghế, tên khách, mức giảm theo phần trăm hoặc số tiền, lý do giảm giá, phương thức tiền mặt/chuyển khoản/QR; xác nhận để ghi nhận giao dịch và mở vé in.
4. Quản lý phim: Admin vào Cổng quản trị > QUẢN LÝ THÔNG TIN PHIM để thêm/sửa/ẩn phim; có tên, thể loại, thời lượng, nội dung, đường dẫn hình ảnh, trailer, ngày khởi chiếu và trạng thái.
5. Phân quyền: Admin quản lý; nhân viên được dùng nghiệp vụ lịch chiếu/phòng/vé và bán vé; khách hàng dùng chức năng đặt vé.
6. Sao lưu: dữ liệu được lưu tự động tối đa 7 bản sao theo ngày trong localStorage khi mở/lưu ứng dụng. Admin có thể tải JSON và khôi phục JSON trong trang quản trị.

TÀI KHOẢN DEMO ĐANG CÓ TRONG SOURCE
- Admin: admin1@cinestar.vn / admin123
- Nhân viên: nhanvien@cinestar.vn / staff123
- Khách hàng: nana0602@gmail.com / 123456

CÁCH CHẠY
1. Giải nén toàn bộ thư mục.
2. Mở thư mục CineStar_fix_anh bằng VS Code.
3. Chạy index.html bằng Live Server.
4. Không tách thư mục assets khỏi thư mục gốc.

LƯU Ý KỸ THUẬT QUAN TRỌNG
Đây vẫn là bản front-end demo dùng localStorage, chưa có máy chủ/API và cơ sở dữ liệu dùng chung. Token đăng nhập hiện chỉ mô phỏng cấu trúc JWT ở trình duyệt (không có chữ ký bí mật); RBAC phía giao diện chỉ phục vụ demo, không thể thay thế xác thực/phân quyền bảo mật ở backend. Cơ chế giữ ghế giữa nhiều máy/người dùng cần backend và thao tác khóa/transaction ở cơ sở dữ liệu để bảo đảm tuyệt đối không trùng ghế. Thanh toán online hiện là mô phỏng, chưa kết nối cổng thanh toán thật. Sao lưu định kỳ trên trình duyệt không thay thế sao lưu máy chủ.


=== DONG BO GHE SQL SERVER ===
Xem README_SQL_SERVER.md de cai dat Backend Node.js va SQL Server.
Khong mo index.html truc tiep; hay chay npm install, npm start va truy cap http://localhost:3000.
