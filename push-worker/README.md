# BU Recall — Máy chủ push (Cloudflare Workers, miễn phí)

Máy chủ nhỏ này gửi thông báo nhắc ôn mỗi ngày theo giờ đã chọn trong app, kể cả khi app đã đóng hẳn trên iPhone.
Chạy trên gói miễn phí của Cloudflare Workers + KV, lịch kiểm tra mỗi 15 phút.

Tài liệu này viết theo giao diện Cloudflare hiện hành (kiểm tra lại ngày 04/10/2026):
menu trái gồm **Build → Compute → Workers & Pages** và **Storage & databases → KV**.

## Bước 1 — Tạo cặp khóa VAPID (trên laptop)

Chạy lệnh này trong CMD:

```bat
npx web-push generate-vapid-keys
```

Kết quả cho 2 dòng: `Public Key` và `Private Key`. Giữ lại cả hai.

- Public Key: điền vào app BU Recall và vào Cloudflare.
- Private Key: CHỈ điền vào Cloudflare ở dạng Secret. Không gửi cho ai.

## Bước 2 — Tạo Worker trên Cloudflare

1. Vào dash.cloudflare.com, đăng nhập tài khoản miễn phí.
2. Ở menu trái, vào **Build → Compute**.
3. Chọn **Workers & Pages**.
4. Bấm **Create application** → **Create Worker**.
5. Đặt tên `bu-recall-push` → **Deploy**.
6. Mở worker vừa tạo → **Edit code** → xóa hết code mẫu → dán toàn bộ file `worker.js` trong thư mục này → **Deploy** (hoặc Save and Deploy).

## Bước 3 — Tạo KV và gắn vào Worker

1. Ở menu trái, vào **Storage & databases → KV**.
2. Bấm **Create namespace**, đặt tên `bu-recall-subs`.
3. Quay lại **Build → Compute → Workers & Pages**, mở worker `bu-recall-push`.
4. Vào **Settings → Bindings** → **Add binding** → chọn **KV namespace**.
5. Variable name điền đúng: `SUBS`. Chọn namespace `bu-recall-subs` → Save → Deploy nếu được hỏi.

## Bước 4 — Điền khóa vào Worker

Trong worker `bu-recall-push`: **Settings → Variables and Secrets** → **Add variable**.

Giao diện thêm biến hiện ô **Key** và ô **Value**; bên phải ô Value có ô tick **Secret** — biến nào tick Secret thì bị ẩn như mật khẩu, không tick là Text thường. Giữ **Production** được chọn (Previews bỏ trống).

Thêm lần lượt 3 biến (bấm **+ Add** để thêm dòng mới):

- Key `VAPID_PUBLIC_KEY`, Value dán Public Key — **không** tick Secret.
- Key `VAPID_PRIVATE_KEY`, Value dán Private Key — **tick Secret**.
- Key `VAPID_SUBJECT`, Value `mailto:baouyhaha@gmail.com` — **không** tick Secret.

Xong bấm **Add variable and deploy**.

## Bước 5 — Bật lịch chạy (cron)

Trong worker: **Settings → Triggers** → **Add Cron Trigger**:

```text
*/15 * * * *
```

## Bước 6 — Lấy Worker URL và cấu hình trong app

Worker URL dạng: `https://bu-recall-push.<tên-miền-con>.workers.dev` (xem ở trang tổng quan của worker).

Trên iPhone, mở BU Recall từ icon Màn hình chính → Cài đặt → mục "Thông báo đẩy":

1. Điền Worker URL và VAPID Public Key.
2. Bấm Lưu cấu hình push.
3. Bấm Đăng ký nhận push (cấp quyền thông báo khi được hỏi).
4. Khóa màn hình điện thoại, rồi bấm Gửi push thử để kiểm tra.

Giờ nhắc lấy theo mục "Nhắc ôn tập" trong Cài đặt; đổi giờ trong app sẽ tự cập nhật lên máy chủ khi app mở.

## Nhắc thêm khi có thẻ đến hạn

Ngoài nhắc cố định mỗi ngày theo giờ đã chọn (mặc định 20:00), worker còn hỗ trợ nhắc thêm khi thẻ vừa đến hạn — ví dụ thẻ "Kiểm tra sau 30 phút" tới giờ ôn lại.

Cách hoạt động:

- Trong app, vào **Cài đặt → Thông báo đẩy (khi đóng app)** và bật **"Nhắc thêm khi có thẻ đến hạn"** (mặc định bật; chỉ có tác dụng sau khi thiết bị đã đăng ký push).
- Khi app đang mở, app tự gửi tới endpoint `POST /due` của worker: địa chỉ nhận push của thiết bị, `dueCount` (số thẻ đang đến hạn), `nextDueAt` (mốc đến hạn sớm nhất sắp tới), số thẻ sẽ đến hạn tại mốc đó và múi giờ. App gửi khi mở app/tải dữ liệu, sau khi tạo/xoá/đánh giá thẻ và định kỳ mỗi 15 phút khi app đang mở.
- Nếu tắt tuỳ chọn trong app, app gửi `dueCount: 0` để worker ngừng nhắc thêm.
- Cron của worker vẫn chạy mỗi 15 phút. Worker gửi nhắc đến hạn khi đã có thẻ đến hạn (gồm cả thẻ vừa chạm `nextDueAt`), nhưng chống spam như sau:
  - Tối thiểu **60 phút** giữa hai lần nhắc đến hạn.
  - Chỉ nhắc lại khi số thẻ đến hạn tăng so với lần nhắc trước, hoặc đã qua **2 giờ** kể từ lần nhắc trước.
  - Không gửi trong **giờ yên lặng 23:00–07:00** theo múi giờ của thiết bị.
  - Nếu nhắc cố định 20:00 vừa gửi trong vòng **30 phút**, worker bỏ qua nhắc đến hạn lần đó để tránh trùng.
- Nội dung nhắc đến hạn: **"Bạn có X thẻ đến hạn ôn tập rồi"** (X là số thẻ đến hạn worker đang biết).

Khi cập nhật tính năng này lên worker đang chạy: chỉ cần thay toàn bộ code `worker.js` bằng bản mới rồi **Deploy**. Không cần tạo lại KV, không cần thêm Secret và không cần đổi cron `*/15 * * * *`.

## Ghi chú

- iPhone cần iOS 16.4+ và app phải được Thêm vào Màn hình chính, mở từ icon thì mới đăng ký push được.
- Nếu đổi điện thoại hoặc xóa app khỏi màn hình chính, đăng ký lại push trong Cài đặt.
- Máy chủ chỉ biết giờ nhắc + múi giờ + địa chỉ nhận thông báo của thiết bị; nội dung học tập không đi qua máy chủ này.
