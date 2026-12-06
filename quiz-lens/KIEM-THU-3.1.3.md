# Kiểm thử Quiz Lens 3.1.3

## Nguyên nhân và thay đổi

Ảnh người dùng báo “Yêu cầu quá thời gian chờ. Kiểm tra mạng rồi thử lại.” khớp chính xác bộ định thời toàn cục 25 giây trong `ai.js`. Luồng ảnh có thể lần lượt bootstrap phiên, kiểm tra trạng thái, upload ảnh và tạo câu trả lời; tổng thời gian cộng dồn vượt 25 giây dù từng lượt fetch vẫn phản hồi bình thường.

3.1.3 đặt thời hạn tổng một lần giải ở 85 giây, trước deadline 110 giây ở service worker; mỗi request fetch riêng giới hạn 27 giây. Timeout hủy request, hiển thị lỗi mạng rõ hơn và không tự gửi lại. Deadline tổng tiếp tục chặn chuỗi thao tác kéo dài. Giới hạn từng fetch thấp hơn mốc 30 giây trong tài liệu Chrome: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle.

## Kết quả kiểm tra

- TDD: bài nhiều lượt mạng thất bại khi chỉ cho phép 1 ms, rồi đạt khi có deadline tổng độc lập và fetch riêng; kiểm tra fetch treo bị hủy, chuỗi vẫn bị giới hạn tổng.
- `npm test`: 109 bài đạt, 0 lỗi.
- `node --check`: 9 tệp JavaScript sản phẩm đạt.
- Bài kiểm tra AI: 59 đạt, gồm upload, xác thực model metadata, nhiều câu, hủy và timeout.
- Không đăng nhập/tải ảnh lên tài khoản thật; transport dùng fixture. Chưa chạy browser UI trực tiếp.

## Giới hạn

Mạng có thể ngắt hoặc Gemini Web có thể chậm/quá hạn mức; bản sửa cho chuỗi fetch thêm thời gian nhưng không bảo đảm phản hồi dịch vụ. Nếu một fetch không trả response trong giới hạn riêng, yêu cầu vẫn bị hủy và người dùng cần thử lại.
