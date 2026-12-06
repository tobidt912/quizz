# Kiểm thử Quiz Lens 3.2.2

Ngày chạy: 21/11/2026. Mã nguồn: thư mục quiz-lens trong project hiện tại.

## Kết quả

- npm test: 193 test đạt, 0 lỗi, 0 bỏ qua tại thời điểm ghi báo cáo.
- node --check: đạt với 18 tệp JavaScript runtime.
- Kiểm tra runtime source: 0 lời gọi chrome.tabs.create, chrome.windows.create hoặc window.open; không có web-bridge.js hoặc web_accessible_resources.
- Chạy extension trên Chromium tách biệt, dùng quiz-lens-demo.html và thay phản hồi mạng bằng dữ liệu tổng hợp: cả Gemini, Claude và ChatGPT đều hoàn thành kiểm tra OK, chọn model, chụp/cắt ảnh, tải ảnh, nhận đáp án, cuộn sau khi ảnh đã chụp và Alt+H giữ kết quả.
- HUD 240 px; không có lỗi JavaScript của trang; 0 tab phát sinh ngoài tab kiểm thử.

## Regression được bổ sung

- Probe Gemini không bọc prompt giải bài hai lần; đọc phản hồi OK thuần văn bản.
- Không suy đoán tên model từ lời AI tự nhận hoặc metadata không rõ nghĩa.
- Model Gemini được quan sát chỉ dùng cho đúng tài khoản, còn trong catalog và ở chế độ Auto; lựa chọn rõ ràng được ưu tiên. Không lưu/phát lại nguyên header; có làm sạch trường header thô từ bản đang phát triển cũ.
- Lưu cài đặt vẫn giữ metadata model đồng bộ cho UI; đổi tài khoản xóa danh sách model UI cũ.
- Claude cache chỉ giữ ID và model đã chuẩn hóa; probe làm mới tổ chức. SSE hỗ trợ nhiều dòng, data-only delta và lỗi sau khi đã nhận một phần nội dung.
- ChatGPT tải model tài khoản, gửi model chọn, yêu cầu tắt lịch sử và đọc SSE. Nếu yêu cầu xác minh/proof-of-work thì dừng trước khi tạo câu trả lời.
- Claude upload multipart; ChatGPT cấp URL upload, PUT ảnh không kèm cookie/Authorization, xác nhận upload rồi gửi file pointer. URL upload lạ, xác nhận thất bại/chưa sẵn sàng hoặc sai mã tệp đều bị từ chối trước khi gửi câu hỏi.
- Kiểm tra ảnh MIME/signature, dung lượng tối đa 3 MB và kích thước tối đa 24 triệu điểm ảnh.
- Chế độ Chỉ đáp án xóa giải thích; hủy yêu cầu không khởi chạy fallback. Có test fallback thật qua các adapter với ảnh được giữ nguyên.
- Muse chỉ lưu đường dẫn endpoint đã kiểm tra, không nhận trường xác thực, không tự thực hiện giao thức chưa có mẫu.

## Giới hạn bằng chứng

Không sử dụng hồ sơ Chrome hay tài khoản thật của người dùng. Tất cả phản hồi đăng nhập/model/upload/SSE trong test là dữ liệu tổng hợp. Việc trình duyệt và test đạt không xác nhận các endpoint web nội bộ đang chấp nhận tài khoản thật, cũng không xác minh model thực thi ở phía dịch vụ.

Luồng web là thử nghiệm. HTTP 401/403, yêu cầu xác minh, hạn mức và thay đổi schema được báo lỗi; không tự mở tab để đăng nhập hoặc làm mới. Muse chưa gửi được câu hỏi vì người dùng chưa cung cấp mẫu request/response thật đã loại bỏ dữ liệu nhạy cảm.

## Chạy lại

Trong thư mục quiz-lens, chạy npm test bằng Node.js. Trong project gốc, script work/quiz-lens-smoke-3.2.2.mjs dùng Playwright và Chromium đã có sẵn trong work, tạo một profile QA mới và chỉ dùng phản hồi mạng tổng hợp. Báo cáo JSON và ảnh QA nằm trong work; không đóng gói profile trình duyệt vào bản phát hành.
