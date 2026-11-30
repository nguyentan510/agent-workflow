<!--
Báo cáo Reviewer: <workflow_dir>/review/<id>.md cho lượt 1, <id>.r<n>.md cho lượt n ≥ 2.
Tên khác mẫu này làm CI kiểm owns báo lỗi; không tạo file duyệt thứ hai cho cùng lượt.
Đúng tám mục, mỗi mục một tiêu đề cấp hai, đúng thứ tự. Mục rỗng ghi "-".
-->
# Review <id> r<n>

ticket_id: <ticket_id>
package_revision: <revision>

## verdict

<pass | returned> tại `<reviewed_head, sha đầy đủ>`

## verify_rerun

| id | lệnh | mã thoát |
| --- | --- | --- |
| <id> | `<lệnh>` | <mã thoát Reviewer tự chạy trong checkout sạch> |

## ci

<green | red | pending | unchecked>@<sha mà CI đã chạy>

## done_check

| mục done | kết quả | bằng chứng |
| --- | --- | --- |
| <trích từ file gói> | <pass | fail | not_verified> | <lệnh, mã thoát, đường dẫn hoặc dòng log; không có bằng chứng thì không ghi pass> |

## scope_check

- Lệnh: `git diff --name-status <merge-base>..<reviewed_head>`
- File ngoài owns hoặc trong out_of_scope: <danh sách | ->
- Ca thử hoặc ngưỡng bị nới: <không | mô tả>

## blocking

- <đường dẫn>: <lỗi buộc trả lại>

## non_blocking

- <ghi chú không chặn gộp>

## unchecked

- <điều chưa kiểm và lý do>
