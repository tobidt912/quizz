# Kiểm thử Quiz Lens 3.3.1

Ngày chạy: 21/11/2026. Bản vá xử lý lỗi thiếu quyền activeTab khi đọc/chụp tab.

## Nguyên nhân và thay đổi

- Trước đây content.js tự bắt phím trong DOM và bắt đầu chọn vùng. Sự kiện DOM không phải thao tác kích hoạt extension được Chrome dùng để cấp activeTab. Vì vậy HUD có thể mở nhưng chụp ảnh vẫn bị từ chối.
- Phím đã được Chrome gán hiện nhường cho chrome.commands. Worker dùng đúng tab gọi lệnh, lấy tab trước khi chờ khởi tạo storage.
- Popup thật có nút Chụp vùng, gửi START_CAPTURE qua nhánh chỉ dành cho giao diện extension. Chỉ đóng popup khi đã gửi lệnh thành công; lỗi giữ lại để đọc.
- Popup hiển thị phím thực tế từ chrome.commands.getAll, gồm phím người dùng đổi hoặc trạng thái Chưa gán. Content không tự chụp khi phím chưa gán; hiển thị hướng dẫn kích hoạt từ thanh Chrome.
- Không bổ sung host_permissions. Không gọi action.openPopup trong runtime; không thêm lệnh tạo tab/cửa sổ.

## Kiểm thử tự động

- npm test: 208/208 đạt, 0 lỗi, 0 bỏ qua.
- node --check: đạt với 17 tệp JavaScript runtime.
- Rà soát runtime: 0 lời gọi tạo tab/cửa sổ; không có web_accessible_resources.
- Host permissions vẫn chỉ có Gemini, Claude và content-push.googleapis.com cho upload ảnh Gemini.
- Các test mới bao phủ phím native không bị content tiêu thụ, phím chưa gán không bắt đầu chụp thiếu quyền, danh sách phím thực tế không ghi vào cấu hình, START_CAPTURE bị từ chối từ content, tab gọi lệnh được giữ chính xác, popup thành công/thất bại.
- Toàn bộ test provider, fallback, số câu, ảnh, hủy yêu cầu, focus guard và iframe tiếp tục đạt. Test provider dùng dữ liệu tổng hợp, không phải tài khoản thật.

## Kiểm thử quyền Chrome thật

Lệnh: node work/native-capture-permission-3.3.1.mjs từ thư mục project.

Chromium 159.0.8154.6, profile QA mới, trang quiz-lens-demo.html phục vụ trên localhost:

1. Trước kích hoạt native: captureVisibleTab và executeScript thật đều bị từ chối.
2. Gọi action.openPopup bằng mã: popup mở nhưng hai quyền vẫn bị từ chối. Đây là phép đối chứng trong QA, không có trong runtime extension.
3. Gọi native action bằng CDP Extensions.triggerAction trên target loại tab: captureVisibleTab thật trả JPEG, executeScript thật đọc được tiêu đề demo.
4. Click handler nút Chụp vùng trong popup thật qua CDP: overlay Closed Shadow DOM xuất hiện; trang không truy cập được shadowRoot; host không có ID/class.
5. Chạy mã capture-question.js trong Worker qua CDP với Chrome/bitmap/canvas native: cắt JPEG 800 × 300 thành công. Chỉ gỡ từ khóa export để đánh giá module trong ngữ cảnh QA vì Service Worker không hỗ trợ dynamic import.
6. Giữ nguyên đúng 1 tab, không có request tới provider AI. Không mock captureVisibleTab, executeScript, createImageBitmap hoặc OffscreenCanvas.

Bằng chứng: work/native-capture-permission-3.3.1.json, PNG cùng tiền tố và work/test-3.3.1.log. Bản đóng gói chứa bản sao trong verification. Profile trình duyệt không được đóng gói.

## Giới hạn

CDP native action cần cờ --enable-unsafe-extension-debugging chỉ trong profile QA. Tiện ích không thêm cờ hoặc quyền này. Chưa tự động hóa phím tắt Chrome ở cấp hệ điều hành; không kết luận preventDefault là nguyên nhân Chrome bỏ qua accelerator. Nếu đổi shortcut ở trang quản lý Chrome, tải lại trang bài tập để cập nhật hướng dẫn trong content; phím native mới vẫn do Chrome xử lý.

Chưa dùng tài khoản người dùng để kiểm tra Gemini/Claude live. Bản vá xác nhận ranh giới quyền chụp, không xác nhận phiên đăng nhập, hạn mức hay giao thức provider đang được dịch vụ chấp nhận.

Sau cập nhật: nạp bản 3.3.1, Reload extension, tải lại trang bài tập, bấm biểu tượng Quiz Lens trên thanh Chrome rồi Chụp vùng. Với file HTML cục bộ, bật quyền truy cập URL tệp.
