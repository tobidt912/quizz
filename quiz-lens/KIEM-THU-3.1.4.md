# Kiểm thử Quiz Lens 3.1.4

## Kết nối tài khoản và model

Quiz Lens dùng trực tiếp phiên Gemini Web của tài khoản được chọn trong Cài đặt: cookie trình duyệt, đường dẫn `/u/{accountIndex}` và header `X-Goog-AuthUser`. `/u/N` là slot tài khoản trong phiên Chrome, không phải model. Trạng thái RPC 1000 là dấu hiệu tài khoản được dịch vụ cho phép; trạng thái null chỉ là dạng tương thích và không đủ để khẳng định danh tính đăng nhập.

Bản cũ hiện “3.5 Flash-Lite” từ một trường phản hồi web. Trường đó không phải model ID ổn định và không chứng minh yêu cầu đã dùng chế độ “Neon High” trong tab Gemini. Bản 3.1.4 bỏ nhãn này khỏi kết quả, hiện `Gemini Web · /u/N · model chưa xác minh`, và ghi rõ kiểm tra kết nối không đọc menu model trong tab Gemini.

Google hướng dẫn rằng Gemini Apps có thể tự định tuyến model, cho phép chọn model/thinking level trong giao diện, và xem model thực tế ở phần Show thinking steps của câu trả lời. Quiz Lens hiện gọi giao thức web riêng ở service worker, không điều khiển tab Gemini và không giả vờ xác nhận model từ nhãn không ổn định.

## Kết quả tự động

- `npm test`: 109 bài đạt, 0 lỗi.
- Test mới: nhãn model thô từ response luôn giữ trạng thái chưa xác minh; tài khoản `/u/N` hiển thị đúng; câu trả lời cũ không giữ model cũ qua lần chụp mới.
- `node --check`: 9 tệp JavaScript sản phẩm đạt.
- Không có lệnh mở tab/cửa sổ hoặc endpoint Gemini API REST.
- Không đăng nhập Google, đọc cookie/profile hoặc gửi ảnh thật; transport dùng fixture.

## Giới hạn và hướng model selector

Bản này gửi qua account slot đã chọn nhưng chưa truyền lựa chọn model đang mở trong tab Gemini. Để chọn chính xác Neon/Hydrogen/Carbon cần đọc model list động của chính tài khoản từ RPC trạng thái và gửi selector header nội bộ tương ứng; tên và ID có thể thay đổi theo tài khoản/gói và không được hardcode. Vì vậy giao diện hiện trạng thái model chưa xác minh thay vì báo sai.

Nguồn tham khảo giao thức model động: https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/client.py và https://github.com/HanaokaYuzu/Gemini-API/blob/master/src/gemini_webapi/constants.py.
Nguồn Google về model Apps và cách xem model thực tế: https://support.google.com/gemini/answer/18648722?co=GENIE.Platform%3DDesktop.
