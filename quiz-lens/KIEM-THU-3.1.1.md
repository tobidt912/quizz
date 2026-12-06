# Kiểm thử Quiz Lens 3.1.1

Ngày20/11/2026. Yêu cầu cuối: bảng nhỏ ở góc; chỉ Alt+S chụp vùng và Alt+H ẩn/hiện. Bản3.1.1 thay bảng480px của3.1.0 bằng bảng240px mặc định góc dưới phải; bỏ editor, tự đọc trang, giải bôi đen, nút giải thủ công, Ctrl+Enter và opacity control trong bảng. Độ hiển thị vẫn chỉnh trong Popup. Hệ thống ảnh Gemini Web giữ nguyên.

## Kết quả tự động

```text
npm test
 tests 89
 pass 89
 fail 0
 cancelled 0
 skipped 0
 todo 0
```

44 test AI,19 content,10 UI,10 Worker,5 settings,1 Focus Guard. Cả9tệp JavaScript sản phẩm qua node --check. Lượt RED đã chứng minh các hành vi mới thất bại với mã cũ, sau sửa GREEN. Manifest/Worker chỉ khai báo và chuyển tiếp toggle-panel Alt+H và capture-question Alt+S; lệnh cũ bị từ chối, không query tab. Content không chặn hoặc xử lý Alt+A/Alt+Q/Ctrl+Enter, không gọi reader hay selection; Popup/Options và demo chỉ hướng dẫn H/S. Reader không còn được inject bởi manifest hoặc fallback.

## Review capture

Review độc lập phát hiện3ca trong observer và đã xác minh sau sửa bằng harness chạy content thật:

- Vùng câu hỏi bị hidden/display:none/move/remove: chặn tại handshake và khi nhận kết quả.
- Thêm hoặc xóa node ngoài crop dưới body: không hủy nhầm; nếu làm phần tử trong crop dịch chuyển thì vẫn chặn.
- Xóa text node khỏi phần tử cố định kích thước: chặn dù removed text đã mất parent.

Lưu geometry phần tử giao vùng một lần, có trần2000element; không tính body/html. Kiểm tra mutation trên node thực thay đổi và phần tử vùng đã theo dõi. Đây không phải ảnh chụp mọi pixel trên trang; thay đổi canvas/video hoặc CSS động không phát mutation có thể ngoài phạm vi guard. Không còn finding P1/P2 có bằng chứng trong review cuối.

## Chromium159

Mã UI/SW/transport giống bản phát hành. Manifest bản sao kiểm thử chỉ có localhost và host Gemini/upload; không nạp all_urls. Dữ liệu transport và API captureVisibleTab được mô phỏng; ảnh nguồn là JPEG thật của trang demo, mã crop/nativeFormData/attachment dùng bản sản phẩm. Không đọc profile/cookie/token hoặc gửi ảnh lên tài khoản Google thật.

- Bảng chờ ở viewport1280×900: x1024,y801,width240,height82.8; đáp án fixture C: x1024,y744,width240,height140.2. Mép phải/dưới khoảng16px.
- Giải thích đóng, status thành công ẩn, không còn provider/model/hướng dẫn dài; chỉ đáp án và nút chụp.
- Viewport220: bảng204px tại x8, không tràn ngang.
- Alt+S/drag → croppedJPEG22863bytes → multipartimage/jpeg → attachment → fixture C. Closed Shadow DOM xác nhận host.shadowRoot=null. Không có pageerror.
- Alt+H ẩn thành display:none, hiện lại giữ C. Alt+A/Alt+Q/Ctrl+Enter không phát sinh request.
- Kéo thanh tiêu đề giữ input trang và caret2; lưu vị trí(925,634). Unit tests bao phủ settingpush, hidependingkhôngreopen, busy/error/timeout/disable/cancel/geometry.
- Bản content cuối cùng sau observerfix đã reload và chạy lại capture: version3.1.1,240×140.2,answerC,0pageerrors. Một lần gọi browserQA bị gián đoạn dịch vụ auto-review trước thực thi, retry cùng thao tác đã thành công.

Screenshot preview là kết quả fixture, không phải đáp án Google trực tiếp. Chưa xác nhận captureVisibleTab thật hoặc upload/generation bằng phiên Gemini thật trong lần chỉnh UI này.

## Audit phát hành

Không có API tạo/kích hoạt/điều hướng tab/window,openOptionsPage,webbridge hoặc endpoint REST cũ trong mã chạy. Manifest/package/UI đồng nhất3.1.1. So khớp hash các file nguồn/phát hành, mở ZIP kiểm version và nội dung trước khi chuyển bản cũ vào Thùng rác.

question-reader.js và capture-question.js giữ SHA256 từ gốc; reader hiện không tải vào trang:

- question-reader.js:6cd0c7b4bd0025a2d71d76f31a80727a4400804e84d6aad41184dcf90a4e7be8
- capture-question.js:5891047d7f351f660c28c73cdb13e149515adf41923c2c3fd0090f623d9043fc

Sau cập nhật cần Reload extension và tải lại trang để gỡ bảng lớn/content cũ. Nếu Chrome giữ phím cũ, kiểm tra chrome://extensions/shortcuts; bản3.1.1 chỉ đăng ký H/S.
