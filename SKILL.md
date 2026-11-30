---
name: agent-workflow
description: Thiết lập và vận hành dự án chạy bằng nhiều phiên Claude Code theo work package: một Orchestrator, Builder cố định theo làn, một Reviewer cố định. Dùng khi khảo sát repo, setup quy trình, lập gói, giao phiếu, duyệt và gộp PR, chuyển giao Orchestrator hoặc khôi phục luồng đang chạy. Also use for multi-session Claude Code orchestration, work packages, builder/reviewer handoff, assignment tickets and merge gates.
---

# Điều phối phiên Claude Code theo work package

Nguồn sự thật của một dự án là `docs/agents.md` của chính dự án (sinh từ [giao thức](references/protocol.md) lúc setup), cộng phần ghi đè trong `CLAUDE.md` và `agent-workflow.json`. Khi dự án đã có `docs/agents.md`, làm theo tệp đó; skill chỉ cung cấp lệnh và mẫu. Mọi lệnh dưới đây là `node <thư mục skill>/scripts/workflow.mjs <lệnh> <target>`.

1. **Khảo sát:** chạy `detect <target>`. Đọc `CLAUDE.md`, `docs/agents.md` nếu có, manifest và CI. Báo bằng chứng và điểm còn thiếu rồi dừng.
2. **Setup:** chạy `setup <target> --project <tên>` để xem trước, rồi thêm `--apply`. Gộp `templates/claude-md-overrides.md` vào `CLAUDE.md`, điền `agent-workflow.json` (làn, model Claude cho từng vai, `enum_style`, `state_write`). Chạy `validate <target>`.
3. **Nhận vai Orchestrator:** chạy `lease <target> acquire orchestrator --holder <session-id>`. Không lấy được khóa thì dừng và báo chủ dự án. Ghi mình vào bảng phiên, đối chiếu sổ event với PR, branch và CI (`status <target>`).
4. **Lập gói:** viết `<workflow_dir>/packages/<id>.yaml` theo [mẫu](assets/package.template.yaml) và [ví dụ](assets/package.example.yaml), chạy `validate` đến khi hết lỗi, đưa file gói lên nhánh chính qua PR.
5. **Giao:** chọn gói trong `assignable_together` của `status`. Dùng lại phiên cố định của làn (`<project>/builder-<n>`, `<project>/reviewer`); chỉ tạo phiên khi vị trí trống hoặc phải tạo lại theo giao thức mục 4. Sinh phiếu bằng `ticket <target> <id> --role builder|reviewer --report-to <session-id>`, gửi đi, chờ `ACK`. Ghi mọi chuyển trạng thái bằng `record`; không sửa sổ event bằng tay.
6. **Duyệt và gộp:** chỉ gộp khi Reviewer `pass` và CI xanh trên đúng head đang gộp. Ghi trạng thái lên nhánh chính theo `state_write` của dự án.
7. **Sự cố:** phiên con chạy sai thì gửi `ORCH →` yêu cầu dừng; không dừng được thì mở điểm chờ người. Không tự sửa quy tắc quyền. Chuyển giao Orchestrator: phiên cũ gỡ khóa và được lưu trữ trước, phiên mới lấy khóa rồi nhắn mọi phiên con đổi `report_to`.
