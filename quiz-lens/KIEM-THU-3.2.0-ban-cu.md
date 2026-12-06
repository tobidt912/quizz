# Kiểm thử Quiz Lens 3.2.0

## Nội dung

- Tách Gemini Web thành provider dùng chung; hỗ trợ model động từ status RPC, model tự động mặc định, chọn model bằng selector/header và câu hỏi thử thật trong “Kiểm tra kết nối ngầm”.
- Thêm registry/provider router, fallback giới hạn lỗi phiên/mạng/timeout, chọn provider/model trong Options và Popup, hiển thị nguồn trả lời trong HUD.
- Claude/ChatGPT chỉ có kiểm tra hình dạng phiên, chưa triển khai giao thức sinh câu trả lời. Muse bị khóa fail-closed vì yêu cầu không có mẫu request/response thực tế. Không khai thác token từ local/session storage của trang.
- Focus Guard áp dụng mọi trang và frame, có ngoại lệ hostname; iframe chỉ nhận trạng thái focus, không dựng HUD. Closed Shadow DOM, không có web-accessible resources hay biến tiện ích global.
- Không tạo tab/cửa sổ. `Alt+S` chụp vùng; `Alt+H` ẩn/hiện. Bảng nhỏ 240px.

## Kiểm thử tự động

`npm test`: **150/150 pass**. `node --check` trên 16 tệp JavaScript sản phẩm: exit 0. So sánh SHA-256 giữa nguồn và thư mục phát hành: 43/43 tệp khớp. ZIP có manifest 3.2.0 và demo HTML. Quét mã nguồn không thấy lệnh tạo tab/cửa sổ.

Các test kiểm tra Gemini qua mock HTTP, routing/fallback, options/popup, service worker, vùng chụp, frame focus, không lộ global/WAR và không gọi API tạo tab. Test không dùng tài khoản thật; chưa thể xác minh giao thức nội bộ của Claude, ChatGPT hoặc Muse, hay việc Gemini chấp nhận selector model trên tài khoản thật.

## Giới hạn đã biết

Giao thức Gemini Web không chính thức và có thể thay đổi. Danh sách model là dữ liệu phiên; model đã chọn được gửi, nhưng phản hồi server không khẳng định model thực tế. Claude/ChatGPT cần request mẫu tạo câu trả lời đã loại bỏ thông tin nhạy cảm; Muse cần cả mẫu request và response thực tế.
