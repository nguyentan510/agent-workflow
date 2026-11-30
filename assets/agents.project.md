# Quy trình agent

Repo này điều phối coding agent theo work package với ba vai: Orchestrator, Builder và Reviewer. Quy trình đầy đủ nằm trong skill `agent-workflow` (`references/protocol.md`). Tệp này chỉ ghi phần áp dụng cho repo; sửa nó khi dự án chốt lựa chọn khác.

## Vị trí

| Dữ liệu | Đường dẫn |
| --- | --- |
| Cấu hình đã xác nhận | `.agent-workflow/project.json` |
| Work package | `.agent-workflow/packages/<id>.yaml`; tệp bắt đầu bằng `_` là mẫu |
| Ledger trạng thái | `.agent-workflow/ledger.jsonl`; chỉ Orchestrator ghi, qua lệnh `record` |
| Mẫu handoff và review | `.agent-workflow/templates/` |

## Lệnh

Chạy từ root repo, `<skill>` là thư mục của skill:

- `node <skill>/scripts/workflow.mjs validate .`: kiểm package, DAG, scope và toàn bộ ledger.
- `node <skill>/scripts/workflow.mjs status .`: trạng thái từng gói và các gói sẵn sàng giao.
- `node <skill>/scripts/workflow.mjs record . event.json`: kiểm rồi ghi một event vào ledger.

## Quy tắc chính

- Builder chỉ sửa tệp trong `owns`; `out_of_scope` luôn thắng. Gặp việc thuộc `ask_before` thì dừng và hỏi.
- Reviewer dùng phiên mới, checkout sạch detached tại đúng `head_sha`, chạy lại mọi lệnh `verify`.
- Head của PR đổi thì verdict cũ mất hiệu lực, gói quay lại `submitted`.
- Chỉ ghi `merged` khi nhà cung cấp Git xác nhận và có merge SHA.
- Áp dụng chỉ dẫn gần thư mục thay đổi nhất (`AGENTS.md`, `CLAUDE.md`).
