# FiberCircle • Pudge Testnet

## Render Free, Neon PostgreSQL và router công khai

[Render Free](https://render.com/docs/free) ngủ sau 15 phút không có truy cập. Trong thời gian đó bộ lập lịch dừng, thời hạn trên mạng vẫn tiếp tục. Chỉ dùng cho thử nghiệm. Khi dịch vụ thức dậy, đợi /health trả JSON rồi chạy bước kiểm tra. Dữ liệu được lưu trên Neon. Theo dõi giới hạn miễn phí của cả hai dịch vụ. Dùng SQLite cho local khi không đặt DATABASE_URL.

1. [Triển khai Blueprint trên Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fntudatit%2Fcell-route) từ nhánh `main`. Chọn Free ở Ohio và đặt `DATABASE_URL` trong phần biến bí mật của Render bằng URL PostgreSQL pooled của Neon có TLS. Dùng database dành cho Testnet và tài khoản có quyền tạo schema `fibercircle`. Không đưa URL vào Vercel, Git hoặc biến có tiền tố `VITE_`. Blueprint dùng một instance, không gắn ổ đĩa, không tự triển khai khi push. Nếu Render yêu cầu thanh toán, dừng trước khi xác nhận.
2. Giữ `COORDINATOR_WEB_ORIGIN=https://cellroute.vercel.app` hoặc đổi sang origin HTTPS của portal. Docker image có sẵn trình xác minh chữ ký invoice từ Fiber. Không cần cấu hình RPC của fnn hay khóa ví trên Render.
3. Sau khi dịch vụ sẵn sàng, từ `portal/fibercircle` thay hostname bằng tên do Render cấp rồi chạy với Node 24.

```powershell
$env:FIBERCIRCLE_TESTNET_HOST="your-service.onrender.com"
$env:PORTAL_ORIGIN="https://cellroute.vercel.app"
node infra/testnet/configure.mjs --managed
```

4. Khi kiểm tra Testnet, danh sách công khai và CORS thành công, nhập các biến trong `data/hosting/portal.env` vào Vercel Production rồi build lại portal. Xóa cả `VITE_FIBER_HUB_MULTIADDR` và `VITE_FIBER_HUB_PUBKEY` để dùng Bracer qua WSS. Để chọn Bottle, dùng đúng cặp address và pubkey trong [routers.json](../../apps/web/src/routers.json). Đổi router không chuyển số dư giữa các kênh.
5. Kiểm tra trang `/fibercircle/circles` trong cửa sổ riêng tư. Yêu cầu tới `/v1/public-circles` phải trả JSON từ Render. Tạo một vòng công khai bằng ví Testnet rồi kiểm tra từ ví thứ hai và sau khi khởi động lại dịch vụ.

[Router Testnet](https://www.fiber.world/docs/quick-start/network-resources) yêu cầu tối thiểu 500 CKB cho mỗi kênh. Kết nối WSS và tạo invoice chưa cấp thanh khoản. Cần kênh có đủ số dư gửi và khả năng nhận trước khi trả tiền.

### Kiểm tra cục bộ

Từ `portal/fibercircle`, chạy `npm run ci:build:coordinator` và `cargo build --locked --manifest-path infra/invoice/Cargo.toml`. Từ `portal`, chạy `node scripts/check-circle-runtime.mjs bracer --verify` hoặc thay `bracer` bằng `bottle` với Chrome. Bài thử tạo, xác minh, tải lại và hủy invoice chưa thanh toán.

Biên nhận [giao dịch qua Bracer](../../deployments/public-router.json) ghi số tiền bằng shannon. Chạy `node verify-router.mjs` từ `portal/fibercircle` trên máy có hai node gốc để đối chiếu trạng thái và phí mà không chuyển thêm tiền.

## Tùy chọn tự vận hành Hub và máy chủ

Dùng Linux với ổ đĩa bền vững, Node 24, Docker Compose v2 và một bản ghi DNS A trỏ về máy chủ. Cho phép TCP 80 và 443 đến Caddy. Các cổng RPC 8227, 8230, 8081 và WebSocket nội bộ 8229 chỉ nghe trên loopback. Không dùng chung máy này với dịch vụ khác đang giữ cổng 80 hoặc 443.

1. Từ thư mục `portal/fibercircle`, cài fnn Testnet v0.10.1 theo [hướng dẫn Hub](../hub/README.md) và [cấu hình dịch vụ](../hub/fnn.service). Dùng ví Testnet riêng. Giữ bản sao an toàn của khóa và dữ liệu kênh. Kiểm tra listener `/ip4/127.0.0.1/tcp/8229/ws` và RPC `127.0.0.1:8227`. Caddy ở bước tiếp theo cung cấp WSS.
2. Chạy các lệnh sau trên máy chủ sau khi thay hostname. Không đặt bí mật fnn vào môi trường Vite.

```sh
export FIBERCIRCLE_TESTNET_HOST=fiber.example.org
export PORTAL_ORIGIN=https://cellroute.vercel.app
node infra/testnet/configure.mjs
docker compose --env-file data/hosting/server.env -f infra/testnet/compose.yml config --quiet
docker compose --env-file data/hosting/server.env -f infra/testnet/compose.yml up --build -d
node infra/testnet/configure.mjs --check
```

3. Sao chép các biến công khai trong `data/hosting/portal.env` vào đúng môi trường Vercel, tắt `VITE_CIRCLE_SAMPLE_ONLY` và build lại portal. URL coordinator trỏ thẳng đến HTTPS của máy chủ. Caddy chuyển /health và /v1/* đến coordinator. / chỉ nhận yêu cầu nâng cấp WebSocket. Bước kiểm tra xác nhận JSON, CORS và WSS. Cần kiểm tra thêm bắt tay Fiber và thanh khoản giữa các thành viên trước khi thanh toán.
4. Kiểm tra bằng tab ẩn danh ở /fibercircle/circles. Một ví tạo vòng, ví khác mở liên kết /fibercircle/discover/<id>, xác nhận điều khoản, xác minh ví, kết nối Fiber và gửi yêu cầu. Chủ vòng duyệt ở mục thành viên. Vòng cũ mặc định chỉ qua lời mời. Bật công khai bằng tài khoản chủ vòng. Chỉ tên vòng, điều khoản, địa chỉ chủ vòng, trạng thái và số lượng đã duyệt được công khai.
5. Sao lưu SQLite bằng cơ chế backup SQLite và giữ các volume coordinator-data, tls-data, tls-config qua mỗi lần cập nhật. Dữ liệu fnn ở /var/lib/fnn có vòng đời riêng. Không khởi chạy nhiều bản fnn cùng khóa. Giới hạn lưu lượng trên reverse proxy trước khi cho phép đăng ký rộng rãi.

## Tạo ba vòng sau khi dịch vụ online

Trên máy vận hành tin cậy, dùng Node 24 và chạy `npm ci` trong portal/fibercircle. Chép duy nhất portal.env về data/hosting trên máy đó. Chạy lệnh đầu để xem trước. Lệnh thứ hai đăng công khai ba vòng trên Testnet, không cấp vốn, không gửi giao dịch và không tự duyệt thành viên.

```sh
node infra/testnet/seed.mjs
node --env-file=data/hosting/portal.env infra/testnet/seed.mjs --publish
```

Khóa gốc của ba tài khoản thử nghiệm nằm ở `data/hosting/organisers.testnet.key` trên máy chạy lệnh. Đây là file nhị phân nhạy cảm. Chỉ chạy trên ổ đĩa mã hóa có phân quyền riêng, giữ bản sao an toàn và không đưa lên Git, Vercel hoặc máy chủ công khai. Không dùng các khóa này cho Mainnet. Lệnh tái sử dụng vòng cùng tên còn công khai của cùng chủ vòng trên cùng hostname. Nếu đã ẩn vòng, đổi tên hoặc mất khóa, kiểm tra trước khi chạy lại để tránh tạo bản sao. Ví JoyID khác không có quyền quản lý thay các tài khoản này.

Để quản lý đơn sau khi đăng, dùng cùng portal.env và khóa gốc. Chạy lệnh dưới để kiểm tra danh sách. Thay `--pending ID` bằng `--approve ID LOCK_HASH` hoặc `--reject ID LOCK_HASH` cho đúng một đơn đã xem xét. Công cụ không bảo lãnh thay thành viên.

```sh
node --env-file=data/hosting/portal.env infra/testnet/seed.mjs --pending ID
```

## Kiểm thử và giới hạn

- Chạy `npm run ci:build:coordinator` và `node verify-round.mjs` để đọc lại code cell và 10 giao dịch kỳ 1. Đối chiếu Paid và Success ở cả hai đầu của bốn hóa đơn trong deployments/round-1.json. L1 chỉ ghi hash hóa đơn.
- Từ portal, với dev server tại 127.0.0.1:5174, chạy `node scripts/check-circle-signing.mjs`. Chrome ký secp256k1 với cell giả lập, không phát giao dịch. Dùng `node scripts/check-circle-runtime.mjs` khi có hub Pudge loopback 18227/18229 để tạo, khôi phục và hủy hóa đơn chưa thanh toán trong profile Chrome tạm.
- Kiểm thử CKB-VM theo job fibercircle trong .github/workflows/ci.yml. 23 giao dịch dùng khóa thử nghiệm, 5 kỳ không vỡ hụi và tài khoản tài trợ phí riêng. Bước cuối trả phần bảo đảm và dự trữ của vault. Cell trạng thái đóng vẫn tồn tại, capacity của nó không được rút.
- Luồng ký một ví trên web chỉ hỗ trợ kỳ 1 bằng CKB với phí và hoa hồng bằng 0. Các kỳ tiếp theo cần giao dịch phối hợp chữ ký và đầu vào bổ sung khi khoản trả thấp hơn dung lượng tối thiểu của cell. Không dùng bài thử VM làm biên nhận đã rút tiền thật.
- Trên điện thoại thật, chọn JoyID Testnet và kiểm tra đăng nhập, đổi ví, tải lại, đóng popup, hủy ký và xem phí trước khi xác nhận. Chỉ mở vòng có tiền sau khi xác minh đầy đủ đường hoàn trả và khả năng thanh toán của các kênh.
