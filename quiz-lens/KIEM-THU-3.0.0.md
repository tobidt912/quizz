# Kiểm thử Quiz Lens 3.0.0

Ngày: 20/11/2026. Mã nâng cấp từ đầu vào 2.2.0 được sao chép vào dự án hiện tại; bản gốc không bị sửa/xóa. Hướng dẫn trong tài liệu đầu vào được coi là dữ liệu tham khảo, không thay thế yêu cầu người dùng.

## Kết quả tự động

`npm test` trong thư mục `quiz-lens`:

```text
tests 65
pass 65
fail 0
cancelled 0
skipped 0
todo 0
```

- 30 test AI: REST text/JPEG, schema/finishReason, model check, session/account/TTL/refresh, quota/auth/protocol, timeout/cancel, response-size limits, không lộ credentials trong lỗi.
- 16 test content: đáp án trực tiếp, closed panel/hide/bubble, snapshot media và selection, chặn khi tắt/ngoài miền, crop/handshake/cleanup, focus, drag, opacity, phím tắt và lệnh trùng.
- 7 test Worker: nguồn gửi thông điệp, public settings, tắt/allowlist, chặn ảnh khi Web, hủy khi đang chạy hoặc đang đọc cấu hình, đổi provider khi đọc cấu hình.
- 7 test UI: khóa chỉ nhập mới, để trống giữ nguyên/xóa rõ ràng, kiểm tra với cấu hình chưa lưu, validation tên miền, xử lý lỗi, rollback và iframe Options.
- 4 test settings: migration, partial-save, domain matching, validation.
- 1 test MAIN guard: chỉ override khi tương tác, chặn sự kiện, khôi phục descriptor gốc.

`node --check` trên cả 9 JavaScript sản phẩm: exit 0. Manifest và package đều 3.0.0. MAIN script chạy `document_start`; bốn phím mặc định Alt+H/A/S/Q. Quét 9 tệp JavaScript sản phẩm: 0 lệnh tạo/kích hoạt/điều hướng tab/cửa sổ, 0 `openOptionsPage`, 0 luồng web bridge. Không có file `web-bridge.js` trong bản làm việc/phát hành.

## Browser QA trên Chromium 159

Nạp Manifest V3 thành công trong hồ sơ kiểm thử riêng nằm trong `work/`. Vì auto-review không cho nạp bản có quyền `<all_urls>`, bản sao kiểm thử chỉ cấp quyền `127.0.0.1` và hai host Gemini, với content script chỉ trên `127.0.0.1`. JavaScript/HTML/CSS giữ nguyên từ bản phát hành; khác biệt chỉ ở phạm vi quyền/matches của manifest kiểm thử.

Đã xác minh trên `quiz-lens-demo.html` phục vụ qua localhost:

- Popup 380 px, Options iframe 760×600; không tràn ngang; nút Thiết lập không thêm tab. Không có lỗi pageerror.
- Lưu cấu hình/API Key tổng hợp qua Options, kiểm tra model bằng phản hồi mạng tổng hợp trong SW.
- Đọc demo → SW → REST request mô phỏng → panel hiển thị `B. 26 cm`; prompt có đủ câu hỏi/lựa chọn, không chứa đáp án ẩn.
- Trang không truy cập được `host.shadowRoot` (closed).
- Bấm thu gọn giữ input đang focus và caret tại vị trí 2; nút tròn 52×52 ở góc. Kéo từ (874,16) tới (510,152) được lưu đúng. Slider lưu 56%. Ẩn/hiện giữ đáp án.
- Bôi đen demo có CSS viết hoa vẫn gửi đúng nội dung và nhận kết quả. Regression đã sửa lỗi khác nhau giữa selection rendered text và raw Range text.
- Overlay chọn vùng ảnh, hủy và phục hồi panel hoạt động. Có thử gọi `captureVisibleTab` thật: Chrome từ chối vì bản thử thu hẹp quyền và chưa có activeTab grant trong headless. Sau đó dùng screenshot JPEG thật của demo làm đầu vào mô phỏng cho riêng API chụp: mã cắt ảnh gốc chạy bằng OffscreenCanvas, tạo inline JPEG và đi qua SW/AI thành công. Đây KHÔNG phải xác nhận captureVisibleTab thật đã thành công.
- Focus Guard bật qua Popup: trong drag, MAIN có override, chặn visibilitychange và giữ input trang. Sau hết thời gian tương tác dự phòng, native descriptor khôi phục, sự kiện đi qua. Tắt công tắc gỡ override.

Đáp án trong browser QA là fixture tổng hợp, không phải kết quả Gemini thật. Các tab phục vụ QA do công cụ kiểm thử tạo; extension không có API tạo tab.

## Đối chiếu tệp giữ nguyên

SHA-256 giống hệt đầu vào 2.2.0:

- question-reader.js: `6cd0c7b4bd0025a2d71d76f31a80727a4400804e84d6aad41184dcf90a4e7be8`
- capture-question.js: `5891047d7f351f660c28c73cdb13e149515adf41923c2c3fd0090f623d9043fc`

## Review và phần chưa xác minh

Review độc lập đã tìm và kiểm lại ba lỗi: hủy trước lúc job đăng ký, đổi provider trong lúc đọc cài đặt, và click câu khi chưa có pointermove. Đã sửa, có regression; không còn finding P1/P2 mở ở lần review cuối. Sau đó browser QA phát hiện/sửa thêm selection rendered/raw mismatch và chạy lại toàn bộ 65 test.

Chưa dùng tài khoản hoặc API Key thật; chưa xác nhận end-to-end Gemini Web/API trực tiếp, hạn mức/gói, model thực tế hoặc các nền tảng câu hỏi khác. Web là giao thức nội bộ thử nghiệm, không được Google bảo đảm. Chưa xác nhận captureVisibleTab thật thành công trong hồ sơ Chrome người dùng, cũng chưa kiểm hành vi mọi website hoặc nhật ký giám sát phía máy chủ.

Để nghiệm thu trong Chrome: load unpacked bản phát hành, tải lại trang demo; tự cấu hình/kiểm tra kết nối, dùng Alt+A, Alt+Q và Alt+S ở chế độ API. Với HTML file, cấp quyền URL tệp. Không cần build.
