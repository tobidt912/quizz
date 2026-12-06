# Kiểm thử Quiz Lens 3.1.0

Ngày 20/11/2026. Phạm vi theo yêu cầu mới: mọi thao tác AI dùng tài khoản Gemini Web cho văn bản và ảnh, bỏ tính năng kết nối API và mở rộng bảng.

## Thay đổi

- Bỏ nhánh REST chính thức, API Key, chọn model API, chuyển provider và toàn bộ điều khiển liên quan trong Popup/Options. Manifest/CSP bỏ generativelanguage.googleapis.com, thêm host tải tệp của Gemini Web content-push.googleapis.com.
- Văn bản dùng phiên web như trước. JPEG vùng chụp được tải multipart lên dịch vụ tệp của Gemini Web, rồi tham chiếu handle trong cùng yêu cầu giải. Chọn vùng thủ công và tự chụp câu có media đều không còn chặn theo provider.
- Đọc push metadata từ bootstrap; có tương thích cache phiên cũ. Trình duyệt tự tạo multipart boundary. Chỉ chấp nhận handle contrib_service hợp lệ, chặn ảnh vượt giới hạn hoặc sai JPEG trước khi gọi mạng.
- Làm mới xác thực một lần, tải ảnh lại theo phiên mới; lỗi tải hoặc hủy không tiếp tục generation. Không ghi ảnh vào storage, không trả handle hoặc dữ liệu phiên qua thông báo lỗi.
- Bảng rộng tối đa 480 px, ô nhập 180–320 px; giữ responsive, closed Shadow DOM, drag, opacity, focus và bốn phím tắt.
- Cấu hình cũ chuyển sang web, giữ account/mode/domains/opacity/position. Không đọc hoặc sử dụng key cũ; message ghi key từ UI cũ bị từ chối.

## Tự động

```text
npm test
 tests 85
 pass 85
 fail 0
 cancelled 0
 skipped 0
 todo 0
```

Phân bố: 44 AI transport, 18 content, 8 UI, 9 Worker, 5 settings, 1 Focus Guard. Các thay đổi hành vi mới có lượt RED trước triển khai và GREEN sau sửa. `node --check` trên cả 9 tệp JavaScript sản phẩm: exit 0.

Test AI gồm multipart JPEG/reference payload, account/cookie metadata, giới hạn ảnh/handle/response, upload auth refresh, reupload, hủy đang đọc body hoặc request, không generate khi upload lỗi, compatibility null và cache, không leak lỗi, native fetch receiver. Test tích hợp SW xác nhận ảnh đến cùng Web solver và capture handshake phục hồi bảng trên cả success/failure. UI xác nhận không còn các ô khóa/provider/model và CHECK/SAVE chỉ gửi cấu hình tài khoản/câu trả lời/tên miền.

## Browser QA — Chromium 159 trong project

Bản sao kiểm thử dùng JavaScript/HTML/CSS giống bản phát hành; riêng manifest thu hẹp matches về localhost, host permissions về localhost + Gemini + dịch vụ upload. Không nạp bản all_urls vào browser test. Hồ sơ riêng trong work, không truy cập Chrome/profile/cookie của người dùng.

- MV3 nạp được, Popup 380×600 và Options iframe 760×600; Options chỉ còn input account-index, answer-mode, allowed-domains. Bấm thiết lập không thêm tab. Không có pageerror.
- Kiểm tra phiên với phản hồi tổng hợp status null array25 thành công. Không dùng credentials thật.
- Demo text: đọc câu → SW → Web generation fixture → hiển thị `B. 26 cm`.
- Kéo vùng thủ công: capture đầu vào bằng JPEG thật của demo nhưng API captureVisibleTab được mô phỏng; mã cắt gốc tạo ảnh 22.060 byte, FormData file question.jpg/image/jpeg, native Request tạo multipart boundary; upload fixture trả handle và generation nhận đúng tham chiếu ảnh.
- Tự đọc câu có canvas công thức: reader đánh dấu needsImage, tự cắt và tải JPEG 33.620 byte, generation có attachment, trả kết quả fixture. Đây là công thức thử tổng hợp, không dùng đề thật.
- Account header là 0, credentials include; không tự đặt multipart Content-Type. Các request ngoài fixture được từ chối; không gửi dữ liệu tới Google trong QA.
- Panel 480 px trên viewport1280; textarea 446×180. Viewport360: panel344px tại x8, không tràn ngang. Bấm nút panel giữ input trang đang focus và caret3. Host shadowRoot là null (closed).

API chụp trình duyệt thực chưa được xác nhận thành công trong phiên QA headless thu hẹp quyền; đầu vào chụp được mô phỏng như nêu trên. Mã guard active tab/crop giữ nguyên; browser QA chạy nhánh thành công của bước cắt và integration handshake. Chưa xác minh mọi lỗi quyền chụp trên Chrome người dùng. Không khẳng định captureVisibleTab hoặc upload/generation trực tiếp đã chạy thành công trên tài khoản người dùng.

## Review và audit

Review độc lập toàn phần tích hợp không phát hiện P1/P2 có bằng chứng cần chặn. Quét mã sản phẩm không có tạo/kích hoạt/điều hướng tab hoặc cửa sổ; không bridge/openOptionsPage. Không còn endpoint REST/key-authorization/model API trong đường chạy. Tên provider cũ chỉ giữ ở migration, và thuộc tính apiKey chỉ được nhận diện để từ chối message cũ.

SHA-256 hai file giữ nguyên:

- question-reader.js: 6cd0c7b4bd0025a2d71d76f31a80727a4400804e84d6aad41184dcf90a4e7be8
- capture-question.js: 5891047d7f351f660c28c73cdb13e149515adf41923c2c3fd0090f623d9043fc

## Cần xác nhận trên phiên thật

Chưa dùng tài khoản thật để upload hoặc tạo đáp án. Gemini Web là giao thức thử nghiệm; có thể thay đổi định dạng, cookie policy, endpoint, hạn mức hoặc yêu cầu xác thực. QA bằng fixture không chứng minh dịch vụ Google đã chấp nhận ảnh từ phiên người dùng. Sau cập nhật, kiểm tra kết nối rồi thử Alt+S với một câu mẫu có đủ câu và lựa chọn; ghi nhận nguyên dòng lỗi QL-WEB-* nếu có, không gửi cookie/token.

Bản mới được kiểm tra/đóng gói trước khi chuyển bản cũ vào Thùng rác theo yêu cầu người dùng.

