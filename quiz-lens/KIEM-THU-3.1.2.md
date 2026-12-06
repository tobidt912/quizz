# Kiểm thử Quiz Lens 3.1.2

Yêu cầu: hiển thị nhãn model từ metadata phản hồi nếu có; không báo sai khi thiếu metadata; ảnh đã chụp không bị loại khi cuộn; giải nhiều câu trong một ảnh; tiếp tục giữ Alt+S/Alt+H và bảng tối đa 240 px.

## Kết quả tự động

`npm test` trong `quiz-lens`, Node.js 20+: 106 tests, 106 pass, 0 fail, 0 cancelled, 0 skipped. Các test mới bao gồm:

- Nhãn model chỉ đọc ở `wrb.fr` response payload index 42, có giới hạn và lọc ký tự; thiếu, sai, mâu thuẫn hoặc lời tự nhận trong câu trả lời không hiện thành model. Kiểm tra kết nối không suy model từ danh sách tài khoản.
- Một ảnh trả được 1–10 đáp án riêng, nhãn trùng/sai/bất hợp lệ bị từ chối, câu thiếu dữ liệu không làm mất câu khác, answer-only bỏ từng giải thích.
- Cuộn, resize, fullscreen hoặc đổi DOM trước ACK ảnh vẫn từ chối vùng đã cũ. Sau ACK xác nhận ảnh đã crop, các thay đổi này giữ kết quả. Cancel, timeout, disable/domain exclusion, request cũ và metadata cũ tiếp tục bị chặn.
- Các bài test capture, upload/session, parser, worker, settings và UI cũ tiếp tục chạy.

TDD: trước implementation, bộ kiểm thử model/nhiều câu có 42 pass, 12 fail đúng tính năng còn thiếu; test nhãn trùng thêm RED trước khi hoàn tất parser. Content test tái hiện hành vi cũ cuộn sau ACK sẽ ẩn đáp án, rồi chuyển sang GREEN sau sửa. Sau tích hợp, full suite đạt 106/106.

Chín tệp JavaScript sản phẩm qua `node --check`. Parser không nới kích thước phản hồi tổng 20.000 ký tự; mỗi ảnh chỉ yêu cầu tối đa 10 câu.

## Nguồn và mức độ chắc chắn của model

Client tham khảo độc lập đọc nhãn dạng chuỗi từ index 42 của inner `wrb.fr`; kiểm chứng upstream được ghi nhận cho một phiên ẩn danh, và tài liệu nói rõ nhãn chuẩn hóa không phải Google API model ID. Quiz Lens chỉ hiện nhãn này dưới dạng “Model: …” khi metadata hợp lệ; thiếu hoặc mâu thuẫn hiển thị “Model: chưa xác định”. Phiên đăng nhập, quyền Pro, tên trong nội dung AI và selector gửi đi không được dùng để đoán model.

- Parser tham khảo: https://github.com/Rafix4x/gemini-api/blob/main/internal/gemini/parse.go
- Phạm vi kiểm chứng upstream: https://github.com/Rafix4x/gemini-api/blob/main/docs/model-routing-verification.md
- Cấu trúc ModelOutput client khác: https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/types/modeloutput.py

Kết nối ngầm kiểm tra phiên đăng nhập, không sinh đáp án, nên không thể trả model cho thao tác kiểm tra đó. Metadata web không chính thức, có thể biến đổi hoặc không xuất hiện ở tài khoản khác; trường hợp đó giao diện nêu chưa xác định.

## Chromium và giới hạn kiểm thử

Không hoàn tất được browser QA cho extension trên `quiz-lens-demo.html`. Cổng kiểm duyệt tự động từ chối lần chạy đầu vì lệnh Chromium có `--no-sandbox`; lần chạy sandbox đúng được yêu cầu theo `chromiumSandbox:true` nhưng tiến trình kiểm thử hết thời gian chờ trước khi trả kết quả. Không thử bỏ sandbox lần nữa. Vì vậy không báo đã xác minh trực quan trên trình duyệt cho bản này. Unit/harness chạy content script thật và kiểm tra kích thước/hành vi DOM, nhưng không thay thế browser QA.

Không đăng nhập Google hoặc gửi ảnh thật. Transport Gemini Web/upload vẫn dùng fixture. Chưa xác nhận generation trực tiếp với tài khoản thật. Ảnh chỉ được tải lên theo lựa chọn người dùng; thao tác cuộn sau crop không đổi ảnh đã gửi.

## Audit gói phát hành

Manifest, package và giao diện mang version 3.1.2. So khớp hash file nguồn/gói, đọc danh sách ZIP, chạy audit lệnh mở tab/cửa sổ và kiểm tra manifest/package sau khi đóng gói. `question-reader.js` và `capture-question.js` không bị thay đổi trong patch này. Giao diện vẫn dùng Gemini Web, không có API key/API hoặc tính năng mở tab.
