# Quiz Lens cho iPhone (iOS)

## Tại sao trên iPhone khác bản Chrome PC?

Trên PC, Chrome Extension dùng được cookie phiên đăng nhập `gemini.google.com` sẵn có vì Chrome MV3 cho phép quyền `host_permissions` và sửa header `Origin/Referer`.  
Trên iOS, hệ điều hành chặn hoàn toàn ứng dụng Phím tắt (Shortcuts) và Userscript đọc hoặc gửi cookie đăng nhập web của `gemini.google.com` xuyên miền.

Vì vậy trên iPhone có **2 cách chạy thực tế bằng chính tài khoản Google/Gemini bạn đang có**:

1. **Khuyên dùng (hiện đáp án ngay trên màn hình, 2–4 giây, không cần chuyển app):** Dùng **Gemini API miễn phí** đi kèm chính tài khoản Google của bạn (lấy trong 30 giây tại `aistudio.google.com/apikey`, không cần thẻ ngân hàng). Dùng được cho **cả Apple Shortcuts (mọi app + Chrome iOS)** lẫn **Safari Userscript**.
2. **Không dùng API key (dùng trực tiếp app Gemini có sẵn):** Dùng Apple Shortcut tự chụp ảnh màn hình + copy sẵn prompt rồi chia sẻ sang **app Gemini** đã đăng nhập trên iPhone (cần chuyển qua app Gemini xem kết quả rồi vuốt quay lại).

---

## Bước chuẩn bị (30 giây): Lấy Gemini API key miễn phí bằng tài khoản Google sẵn có

> Bỏ qua bước này nếu bạn chỉ dùng **Cách 1B (Chia sẻ sang app Gemini)**.

1. Trên iPhone (hoặc PC), mở https://aistudio.google.com/apikey và đăng nhập bằng **đúng tài khoản Google/Gemini bạn đang dùng**.
2. Bấm **Create API key** → sao chép chuỗi key (không chia sẻ key này cho người khác).
3. Key chỉ lưu cục bộ trên máy iPhone của bạn (trong Shortcut hoặc trình quản lý Userscript).

---

## Cách 1: Apple Shortcuts — Chạm mặt sau chụp màn hình (Chạy trên mọi app & Chrome iOS)

### Cách 1A: Hiện đáp án ngay trên màn hình (không rời trang, 2–4 giây)

Mở ứng dụng **Phím tắt (Shortcuts)** trên iPhone → bấm **+** (tạo phím tắt mới), đặt tên **`Quiz Lens`** và thêm lần lượt các tác vụ sau:

1. **Chụp ảnh màn hình** (`Take Screenshot`)
2. **Thay đổi kích thước hình ảnh** (`Resize Image`): chọn Ảnh màn hình → Chiều rộng **`1024`**, Chiều cao **`Tự động`** *(giúp gửi siêu nhanh)*
3. **Chuyển đổi hình ảnh** (`Convert Image`): chuyển Hình ảnh đã thay đổi kích thước sang **`JPEG`** (chất lượng khoảng 70%)
4. **Mã hóa Base64** (`Base64 Encode`): mã hóa Hình ảnh đã chuyển đổi → mở mũi tên tùy chọn bên trong, chọn **Ngắt dòng (Line Breaks): `Không có (None)`** *(bắt buộc!)*
5. **Văn bản** (`Text`) — dán nguyên văn prompt sau:
   ```text
   Giải nhanh các câu hỏi trong ảnh bằng tiếng Việt. Ghi ngắn gọn theo dạng: Câu <số>: <đáp án> — <giải thích tối đa 15 từ>. Không chào hỏi, không phân tích đáp án sai.
   ```
6. **Văn bản** (`Text`) — dán API key của bạn vào đây *(để tách riêng, dễ đổi sau này)*.
7. **Lấy nội dung của URL** (`Get Contents of URL`):
   - **URL:** `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`
   - **Phương thức (Method):** `POST`
   - **Tiêu đề (Headers):** thêm 2 dòng:
     - `Content-Type` : `application/json`
     - `x-goog-api-key` : chọn biến **Văn bản (bước 6 — API key)**
   - **Nội dung yêu cầu (Request Body):** chọn **Tệp (File)** hoặc **JSON** — cách dễ nhất không sợ sai cấu trúc là thêm 1 khối **Văn bản** ở trên khối này chứa JSON sau rồi chọn **Request Body = File → chọn khối Văn bản JSON**:
     ```json
     {"contents":[{"role":"user","parts":[{"text":"[Chèn biến Văn bản bước 5]"},{"inline_data":{"mime_type":"image/jpeg","data":"[Chèn biến Base64 bước 4]"}}]}],"generationConfig":{"temperature":0.1,"maxOutputTokens":512}}
     ```
     *(Lưu ý: trong khối Văn bản bước 5 không nên có dấu ngoặc kép `"` để JSON luôn hợp lệ.)*
8. **Lấy giá trị Từ điển** (`Get Dictionary Value`):
   - Lấy giá trị cho khóa: `candidates.1.content.parts.1.text`
   - Trong: **Nội dung của URL (bước 7)**
   *(Trong iOS Shortcuts, chỉ số mảng bắt đầu từ `1`, nên `candidates.1.content.parts.1.text` lấy thẳng câu trả lời!)*
9. **Hiển thị cảnh báo** (`Show Alert`) hoặc **Hiển thị thông báo** (`Show Notification`):
   - Tiêu đề: `Quiz Lens`
   - Nội dung: chọn biến **Giá trị Từ điển (bước 8)**
   - *(Nếu dùng `Show Alert`, tắt nút Hủy để bấm OK là đóng gọn ngay tại trang.)*

#### Gán vào Chạm mặt sau (Back Tap) để dùng bằng 1 thao tác:
- Vào **Cài đặt (Settings) → Trợ năng (Accessibility) → Cảm ứng (Touch) → Chạm vào mặt sau (Back Tap) → Chạm hai lần (Double Tap)** → kéo xuống cuối chọn phím tắt **`Quiz Lens`**.
- Từ giờ đang mở **Chrome iOS**, Safari hay bất kỳ app nào, chỉ cần **gõ nhẹ 2 lần sau lưng iPhone** → 2–4 giây sau đáp án hiện ngay trên màn hình.

---

### Cách 1B: Không dùng API key (gửi thẳng sang app Gemini đã đăng nhập sẵn)

Nếu bạn muốn dùng đúng gói Gemini có sẵn trên app **Google Gemini** (không cần tạo API key):

1. Tạo phím tắt mới tên **`Hỏi Gemini`**.
2. Thêm tác vụ **Văn bản** (`Text`):
   ```text
   Giải nhanh các câu hỏi trong ảnh bằng tiếng Việt, chỉ ghi đáp án đúng và giải thích ngắn dưới 20 từ cho từng câu.
   ```
3. Thêm tác vụ **Sao chép vào bảng nhớ tạm** (`Copy to Clipboard`) → chọn Văn bản bước 2.
4. Thêm tác vụ **Chụp ảnh màn hình** (`Take Screenshot`).
5. *(Tùy chọn)* Thêm tác vụ **Cắt hình ảnh** (`Crop Image`) nếu muốn cắt bớt phần thừa.
6. Thêm tác vụ **Chia sẻ** (`Share`) → chọn ảnh → khi bảng chia sẻ hiện lên, chọn **Gemini** và bấm Dán prompt vừa copy.
7. Gán vào **Chạm mặt sau 2 lần** như trên.

---

## Cách 2: Bảng nổi giống Quiz Lens ngay trên Safari iOS (`quiz-lens-ios.user.js`)

Tệp đi kèm: `quiz-lens-ios.user.js`

### Cài đặt (miễn phí, không cần máy Mac)
1. Tải ứng dụng **Userscripts** (miễn phí, mã nguồn mở) hoặc **Stay** trên App Store.
2. Vào **Cài đặt iPhone → Safari → Phần mở rộng (Extensions)** → bật **Userscripts** (hoặc **Stay**) và chọn quyền **Cho phép trên tất cả các trang web**.
3. Chép tệp `quiz-lens-ios.user.js` sang iPhone (qua iCloud Drive / AirDrop / tệp Files) rồi nạp vào thư mục script của app **Userscripts** (hoặc mở trong **Stay → Thêm từ tệp**).
4. Mở Safari vào một trang bài tập bất kỳ:
   - Nút tròn **`QL`** hiện ở góc dưới phải (kéo đi đâu tùy thích bằng ngón tay).
   - Bấm **`QL`** → bấm biểu tượng **⚙** → dán Gemini API key miễn phí (từ `aistudio.google.com/apikey`), chọn model **Gemini 2.5 Flash (Nhanh)** hoặc **Flash-Lite (Siêu nhanh)**, chọn **Chỉ đáp án (nhanh nhất)** nếu cần tốc độ tối đa → bấm **Lưu thiết lập**.

### Cách dùng trên Safari iPhone
- **Đọc trang / bôi đen:** Bôi đen câu hỏi (hoặc không bôi đen để tự quét câu trên trang) → bấm **Đọc trang / bôi đen**.
- **Chọn ảnh:** Nếu câu hỏi có hình/công thức, chụp ảnh màn hình iPhone rồi bấm **Chọn ảnh** → chọn ảnh vừa chụp (tự nén về 1024px cho nhẹ và nhanh).
- Kéo thanh **Độ mờ** để làm mờ bảng nổi, bấm **−** để thu gọn về nút tròn `QL`.
