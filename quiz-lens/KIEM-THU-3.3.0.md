# Kiểm thử Quiz Lens 3.3.0

Ngày chạy: 21/11/2026. Phạm vi: mã nguồn quiz-lens trong project hiện tại.

## Kết quả tự động

- npm test: 202 test đạt, 0 lỗi, 0 bỏ qua.
- node --check: đạt với toàn bộ 17 tệp JavaScript runtime.
- Audit runtime: không có lời gọi tạo tab/cửa sổ; không còn code của hai provider bị loại, không có web_accessible_resources.
- Manifest chỉ cấp host_permissions tới Gemini, Claude và miền upload Gemini đã được người dùng đồng ý giữ.
- Ba file provider/test cũ đã chuyển vào Recycle Bin sau khi người dùng xác nhận; không xóa vĩnh viễn.

## Test hồi quy và tích hợp

- Claude upload dùng URL đầy đủ /api/{orgId}/upload, FormData.file, giữ tên/MIME/byte ảnh, không ép Content-Type. HTTP 401/403/404/415/429/500 và lỗi JSON/file_uuid được xử lý; cancellation không tạo hội thoại muộn.
- Lỗi upload chuyển một lần sang Gemini nếu đã cấu hình; lỗi upload gốc vẫn hiện nếu provider dự phòng thành công hoặc cũng thất bại.
- Bộ chọn provider chỉ còn hai lựa chọn; migration giữ preferences và model còn dùng được.
- Cả bốn native command H/A/S/Q được định tuyến; đọc DOM/selection bằng hàm cố định trong ISOLATED world, không nhận mã tùy ý.
- QUESTION/ANSWER/EXPLANATION và JSON cũ đều được đọc; ưu tiên số AI, nội dung rồi DOM. Không có số thì dùng lượt, có reset và sửa nhãn.
- Focus Guard toàn cục, bật/tắt và ngoại lệ trong iframe, phục hồi descriptor/handler. Cài đặt mới không bị phản hồi khởi tạo hoặc trạng thái tương tác cũ ghi đè.
- Các nút/drag/opacity giữ caret; riêng editor sửa số được focus khi người dùng chủ động mở.

## Kiểm thử Chromium trên demo

Chạy work/quiz-lens-smoke-3.3.0.mjs với profile QA mới, tách biệt khỏi tài khoản người dùng:

- Gemini và Claude: kiểm tra OK, chọn model, chụp/cắt ảnh, nhận đáp án, cuộn sau khi chụp, Alt+H giữ đáp án.
- Trường hợp Claude upload HTTP 404: fallback sang Gemini, hiện mã 404 và nguồn dự phòng trên HUD.
- Alt+A/Alt+Q, sửa số câu bằng editor và hiển thị số mới.
- Bộ đọc DOM thật nhận đủ Câu 15, Câu hỏi 15, Bài 15, Question 15, Q15, 15., 15); giữ nguyên HTML của nội dung được đọc.
- Focus Guard có hiệu lực trên trang chính và iframe ngay khi bật, không cần tương tác HUD.
- HUD rộng 240 px, 0 tab phát sinh, 0 pageerror.

## Giới hạn bằng chứng

Tất cả phản hồi mạng provider là dữ liệu tổng hợp. Đầu vào ảnh là screenshot thật và pipeline crop/đọc ảnh thật. Bài chạy headless giả lập biên quyền captureVisibleTab và scripting; chưa tự động hóa thao tác cấp activeTab từ giao diện Chrome. Hàm đọc DOM vẫn được chạy thật trong Chromium trên các fixture, còn định tuyến quyền/target được unit test riêng.

Chỉ bản phản hồi QA của trang demo cho phép iframe cùng origin; file quiz-lens-demo.html giữ nguyên CSP. Không sửa CSP website để extension vượt giới hạn.

Không đọc profile thật, cookie thủ công, tệp bí mật hoặc token của người dùng. Test đạt không xác nhận endpoint nội bộ chấp nhận tài khoản thật, hạn mức dịch vụ hay model thực thi. Người dùng cần Reload extension, tải lại trang và bấm biểu tượng hoặc dùng native shortcut để cấp quyền trang.

Các kết quả và ảnh QA nằm tại work/quiz-lens-smoke-3.3.0.json và các PNG cùng tiền tố. Không đóng gói profile trình duyệt vào bản phát hành.
