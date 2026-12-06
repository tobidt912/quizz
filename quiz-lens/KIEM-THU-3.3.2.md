# Kiểm thử Quiz Lens 3.3.2

Ngày chạy: 21/11/2026. Phạm vi: đọc và phân loại phản hồi AI.

## Nguyên nhân đã xác nhận

Với dữ liệu tổng hợp, phản hồi có dòng trống giữa QUESTION và ANSWER, hoặc thụt lề nhãn, tái hiện đúng thông báo trong ảnh. Regex cũ yêu cầu ba trường sát nhau và không thụt lề. Nhánh bắt lỗi Gemini cũng gộp lỗi định dạng với việc AI thực sự từ chối.

Chưa có phản hồi gốc của lần lỗi trong ảnh. Vì vậy chưa thể kết luận lần đó là biến thể khoảng trắng, JSON thiếu trường hay từ chối thật. Không đọc profile, cookie, tệp bí mật hoặc token của người dùng để kiểm tra.

## Thay đổi

- question-number.js: chấp nhận dòng trống, thụt lề, nhãn Markdown in đậm; tách đúng nhiều câu có thụt lề, giữ nội dung đáp án và giải thích; không nhận nhãn số câu trùng.
- providers/gemini-core.js: dùng một bộ phân tích chung với structuredOnly cho Gemini, hỗ trợ fence text/plaintext/json. Phản hồi thiếu trường, sai số câu, quá giới hạn hoặc không có cấu trúc vẫn bị từ chối.
- Mã QL-ANSWER-FORMAT chỉ lỗi cấu trúc; QL-ANSWER-REFUSED chỉ việc AI không cung cấp câu trả lời. Không gộp hai trường hợp và không đưa nội dung từ chối vào đáp án.
- Không thay đổi prompt, endpoint, upload, model, quyền trình duyệt hoặc cơ chế fallback. Legacy parseWebResult vẫn hỗ trợ văn bản thuần cho nơi đã dùng trước đây; không nới Gemini generation thành nhận mọi văn xuôi.

## Kiểm thử tự động

- Năm test hồi quy mới đều thất bại trước thay đổi production và đạt sau khi sửa.
- npm test: 213/213 đạt, 0 lỗi, 0 bỏ qua.
- node --check: 17/17 tệp JavaScript runtime đạt.
- Rà soát runtime: 0 lời gọi tạo tab/cửa sổ, không có web_accessible_resources, host_permissions giữ nguyên Gemini/Claude/content-push.
- Bao phủ CRLF, dòng trống, thụt lề, Markdown và fence text, hai câu tách biệt, thiếu trường, sai thứ tự, số trùng, văn bản không cấu trúc, JSON lỗi và từ chối thật ở dạng văn bản/tagged/JSON.
- Dấu nhấn mạnh trong nội dung từ chối chỉ được bỏ trong chuỗi dùng để nhận diện, không thay đổi nội dung đáp án. Test từ chối có in đậm đã thất bại trước khi bổ sung xử lý và đạt sau đó.
- Các test transport, upload, fallback, activeTab, số câu, focus guard và iframe tiếp tục đạt.

## Kiểm thử tích hợp Chromium

Chạy node work/answer-parser-smoke-3.3.2.mjs, exit 0 trên Chromium 159.0.8154.6, profile QA mới và trang demo localhost:

- Phản hồi có dòng trống/thụt lề: HUD hiện đủ Câu 1: C và Câu 2: A.
- Nhãn Markdown trong khối mã text: HUD hiện đúng B.
- Phản hồi từ chối: QL-ANSWER-REFUSED, không giữ đáp án cũ.
- Phản hồi thiếu EXPLANATION: QL-ANSWER-FORMAT, không giữ đáp án cũ.
- ActiveTab được cấp qua native action CDP; captureVisibleTab, scripting, decode và crop ảnh dùng API trình duyệt thật. Chỉ Worker.fetch được thay bằng phản hồi provider tổng hợp; bốn ảnh JPEG native được đi qua bước upload mẫu.
- Giữ nguyên một tab, 0 pageerror, 0 request AI thật, 0 đích ngoài danh sách. Đã xem PNG của đáp án và lỗi: HUD gọn, không tràn nội dung.

Cờ --enable-unsafe-extension-debugging chỉ có trong profile QA. Không tự động hóa phím tắt ở cấp hệ điều hành, không sửa quyền hoặc CSP của demo. Bằng chứng: work/answer-parser-smoke-3.3.2.json, bốn PNG cùng tiền tố và work/test-3.3.2.log; bản sao ở verification trong gói phát hành, không kèm profile.

Các fixture là dữ liệu tổng hợp. Test đạt không xác nhận tài khoản thật đang được provider chấp nhận, model thực thi, hạn mức hoặc nguyên nhân chính xác của phản hồi live trong ảnh.
