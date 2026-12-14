# CellRoute · Rà soát CKB Portal

Mục tiêu của bản mặc định là giúp người dùng kiểm tra trạng thái CKB, quản lý tài sản và xem trước thao tác cần ký. Trang chủ ưu tiên ví, chuyển CKB và tra cứu giao dịch. Các chức năng cần máy chủ hoặc node riêng có vị trí và trạng thái riêng.

## Phạm vi từng thành phần

| Thành phần | Vai trò và quyết định |
| --- | --- |
| `portal/src/App.tsx`, `components`, `pages` | Router, điều hướng và giao diện. Explorer, tài liệu và hướng dẫn đọc được trước khi kết nối ví. Các thao tác với tài sản của người dùng vẫn cần signer. |
| `portal/src/utils`, `hooks`, `features` | CCC đọc trạng thái ví và Cell, chuẩn bị giao dịch và xác định mạng. Giữ kiểm tra deployment token, Spore, iCKB, RGB++ và SSRI. Các inspector dùng nguồn dữ liệu và cấu hình riêng, cần kiểm tra mạng ngay trên từng công cụ. |
| `portal/src/auth`, `api`, `rust-service/src` | Dịch vụ Rust cung cấp xác thực, theo dõi giao dịch, indexer và đơn hàng. Activity Log chỉ bao gồm giao dịch dịch vụ đã ghi nhận. My Assets phụ thuộc đồng bộ indexer. Khi thiếu dữ liệu, kiểm tra trực tiếp bằng Explorer hoặc Live Cells. |
| `portal/src/fiber-wasm`, `pages/fiberops`, `pages/checkout` | Giữ hóa đơn, định tuyến, kênh và đối soát. Node trình duyệt có danh tính riêng. Không suy ra trạng thái thanh toán chỉ từ việc tạo hóa đơn. Nhóm Fiber chỉ hiện khi mạng tương thích và mainnet đã được bật nếu cần. |
| `contracts` | Giữ mã hợp đồng, manifest, bài thử CKB-VM và công cụ triển khai độc lập. Simple Lock cần manifest và chỉ có trong bản labs. |
| `portal/fibercircle` | Ứng dụng Testnet trong mục Apps của portal. Trang `/fibercircle` dùng chung menu, thanh trên và router. Dùng ví CCC của portal. Coordinator xác thực chữ ký JoyID hoặc CKB secp256k1 và quản lý dữ liệu nhóm. Trang mẫu chỉ dùng dữ liệu mô phỏng. |
| `scripts`, `docs/evidence` | Giữ công cụ xác minh và bằng chứng lịch sử. Dữ liệu phát lại trong kiểm thử chỉ chứng minh hành vi phần mềm với đầu vào đó. |

## Các quyết định sản phẩm

- Bỏ AI Copilot, Two Node Lab và Playground khỏi router và mục lục. Giữ mã nguồn tách rời để người phát triển có thể tham khảo. Thay đổi này không vô hiệu hóa API AI/MCP ở dịch vụ Rust.
- Giữ Sign Message vì chữ ký có thể được kiểm tra ngoài chuỗi. Xóa kết quả cũ khi nội dung thay đổi và hiển thị kết quả xác minh thực tế.
- Store Data cần xem trước chủ sở hữu, mạng, số byte, capacity và phí. Thay đổi nội dung hoặc phí sẽ hủy bản xem trước. Dữ liệu công khai có thể tồn tại trong lịch sử chuỗi.
- Loại tùy chọn tự thanh toán ở Merchant. Chỉ node trình duyệt được yêu cầu hủy hóa đơn do chính nó tạo. Hóa đơn do dịch vụ phát hành dùng mã đơn hàng và tài khoản phát hành khi đối soát.
- Cấu hình cách ly trang Fiber nằm ở `src/utils/routes.ts`. Khi thêm đường dẫn cần cập nhật đồng thời Vercel, Nginx, `public/_headers` và kiểm thử điều hướng qua hai môi trường.

## Kiểm tra trong thư mục portal

| Lệnh | Mục đích |
| --- | --- |
| `npm run build` | Kiểm tra TypeScript và tạo bản mặc định trong dist. |
| `npm test` | Kiểm thử logic, phạm vi log và cấu hình. |
| `npm run test:e2e -- --reporter=line` | Kiểm tra bản dist trên cổng 4197 sau khi build. Có thể đặt PLAYWRIGHT_CHANNEL=chrome nếu dùng Chrome cài sẵn. |
| `npm run test:e2e:labs` | Tạo dist-labs, kiểm tra manifest Simple Lock và các công cụ dành cho phát triển. |
| `npm run test:e2e:mainnet` | Build lại dist với cấu hình mainnet và kiểm tra giao diện. Build lại bản mặc định trước khi chạy các bài testnet. |

## Giới hạn xác minh

Đây là rà soát cấu trúc, mã và hành vi portal. Kiểm thử giao diện không xác nhận ví thật đã ký, giao dịch đã được ghi vào block hoặc hóa đơn đã được thanh toán. Trước khi triển khai cần đối chiếu mạng của RPC, dịch vụ Rust và node Fiber, rồi kiểm tra bằng ví thử nghiệm với dịch vụ thực.
