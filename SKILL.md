---
name: agent-workflow
description: Thiết lập và vận hành dự án chạy bằng nhiều phiên Claude Code theo gói việc, lấy GitHub làm nguồn sự thật: một Orchestrator, mỗi gói một Builder mới, mỗi lượt duyệt một Reviewer mới, cổng gộp bằng required checks. Dùng khi setup quy trình, viết gói việc, giao việc, duyệt và gộp PR. Also use for multi-session Claude Code orchestration, work packages, builder/reviewer handoff and merge gates.
---

# Điều phối phiên Claude Code theo gói việc

Giao thức đầy đủ: [references/protocol.md](references/protocol.md); `init` chép nó thành `docs/agents.md` của dự án. Khi dự án đã có `docs/agents.md` và `CLAUDE.md`, làm theo hai tệp đó.

1. **Setup:** chạy `node <skill>/scripts/workflow.mjs init <repo>` để xem trước, rồi thêm `--apply`. Lệnh sinh `docs/agents.md`, `CLAUDE.md` (nếu chưa có), `work/_example.yaml`, `.github/agent-workflow.mjs`, workflow cổng gộp và `.claude/settings.json`; không ghi đè file đã có. Đưa các file này lên nhánh chính qua PR. Nhắc chủ dự án điền mục Ủy quyền trong `CLAUDE.md` và bật branch protection (protocol mục 6). Từ đây mọi lệnh là `node .github/agent-workflow.mjs <lệnh> .`.
2. **Viết gói:** tạo `work/<id>.yaml` theo `work/_example.yaml`, chạy `validate` đến khi hết lỗi, đưa lên nhánh chính qua PR trước khi giao.
3. **Giao:** chạy `status`, chọn gói trong `assignable_together`. Tạo một phiên Builder mới cho mỗi gói (tag `aw:<project>`, `role:builder`, `wp:<id>`), prompt theo protocol mục 5. Không vượt số Builder chạy cùng lúc ghi trong `CLAUDE.md`. Theo dõi sự kiện PR của gói; tin nhắn từ phiên con theo định dạng ba dòng ở protocol mục 5, đối chiếu lại bằng `status`.
4. **Duyệt:** khi PR ready và CI `scope` xanh, tạo một phiên Reviewer mới với số PR và head SHA.
5. **Gộp:** khi có `review-pass`, bật auto-merge nếu mục Ủy quyền cho phép; nếu không thì báo chủ dự án. Không gộp khi required checks chưa xanh. Không bật được auto-merge vì nhánh chưa có required checks thì gộp kèm `sha` của head đã duyệt (protocol mục 4). Cài đặt repo (visibility, auto-merge, branch protection) do chủ dự án bật; kiểm bằng lệnh ở protocol mục 6.
6. **Dừng và hỏi** theo protocol mục 8. Không tự mở rộng quyền, không sửa mục Ủy quyền hay quy tắc quyền.
