# Quiz Lens 3.4.0

Chrome Extension Manifest V3 chỉ dùng **Gemini Web** và **Claude Web** bằng phiên đăng nhập sẵn trong cùng hồ sơ Chrome. Không có ô nhập API key và không tự mở tab/cửa sổ.

## Tính năng mới bản 3.4.0

- **Highlight đáp án trực tiếp không sửa DOM gốc**: phủ khung viền nổi (`✓ A/B/C/D`) qua Closed Shadow DOM theo đúng tọa độ từng phương án khớp (hỗ trợ chọn 1 đáp án, nhiều đáp án và quét nhiều câu trên trang). Tự xóa/đồng bộ lại tọa độ khi cuộn trang.
- **Tự bấm / điền đáp án tùy chọn (opt-in)**: bật trong Popup hoặc Thiết lập, cấu hình khoảng trễ ngẫu nhiên (`autoClickMinMs`–`autoClickMaxMs`, mặc định `800–2200 ms`). Trước khi thao tác sẽ kiểm tra lại chữ ký câu hỏi đang hiển thị để tránh bấm nhầm khi câu đã đổi.
- **Chế độ siêu kín (Discreet Mode)**: ẩn hoàn toàn bảng 240 px, chỉ hiển thị chấm trạng thái 12 px siêu mờ ở góc màn hình và chấm nhỏ trên phương án khớp; bấm nút `○` trên thanh tiêu đề hoặc công tắc trong Popup/Thiết lập để chuyển nhanh.
- **Adapter đa nền tảng & Quét trang**: hỗ trợ tự theo dõi câu hỏi trên **Wayground/Quizizz**, **Kahoot**, **Quizlet**, **Blooket**, **Gimkit**, **Google Forms**, **Moodle/UTH (`courses.ut.edu.vn`)** và **Azota**; hỗ trợ nút **Quét trang** giải hàng loạt tới 10 câu cùng lúc trên các trang nhiều câu hỏi.
- **Lịch sử phiên, Tìm kiếm & Xuất file**: tự lưu tối đa 100 mục đã giải trong `chrome.storage.session`, hỗ trợ tìm nhanh và xuất `.md` hoặc `.json` ngay trong HUD và Popup.
- **Chế độ siêu nhanh (Fast Mode)**: bật sẵn mặc định — làm nóng phiên Gemini ngay khi mở bảng, nén ảnh nhẹ hơn (1024 px JPEG), dùng prompt rút gọn chỉ trả đáp án (bỏ giải thích dài), rút ngắn độ trễ cuộn/tự bấm (120–280 ms) và hiển thị thời gian xử lý (`· 1.6s`) trên HUD. Tắt trong Popup hoặc Thiết lập nếu muốn xem lời giải chi tiết.

## Sử dụng

1. Nạp thư mục `quiz-lens` bằng **Load unpacked** trong `chrome://extensions`. Khi cập nhật, bấm Reload extension và tải lại trang bài tập.
2. Trên tab câu hỏi, bấm biểu tượng Quiz Lens trên thanh Chrome → **Chụp vùng**, rồi kéo vùng cần chụp. Thao tác mở popup thật cấp quyền `activeTab` cho tab hiện tại; bấm nút trong trang hoặc phát sự kiện bàn phím bằng JavaScript không cấp quyền này. Với HTML cục bộ, bật quyền truy cập URL tệp.
3. Chọn Gemini hoặc Claude, tải lại model rồi kiểm tra kết nối ngầm. Chỉ báo thành công khi câu hỏi thử thật trả đúng `OK`; kèm provider, tài khoản Gemini, model đã gửi và thời gian. Phép thử không tự fallback để tránh báo nhầm nguồn.

| Phím | Chức năng |
| --- | --- |
| Alt+H | Ẩn/hiện bảng, giữ kết quả |
| Alt+A | Đọc câu hỏi tại vị trí chuột/trên trang và giải |
| Alt+S | Kéo chụp vùng câu hỏi; Esc hủy vùng chọn |
| Alt+Q | Giải đoạn đang bôi đen |
| Alt+W | Bật/tắt Tự giải liên tục trên trang hỗ trợ (Azota, Wayground, UTH, Forms…) |
| Alt+X | Quét & giải cả trang (tối đa 10 câu) |
| Alt+G | Bật/tắt Chế độ kín (ẩn bảng ngay lập tức, vẫn giữ Tự giải chạy ngầm) |
| Alt+C | Bật/tắt Tự bấm / điền đáp án |
| Alt+V | Bật/tắt Highlight đáp án trên trang |

Bảng rộng tối đa 240 px, kéo và nhớ vị trí, thu gọn thành nút tròn. Có thanh độ mờ 20–100% và phần giải thích đóng/mở. Alt+H giữ đáp án nếu nội dung vẫn là câu cũ; nếu trang đổi câu khi bảng đang ẩn, Quiz Lens kiểm tra và xóa đáp án cũ lúc mở lại. Sau khi ảnh đã chụp xong, có thể cuộn trang trong lúc chờ AI.

Popup hiển thị phím tắt Chrome thực sự đã gán, kể cả tổ hợp được người dùng đổi. Nếu Alt+S hiện **Chưa gán**, gán phím tại `chrome://extensions/shortcuts` hoặc dùng nút **Chụp vùng** trong popup. Phím đã đăng ký được giao cho `chrome.commands` để Chrome cấp quyền trang; không còn tự bắt phím trong DOM rồi giả định đã có quyền. Nút **Mở bảng nhỏ** chỉ mở HUD.

## Số câu và kết quả

Bộ đọc nhận `Câu 15`, `Câu hỏi 15`, `Bài 15`, `Question 15`, `Q15`, `15.`, `15)`, kể cả nhãn liền kề trên nội dung được chọn. Ưu tiên số AI đọc từ ảnh/nội dung, sau đó số có trong văn bản và số DOM. Không có số thì dùng `Lượt #N`, đếm từng yêu cầu trong phiên trang; tải lại trang bắt đầu lại.

Nhãn nằm cạnh đáp án và hiện cả khi đang xử lý. Bấm nhãn để sửa số câu; Enter/Lưu xác nhận, Esc/Hủy bỏ sửa. Nút **Về #1** đặt lượt tiếp theo về 1, không đổi nhãn của đáp án đã nhận. Một ảnh hỗ trợ tối đa 10 câu.

AI được yêu cầu trả `QUESTION`, `ANSWER`, `EXPLANATION`; bộ đọc vẫn nhận JSON từ phiên cũ. Không tự bịa số câu khi AI trả `QUESTION: NONE`.

Từ 3.3.3, Gemini được yêu cầu trả JSON với schema rõ cho trắc nghiệm và tự luận; bộ đọc nhận câu trả lời văn bản ngắn, JSON thiếu metadata phụ được chuẩn hóa an toàn, và đáp án dài tối đa 5.000 ký tự. Parser hỗ trợ câu trả lời gắn nhãn cũ kể cả khi Gemini bọc trong một lớp JSON string, và không cắt bài tự luận ở 800 ký tự. Bản 3.3.4 nhận diện thêm câu từ chối “không thể trợ giúp” để không hiển thị thông báo chính sách như đáp án. Chỉ khi lỗi định dạng mới thử lại một lần; câu từ chối, lỗi mạng, hết phiên và lỗi hạn mức không bị thử lại. Nếu có ảnh, ảnh chỉ tải lên một lần cho lần sửa định dạng. HUD báo các giai đoạn xử lý và dung lượng phản hồi khi Gemini đang truyền; nội dung chưa kiểm tra không hiện lên bảng.

Parser tiếp tục chấp nhận định dạng gắn nhãn của phiên bản cũ, Markdown fence và nhiều câu có nhãn; JSON lỗi, nhãn trùng, thiếu dữ liệu, hoặc câu trả lời từ chối vẫn không được hiển thị thành đáp án. Mã `QL-ANSWER-FORMAT` chỉ dành cho câu trả lời không thể chuẩn hóa sau lần thử lại; `QL-ANSWER-REFUSED` báo AI không cung cấp câu trả lời.

## Provider và fallback

- **Gemini:** tài khoản `/u/0`–`/u/9`, catalog model động. Khi người dùng tự dùng Gemini, tiện ích quan sát tên/mã model đã khớp catalog; không lưu hoặc phát lại nguyên header. Model chọn rõ ràng được ưu tiên; Auto chỉ dùng model quan sát còn khả dụng. HUD hiển thị model đã gửi, không suy đoán từ tên do AI tự nhận.
- **Claude:** giữ kiểm tra tổ chức và hỏi đáp; ảnh gửi bằng multipart `file` tới `/api/{orgId}/upload`, lấy `file_uuid` đưa vào `files` của completion. Để trình duyệt tự tạo Content-Type/boundary.
- Có thể chọn provider còn lại làm dự phòng. Lỗi phiên, mạng, timeout hoặc upload ảnh sẽ chuyển một lần nếu đã bật dự phòng. Lỗi upload gốc và nguồn thực sự trả lời được hiển thị; nếu dự phòng cũng lỗi thì giữ cả hai chẩn đoán.

Đây là tích hợp giao thức web thử nghiệm. Dịch vụ có thể từ chối phiên, yêu cầu xác minh hoặc thay đổi định dạng. Tiện ích không tự giải xác minh, không tự mở trang đăng nhập và không cam kết model thực thi khi dịch vụ không xác nhận.

## Focus Guard, quyền và dữ liệu

Bật **Giữ ổn định tiêu điểm (Mọi trang web)** để giữ trạng thái focus/visibility và chặn các sự kiện đã chỉ định trên trang và iframe, không chỉ khi đang thao tác HUD. Tắt sẽ phục hồi descriptor và handler. Cấu hình **Trang ngoại lệ** để giữ hành vi tự nhiên trên những website cần thiết. Focus Guard luôn tự tắt trên Azota, Wayground/Quizizz và UTH (`courses.ut.edu.vn`). Các trang Chrome hạn chế vẫn tuân theo giới hạn của trình duyệt. Trình xem PDF tích hợp Chrome không cung cấp lớp chữ cho bộ đọc trang; với PDF cục bộ, dùng **Alt+S** hoặc **Chụp vùng** để gửi phần đang thấy dưới dạng ảnh. Thời gian trả lời phụ thuộc mạng và dịch vụ AI nên không thể bảo đảm trong một giây.

HUD dùng Closed Shadow DOM, host trung tính, không có cờ tiện ích trên window/document và không khai báo web_accessible_resources. Hàm đọc DOM được Worker đưa vào ISOLATED world khi cần, không sửa class/style/thuộc tính của trang. Nhập số câu bằng tay là thao tác chủ động duy nhất chuyển focus vào editor; các nút, thanh kéo và slider giữ focus trang.

Quyền mạng chỉ gồm Gemini, Claude và miền kỹ thuật `content-push.googleapis.com` cần cho ảnh Gemini. `activeTab`/`scripting` phục vụ đọc và chụp tab sau thao tác người dùng; content scripts áp dụng trên mọi website được Chrome cho phép. Quy tắc Origin/Referer giới hạn request của chính extension tới hai provider.

Chỉ gửi câu hỏi/đoạn chọn/ảnh đã chọn tới provider đang dùng và provider dự phòng nếu cấu hình. Không gửi cả trang. Thông số phiên Gemini và cache ID/model Claude ở storage.session chỉ dành cho ngữ cảnh tin cậy. Không đọc tệp bí mật, không đọc cookie thủ công hoặc website storage. Hủy không thu hồi dữ liệu đã gửi hay xóa hội thoại ở dịch vụ.

## Kiểm thử

Chạy `npm test` trong thư mục này bằng Node.js. Xem `KIEM-THU-3.3.4.md` về kiểm thử và giới hạn bằng chứng. Bộ unit test dùng phản hồi mạng tổng hợp; chưa kiểm tra Gemini bằng tài khoản Chrome thật.
