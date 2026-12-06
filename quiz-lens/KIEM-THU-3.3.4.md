# Kiểm thử Quiz Lens 3.3.4

## Thay đổi được kiểm tra

- Gemini từ chối bằng cụm “không thể trợ giúp” được phân loại là từ chối, không hiển thị như đáp án và không kích hoạt lượt thử lại.
- Alt+H giữ đáp án khi câu hỏi không đổi; khi URL hoặc chữ ký câu hỏi hiện tại đã đổi thì xóa kết quả cũ lúc mở lại bảng.
- Bộ đọc chuyển chữ ký câu hỏi từ Worker về HUD để so sánh mà không gửi nội dung mới tới AI.
- Popup hiển thị phím tắt Chrome đã gán thực tế. Alt+S là phím được đề xuất; nếu chưa gán, nút **Chụp vùng** trong Popup vẫn là đường thao tác.
- Quét mã runtime không tìm thấy lệnh mở tab hoặc cửa sổ mới.

## Kết quả

Chạy `npm test` bằng Node.js trong thư mục `quiz-lens`.

- 228 kiểm thử đạt, 0 thất bại, 0 bỏ qua.
- Unit test mô phỏng phản hồi Gemini và Chrome API; chưa kiểm tra tài khoản Gemini thật hoặc quyền phím tắt trên máy người dùng.

Ảnh chụp cho thấy thanh địa chỉ ở `courses.ut.edu.vn/mod/quiz/attempt.php`; đây là trang bài làm UTH trong Chrome. Quiz Lens không tự mở tab/cửa sổ. Phần “không thể trợ giúp” là nội dung từ chối do Gemini trả về, không phải lỗi kết nối; bản 3.3.4 sửa nhận diện thông báo đó.
