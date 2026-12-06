# Quiz Lens

Chrome Extension (Manifest V3) hỗ trợ đọc và giải câu hỏi bằng **Gemini Web** và **Claude Web** dùng phiên đăng nhập sẵn trong trình duyệt.

## Tải bản phát hành (Release)

Tải phiên bản mới nhất tại trang **[Releases](https://github.com/tobidt912/quizz/releases/latest)**.

### Cài đặt trên Chrome / Edge
1. Tải file `quiz-lens-v*.zip` trong mục **Assets** của bản Release mới nhất và giải nén.
2. Mở `chrome://extensions` (hoặc `edge://extensions`), bật **Developer mode** (Chế độ dành cho nhà phát triển).
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `quiz-lens` vừa giải nén.

### Bản iPhone / iOS (Userscript)
- Tải file `quiz-lens-ios.user.js` từ trang Releases hoặc xem hướng dẫn chi tiết tại [outputs/quiz-lens-ios/HUONG-DAN-IPHONE.md](outputs/quiz-lens-ios/HUONG-DAN-IPHONE.md).

## Tài liệu chi tiết

- Hướng dẫn đầy đủ và phím tắt: [quiz-lens/README.md](quiz-lens/README.md)
- Chạy unit test:
  ```bash
  cd quiz-lens
  npm test
  ```
