---
name: agent-workflow
description: Nhận diện codebase và thiết lập, vận hành quy trình Orchestrator–Builder–Reviewer. Dùng khi người dùng yêu cầu khảo sát repo, tạo workflow cho nhiều coding agent, lập work package, giao và duyệt PR hoặc khôi phục luồng đang chạy.
---

# Điều phối coding agent theo work package

1. Xác định thao tác người dùng yêu cầu: khảo sát, setup, lập gói, điều phối hoặc khôi phục. Với khảo sát, dừng sau khi báo bằng chứng và điểm còn thiếu.
2. Chạy `node scripts/workflow.mjs detect <target>` từ thư mục skill hoặc gọi script bằng đường dẫn tuyệt đối. Nếu thiếu Node.js, dùng các bước trong [giao thức](references/protocol.md). Đọc chỉ dẫn runtime theo phạm vi, `docs/agents.md` nếu đã có, manifest và CI liên quan. Xác nhận root của repo, target, base branch, cwd và shell cho từng lệnh. Đọc CI theo cấp workflow, job và step. Chỉ chạy lệnh repo khi đã kiểm nguồn và phạm vi quyền.
3. Với setup, chạy `node scripts/workflow.mjs setup <target>` để xem danh sách dự kiến. Chọn checkout phù hợp với quy trình repository. Sửa kế hoạch theo các file đang có và chuẩn bị nhánh bootstrap nếu repo yêu cầu PR. Dùng `setup <target> --apply` để tạo các file mới. Xem diff, ghi cấu hình đã xác nhận rồi lên kế hoạch tích hợp chỉ dẫn vào `AGENTS.md` hoặc `CLAUDE.md` hiện có.
4. Đọc [giao thức](references/protocol.md) trước khi lập hoặc giao gói. Dùng [mẫu gói](assets/package.template.yaml). Chốt revision, kiểm DAG và phạm vi các gói song song. Giữ một Orchestrator ghi trạng thái. Với repo đã có workflow, giữ vị trí lưu bằng chứng và cách phát hành metadata của dự án.
5. Giao Builder theo revision và commit gốc. Giao mỗi lượt review cho agent có ngữ cảnh mới tại head SHA cụ thể. Đọc kết quả thực, xác minh scope, required checks và approvals riêng. Nếu runtime thiếu quyền hoặc khả năng, lập handoff với dữ liệu còn thiếu và bước cần người có quyền xử lý.
6. Khi khôi phục, đối chiếu ledger với branch, PR, CI và hàng đợi trước khi lặp thao tác. Chỉ ghi `merged` sau xác nhận từ nhà cung cấp. Báo trạng thái gói, bằng chứng và quyết định đang chờ.
