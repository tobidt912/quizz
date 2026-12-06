# Quiz Lens 3.0.3 — xử lý đúng trạng thái null

Ngày 20/11/2026. Ảnh DevTools của người dùng xác nhận `status === null` trong payload array 25 phần tử, tại nhánh `QL-WEB-STATUS`. Không sao chép token, dữ liệu phiên hoặc toàn bộ phản hồi từ ảnh vào mã/test/báo cáo.

## Nguyên nhân và thay đổi

`ai.js`, hàm `getSession`: bản trước yêu cầu `payload[14] === 1000`, vì vậy từ chối `null`. Triển khai giao thức tham khảo `AccountStatus.from_status_code` ánh xạ `None` hoặc `1000` thành `AVAILABLE`. Bản 3.0.3 chấp nhận **null rõ ràng** hoặc số 1000 sau khi đã xác nhận bootstrap, RPC và payload array.

Thay đổi hành vi tại một điều kiện:

```js
if (status !== 1000 && status !== null) throw protocolError("QL-WEB-STATUS");
```

Không chấp nhận trường bị thiếu (`undefined`), chuỗi `"1000"`/`"null"`, boolean, mã lạ, object giả array. Các mã lỗi xác thực và RPC permission denied vẫn bị xử lý trước bước này. Chỉ ghi cache phiên khi toàn bộ kiểm tra đã qua. Không đổi endpoint, quyền, tài khoản hay provider tự động; không thêm tab/cửa sổ.

Nguồn đối chiếu: [AccountStatus của client tham khảo](https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/constants.py), [đọc trạng thái RPC](https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/client.py). Đây là giao thức web thử nghiệm, không phải cam kết API chính thức của Google.

## Kiểm thử

Đã thêm regression cho null theo hình dạng quan sát được (array 25 phần tử) bằng dữ liệu tổng hợp. Hai trường hợp kiểm tra phiên và giải câu hỏi đã thất bại với mã cũ, sau sửa đạt. Kiểm tra cả cache reuse và các trạng thái không hợp lệ/phiên bị chặn.

```text
npm test
tests 74
pass 74
fail 0
cancelled 0
skipped 0
```

Cả 9 JavaScript sản phẩm qua `node --check`. Review độc lập xác nhận không bỏ qua lỗi 1016/RPC 7 và không chấp nhận trường thiếu/kiểu sai/mã lạ.

Chromium 159, Service Worker của extension kiểm thử chỉ có quyền storage, native fetch đọc fixture nội bộ:

| Trường hợp | Kết quả |
| --- | --- |
| Kiểm tra phiên với status null, payload 25 phần tử | ok true |
| Giải với phiên null và đáp án fixture | ok true, answer B |
| Mã 1016 | lỗi auth |
| Thiếu trường trạng thái | lỗi QL-WEB-STATUS |
| Mã lạ | lỗi QL-WEB-STATUS |

Đây là replay tổng hợp, không phải phản hồi tạo đáp án thật từ tài khoản người dùng. Bằng chứng phiên thật chỉ xác nhận lỗi null ở bước kiểm tra; chưa xác minh end-to-end tạo đáp án trên tài khoản đó sau sửa.

`question-reader.js` và `capture-question.js` giữ nguyên SHA-256 từ bản gốc đã đối chiếu trước đây. Quét mã sản phẩm không có tạo/kích hoạt/điều hướng tab hoặc cửa sổ, không có bridge.

## Cập nhật

1. Trong DevTools, bỏ điểm dừng ở `ai.js` và nhấn F8 nếu đang tạm dừng, rồi đóng DevTools.
2. Giải nén ZIP, chép nội dung thư mục `quiz-lens` vào đúng thư mục extension Chrome đang nạp; hoặc Load unpacked thư mục mới chứa manifest.json.
3. Bấm Reload của Quiz Lens tại chrome://extensions; mở lại Popup, xác nhận bản 3.0.3 và bấm Kiểm tra kết nối ngầm.
4. Khi kiểm tra phiên đạt, thử Alt+A trên câu hỏi mẫu để xác nhận bước tạo đáp án thực tế.

Sau khi bản mới được kiểm tra và đóng gói, outputs chỉ giữ bản mới; các bản cũ và script chẩn đoán tạm được chuyển vào Thùng rác theo yêu cầu người dùng.
