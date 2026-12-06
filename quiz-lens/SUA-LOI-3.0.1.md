# Sửa kết nối Quiz Lens 3.0.1

## Nguyên nhân đã xác nhận

Trong `ai.js`, hàm native `fetch` được gán vào thuộc tính `context.fetchImpl` rồi gọi như method của object context. Chrome yêu cầu receiver phù hợp với WorkerGlobalScope; lời gọi cũ ném `TypeError: Failed to execute fetch on WorkerGlobalScope: Illegal invocation` trước khi gửi yêu cầu. Catch chung đổi lỗi đó thành thông báo mạng như ảnh người dùng. Cả chế độ web và API đều dùng đoạn này.

Đã tái hiện trong Service Worker Chromium thật bằng URL manifest nội bộ (không cần mạng hay credentials):

- fetch trực tiếp: HTTP 200.
- fetch được gọi như method trên object context: Illegal invocation.
- fetch.bind(globalThis): HTTP 200.

## Thay đổi

`quiz-lens/ai.js:52`: thay `globalThis.fetch` bằng `globalThis.fetch.bind(globalThis)` ở đường mặc định. Luồng truyền fetchImpl để kiểm thử được giữ nguyên. Manifest/package và nhãn UI nâng 3.0.1. Không đổi endpoint, quyền hoặc xử lý đăng nhập; không thêm mở tab.

## Kiểm tra

Regression test `default browser fetch keeps the WorkerGlobalScope receiver` đã thất bại với mã cũ, sau sửa đạt.

```text
npm test
 tests 66
 pass 66
 fail 0
```

`node --check ai.js` và `node --check service-worker.js`: exit 0. Review độc lập bản sửa không còn vấn đề chặn phát hành.

Chưa xác nhận kết nối tài khoản/API thật của người dùng. Lần thử fetch trực tiếp tới Gemini từ hồ sơ trống của môi trường kiểm thử trả `Failed to fetch`; đó là giới hạn mạng riêng của môi trường kiểm thử, không đủ để suy ra kết nối của người dùng. Bằng chứng native receiver ở trên dùng tài nguyên nội bộ, nên xác nhận được riêng lỗi lập trình đã sửa.

## Cập nhật

Giải nén bản 3.0.1, chép nội dung thư mục `quiz-lens` vào đúng thư mục extension đang được Chrome nạp. Tại `chrome://extensions`, bấm Reload của Quiz Lens rồi mở lại Popup và kiểm tra kết nối. Nạp trực tiếp thư mục mới bằng Load unpacked cũng được; cấu hình gắn với bản extension/path đã cài.

Ô “Trang được phép dùng” là tên miền trang câu hỏi nơi panel được hoạt động, không phải host kết nối AI. Để trống để chạy trên mọi trang hỗ trợ, hoặc nhập đúng tên miền câu hỏi. Nhập riêng gemini.google.com sẽ giới hạn panel vào trang Gemini và không sửa được lỗi xác thực/kết nối.
