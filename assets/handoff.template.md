<!--
Ghi chú bàn giao của Builder: <workflow_dir>/handoff/<id>.md, commit trên nhánh gói.
Đúng năm mục, đúng thứ tự. Mục rỗng ghi "-". Dự án được đổi tên tiêu đề (CLAUDE.md), không đổi số mục hay thứ tự.
Khóa chuẩn của từng mục ghi trong ngoặc: done, decisions, uncertain, measurements, how_to_verify.
-->
# Bàn giao <id> r<n>

ticket_id: <ticket_id>
package_revision: <revision>
base_sha: <sha đầy đủ>
head_sha: <sha đầy đủ>

## Đã làm (done)

- <thay đổi chính, mỗi dòng một ý, có đường dẫn>

## Quyết định đã chọn (decisions)

- <quyết định>: <lý do một câu>

## Chưa chắc (uncertain)

- <điều chưa chắc hoặc chưa kiểm, và vì sao>

## Số đo (measurements)

- setup_seconds: <giây từ lúc nhận phiếu tới khi cài xong theo lockfile>
- <số đo khác, kèm `lscpu`/`free` của máy đo nếu là phép đo hiệu năng>

## Cách kiểm lại (how_to_verify)

| id | lệnh | mã thoát |
| --- | --- | --- |
| <id> | `<lệnh>` | <mã thoát thật> |
