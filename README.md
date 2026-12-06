# BU Recall

Web app học tập cá nhân bằng flashcard, chạy thật tại https://bu-recall.web.app

Mình làm app này để tự ôn bài mỗi ngày: tạo bộ thẻ, ôn theo kiểu active recall (tự nhớ rồi mới lật thẻ kiểm tra), viết lại đáp án từ trí nhớ và để app chấm, thẻ nào chưa thuộc thì tự quay lại đúng lịch.

## Tính năng chính

- Đăng nhập Google, dữ liệu đồng bộ qua Firestore giữa điện thoại và laptop
- 6 mục: Recall, Flashcard, Ôn tập, Timeline, Insights, Cài đặt
- Ôn tập theo lịch lặp lại ngắt quãng, 4 mức tự đánh giá: Lần nữa / Khó / Tốt / Dễ
- Chế độ Write-back: gõ lại đáp án, chấm bằng AI (API key lưu trên thiết bị của người dùng)
- Chuỗi ngày học (streak): ngày đạt khi ôn từ 5 thẻ đến hạn, có mốc 7/14/30/60/90 ngày
- Nhắc ôn trên iPhone, kể cả khi đóng hẳn app (push qua Cloudflare Worker)
- Gắn ảnh vào thẻ (tối đa 200 KB/ảnh), nhập bộ thẻ từ file

## Công nghệ

- TypeScript + Vite, không dùng framework UI
- Firebase: Authentication, Firestore, Hosting
- Cloudflare Workers cho web push
- Test bằng Vitest (thư mục `tests/`)

## Chạy thử ở máy local

```
npm install
npm run dev
```

Cần file cấu hình Firebase của project `bu-recall` trong `src/firebase.ts`.

## Chạy kiểm thử

```
npm test
```

6 file test trong `tests/` kiểm tra thuật toán xếp lịch ôn (scheduler), bộ chấm write-back, nhắc ôn, nhập thẻ và xử lý ảnh.

## Điều mình rút ra

- Đồng bộ dữ liệu theo từng tài khoản qua Firestore rules, không tin dữ liệu phía client.
- Service worker + web push để nhắc ôn ngay cả khi app đã đóng hẳn.
- Hướng cải thiện tiếp: hỗ trợ offline đầy đủ và tách `src/main.ts` thành các module nhỏ hơn.

## Ghi chú

Ảnh sticker trong `public/mabel/` không kèm theo repo này.
