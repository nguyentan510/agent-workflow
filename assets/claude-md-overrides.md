<!--
Mẫu phần ghi đè cho CLAUDE.md của dự án. Chép vào CLAUDE.md rồi điền.
Phần máy đọc được (enum_style, lanes, models, state_write...) nằm trong agent-workflow.json; hai nơi phải khớp.
-->
## Giao thức tác nhân

Mọi tác nhân làm theo `docs/agents.md` (sinh từ skill agent-workflow, phiên bản ghi ở dòng đầu tệp). Mục dưới đây ghi đè phần được phép ghi đè; phần còn lại theo `docs/agents.md`.

### Model và phiên

| Vai | Tên phiên | Model | Effort |
| --- | --- | --- | --- |
| Orchestrator | `<project>/orchestrator` | <model Claude> | <effort> |
| Builder | `<project>/builder-1..3` (làn A, B, C) | <model Claude> | <effort> |
| Reviewer | `<project>/reviewer` | <model Claude> | <effort> |

Không dùng model ngoài Claude cho vai nào. Đổi bảng này là quyết định của chủ dự án.

### Ngôn ngữ và cách viết

- Thuật ngữ: <ví dụ: theo `docs/glossary.md`>.
- Enum: <snake_case | kebab-case>, khớp `enum_style` trong `agent-workflow.json`.
- Tiêu đề mục của ghi chú bàn giao và báo cáo Reviewer: <giữ mặc định | bảng đổi tên; không đổi số mục hay thứ tự>.

### Ghi trạng thái lên nhánh chính

<direct | pr>, khớp `state_write`. Danh sách file được đẩy thẳng (nếu `direct`): <đường dẫn>.

### Ngưỡng và giới hạn

- Tạo lại phiên Builder sau <N> gói, Reviewer sau <N> lượt duyệt, hoặc ngay khi phiên tự tóm tắt ngữ cảnh.
- `max_returns` mặc định: <n>.
- Máy đo hiệu năng: <mô tả>; khóa đo: `perf`.
