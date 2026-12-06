# Quiz Lens 3.0.2 — sửa phản hồi Gemini Web

Ngày 20/11/2026. Ảnh người dùng sau 3.0.1 cho thấy thông báo giao thức, khác lỗi native fetch đã sửa. Chưa thu được phản hồi của chính phiên người dùng nên chưa xác nhận trường hợp nào trong ảnh.

## Lỗi đã tái hiện và thay đổi

- `ai.js`, `parseFrames`: `raw.trim()` cắt whitespace cuối trước khi xử lý độ dài frame. Khi newline cuối nằm trong độ dài đã khai báo, frame hợp lệ bị báo protocol. Đổi sang chỉ loại whitespace đầu, giữ nguyên phần cuối. Độ dài vẫn tính theo UTF-16 và gồm newline sau số, không đổi sang UTF-8.
- Đọc toàn bộ JSON nếu phản hồi không có length header trước khi thử NDJSON; chấp nhận JSON nhiều dòng sau XSSI.
- `wrb.fr` có rejection code `[5][0] = 7` được báo lỗi xác thực thay vì lỗi giao thức.
- Payload trạng thái phải là array và có trạng thái số 1000 trước khi xác minh/lưu phiên. Object có khóa `14:1000`, thiếu trường hoặc trạng thái chưa biết không được coi là đã kết nối.
- Lỗi phiên/định dạng có mã bước tĩnh, không chứa HTML, JSON thô, token, cookie, tên/email hoặc giá trị trạng thái không biết.

| Mã | Bước chưa hoàn tất |
| --- | --- |
| QL-WEB-BOOTSTRAP | Đọc thông số phiên từ HTML Gemini |
| QL-WEB-STATUS-FRAME | Phân tích khung phản hồi kiểm tra phiên |
| QL-WEB-STATUS-RPC | Đọc payload kiểm tra tài khoản |
| QL-WEB-STATUS | Xác minh trạng thái tài khoản được hỗ trợ |
| QL-WEB-FRAME / QL-WEB-PROTOCOL | Đọc phản hồi tạo đáp án hoặc bước giao thức khác |

Giữ sửa native `fetch.bind(globalThis)` từ 3.0.1. Không đổi endpoint, quyền, account index hay provider tự động. Không có mở tab/cửa sổ; model API vẫn do người dùng chọn.

## Kết quả kiểm tra

```text
npm test
 tests 71
 pass 71
 fail 0
 cancelled 0
 skipped 0
```

Cả 9 tệp JavaScript sản phẩm qua `node --check`. Các regression mới đã được chạy thất bại trước khi sửa rồi chạy lại thành công. Review độc lập thử 149 cách cắt ngắn frame và 5 suffix lỗi: đều từ chối. Hai tệp question-reader.js và capture-question.js không thay đổi.

Phát lại trên Chromium 159 bằng extension kiểm thử chỉ có quyền storage, dùng native fetch đọc fixture nội bộ trong hồ sơ riêng của project:

- Frame có counted trailing newline: kiểm tra kết nối thành công với trạng thái fixture 1000.
- JSON nhiều dòng: thành công với trạng thái fixture 1000.
- RPC code 7: trả lỗi auth.
- Dữ liệu không phải JSON: trả QL-WEB-STATUS-FRAME.

Các kết quả này xác nhận parser và phân loại lỗi, không chứng minh tài khoản Gemini của người dùng kết nối được. Chưa chạy tài khoản hoặc API Key thật; không đọc cookie/token từ hồ sơ Chrome. Website Gemini mở được không tự chứng minh request ngầm của extension được Google xác thực. Không bỏ kiểm tra đăng nhập hoặc giả trạng thái thành công để né lỗi.

Nguồn đối chiếu: [parser](https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/utils/parsing.py), [account RPC](https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/client.py). Đây là triển khai giao thức web thử nghiệm, không phải hợp đồng API chính thức.

## Cập nhật và kiểm tra lại

Chép nội dung thư mục quiz-lens mới vào đúng thư mục Chrome đang nạp, bấm Reload tại chrome://extensions, mở lại Popup và xác nhận nhãn 3.0.2. Nếu nạp một thư mục mới, dùng Load unpacked thư mục có manifest.json; cấu hình gắn với extension đã cài.

Chọn đúng account index rồi bấm Kiểm tra kết nối ngầm. Nếu vẫn lỗi, gửi nguyên dòng thông báo/mã QL-WEB-* để biết bước lỗi; không gửi cookie, token, request body, khóa API hoặc nội dung hồ sơ Chrome.

Theo yêu cầu người dùng, sau khi kiểm tra bản phát hành mới, các bản cũ trong outputs được chuyển vào Thùng rác.
