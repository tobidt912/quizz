# Kiểm thử Quiz Lens 3.3.4

## Thay đổi được kiểm tra

- Gemini gửi JSON có schema nhất quán, chấp nhận phản hồi plain-text ngắn và câu tự luận đến 5.000 ký tự.
- Phản hồi gắn nhãn cũ được xử lý cả khi nằm trong một lớp JSON string; parser giữ bài tự luận đến giới hạn 5.000 ký tự.
- Lỗi không đọc được từ PDF cục bộ hướng dẫn sang Alt+S/Chụp vùng thay vì gợi ý bôi đen chữ.
- Gemini trả “không thể trợ giúp” được phân loại là từ chối (`QL-ANSWER-REFUSED`), không hiển thị như đáp án.
- Phản hồi sai định dạng chỉ thử lại một lần; câu từ chối không được thử lại. Ảnh đã tải lên được tái sử dụng trong lần sửa định dạng.
- Service Worker chuyển tiến trình an toàn về tab gọi yêu cầu; HUD chỉ hiển thị giai đoạn và số byte, không hiển thị nội dung stream chưa kiểm tra.
- Focus Guard tắt trên Azota, Wayground/Quizizz và `courses.ut.edu.vn`.
- Kiểm tra mã nguồn giữ nguyên điều kiện không tự tạo tab hoặc cửa sổ mới.

## Kết quả

Chạy `npm test` bằng Node.js trong thư mục `quiz-lens`:

- 227 kiểm thử đạt.
- 0 thất bại, 0 bị bỏ qua.

Unit test mô phỏng phản hồi Gemini và Chrome API. Chưa xác nhận thời gian suy luận trên mạng/tài khoản thật; tốc độ dịch vụ và kết nối vẫn có thể khác nhau.
