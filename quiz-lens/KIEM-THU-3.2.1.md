# Kiểm thử Quiz Lens 3.2.1

## Nội dung

- Gemini Web tải model từ phiên đang đăng nhập và gửi model được chọn qua selector. Kiểm tra kết nối dùng cùng định dạng JSON với luồng hỏi đáp, yêu cầu đáp án chính xác `OK` và đo thời gian phản hồi.
- Popup giải thích trạng thái từng provider; Claude Web và ChatGPT Web chưa có giao thức tạo câu trả lời đã xác minh. Muse có thể đang đăng nhập trên trang, nhưng cần mẫu request/response thực tế trước khi xác minh luồng kết nối.
- Provider router hỗ trợ fallback có giới hạn cho lỗi phiên, mạng và timeout. HUD hiển thị nguồn provider trả lời.
- Focus Guard áp dụng mọi trang/frame, hỗ trợ tên miền ngoại lệ. HUD dùng Closed Shadow DOM; không khai báo `web_accessible_resources`, không lộ biến global và không có lệnh mở tab/cửa sổ.

## Kiểm thử tự động

`npm test`: **151/151 pass**. `node --check` trên 16 tệp JavaScript sản phẩm: exit 0. Thư mục phát hành và ZIP được đối chiếu SHA-256 với mã nguồn. Test dùng phản hồi mạng giả lập, không xác nhận Gemini model selector trên tài khoản thật và không xác minh luồng nội bộ của Claude, ChatGPT hoặc Muse.

## Giới hạn

Giao thức Gemini Web không chính thức và có thể thay đổi. Tên model hiển thị là lựa chọn gửi đi; phản hồi không khẳng định model thực tế. Claude/ChatGPT chưa thực hiện generation. Muse cần request/response thật đã loại bỏ cookie, token và dữ liệu cá nhân trước khi có thể triển khai mà không đoán giao thức.