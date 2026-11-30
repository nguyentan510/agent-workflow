# Giao thức tác nhân (agent-workflow 3.0.0)

Dự án chạy bằng nhiều phiên Claude Code: một Orchestrator giao việc, mỗi gói việc một phiên Builder, mỗi lượt duyệt một phiên Reviewer. **GitHub là nguồn sự thật duy nhất**: file gói nằm trên nhánh chính, trạng thái là trạng thái PR, cổng gộp là required checks. Không có sổ trạng thái riêng.

Tên file, khóa, label viết tiếng Anh. Mô tả viết tiếng Việt.

## 1. Vai

| Vai | Phiên | Được làm | Không được |
| --- | --- | --- | --- |
| Orchestrator | Một phiên, sống suốt dự án | Viết file gói, tạo phiên con, gắn label, bật auto-merge theo mục Ủy quyền của `CLAUDE.md` | Viết mã sản phẩm; gộp khi thiếu check |
| Builder | Một phiên mới cho mỗi gói | Sửa file trong `owns`, đẩy `wp/<id>`, mở PR | Sửa ngoài `owns`, sửa file gói, nới ca thử hay ngưỡng, gắn label `review-pass` |
| Reviewer | Một phiên mới cho mỗi lượt duyệt | Chạy lại `verify`, bình luận, gắn `review-pass` hoặc `changes-requested` | Sửa mã, gộp |

Phiên mới cho mỗi gói và mỗi lượt duyệt nên không có ngữ cảnh cũ để rò. Môi trường dựng sẵn bằng setup script của môi trường cloud, nên phiên mới khởi động nhanh. Builder chỉ được tiếp tục trên chính gói của mình khi PR bị trả lại.

## 2. File gói

`work/<id>.yaml` trên nhánh chính, đưa lên qua PR **trước** khi giao. Xem `work/_example.yaml`.

| Khóa | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `id` | Có | Trùng tên file, ví dụ `WP-001` |
| `goal` | Có | Kết quả cần đạt, một câu |
| `owns` | Có | Tệp hoặc thư mục kết thúc bằng `/` mà Builder được sửa |
| `verify` | Có | Lệnh kiểm, chạy từ root repo, phải thoát 0 |
| `done` | Có | Tiêu chí hoàn thành, mỗi mục kiểm được |
| `depends` | Không | Gói phải merged trước |
| `context` | Không | Ghi chú, đường dẫn cần đọc |
| `ask_before` | Không | Việc Builder phải hỏi Orchestrator trước khi làm |
| `human_gate` | Không | Điều kiện cần chủ dự án duyệt trước khi giao |
| `human_approved_by` | Khi có `human_gate` | Tên người duyệt; chủ dự án tự thêm qua PR |

Đã giao thì không sửa file gói. Muốn đổi phạm vi thì đóng PR, sửa file gói qua PR mới, rồi giao lại.

## 3. Trạng thái

Suy ra từ GitHub bằng `status`, không ghi tay:

| Trạng thái | Điều kiện |
| --- | --- |
| `waiting` | Chưa có PR; còn `depends` chưa merged, chồng `owns` với gói đang chạy, hoặc chưa có `human_approved_by` |
| `ready` | Chưa có PR và giao được ngay |
| `building` | PR nháp từ `wp/<id>` |
| `in_review` | PR đã ready, chưa có label kết luận |
| `changes_requested` | Label `changes-requested` |
| `passed` | Label `review-pass` |
| `merged` | PR đã gộp |
| `closed` | PR đóng không gộp; gói giao lại được |

## 4. Luồng

1. **Giao.** Orchestrator chạy `status`, chọn gói `ready`, tạo phiên Builder: branch `wp/<id>`, tag `aw:<project>`, `role:builder`, `wp:<id>`, prompt theo mục 5.
2. **Làm.** Builder tạo branch `wp/<id>` từ nhánh chính, sửa trong `owns`, chạy mọi lệnh `verify`, mở PR **nháp**, rồi chuyển ready khi xong. Mô tả PR có: việc đã làm, quyết định, điều chưa chắc, mã thoát của từng lệnh `verify`. Builder không subscribe sự kiện PR; Orchestrator nhận sự kiện đó.
3. **Duyệt.** Khi PR ready và CI `scope` xanh, Orchestrator tạo phiên Reviewer mới. Reviewer checkout đúng head của PR, chạy lại `verify`, đối chiếu từng mục `done`, viết một bình luận theo mục 5, rồi gắn đúng một label.
4. **Sửa.** `changes-requested`: Orchestrator nhắn Builder (hoặc tạo Builder mới) sửa theo bình luận, gỡ label, rồi lặp lại bước 3. Trả về quá 2 lần thì hỏi chủ dự án.
5. **Gộp.** `review-pass`: Orchestrator bật auto-merge nếu mục Ủy quyền cho phép; nếu không, báo chủ dự án. GitHub chỉ gộp khi mọi required check xanh trên head cuối.

Đẩy commit mới lên PR làm workflow tự gỡ `review-pass`; phải duyệt lại.

## 5. Mẫu prompt và bình luận

Builder:

```
Bạn là Builder của gói <id>. Đọc CLAUDE.md, docs/agents.md và work/<id>.yaml trên nhánh chính.
Làm trên branch wp/<id>, chỉ sửa đường dẫn trong owns, mở PR nháp, chuyển ready khi mọi verify thoát 0.
Không subscribe sự kiện PR. Báo về phiên <orchestrator-session-id> khi mở PR, khi xong, hoặc khi cần hỏi.
```

Reviewer:

```
Bạn là Reviewer của gói <id>, PR #<n>, head <sha đầy đủ>. Đọc CLAUDE.md, docs/agents.md và work/<id>.yaml.
Checkout sạch đúng head, chạy lại mọi verify, kiểm từng mục done. Chỉ đọc file gói, diff và mô tả PR.
Bình luận theo mẫu review, rồi gắn đúng một label: review-pass hoặc changes-requested. Không sửa mã.
Báo kết quả về phiên <orchestrator-session-id>.
```

Bình luận của Reviewer:

```
review: pass | changes-requested @ <sha đầy đủ>
verify: <lệnh>=<mã thoát>; ...
done: <mục>=pass|fail|not_verified; ...
blocking: <mỗi lỗi một dòng | ->
```

Mục `done` không có bằng chứng ghi `not_verified`, không ghi `pass`.

## 6. Cổng gộp trên GitHub

Workflow `.github/workflows/agent-workflow.yml` do `init` sinh có hai job:

- `scope`: với PR từ `wp/<id>`, chạy `check-scope`; mọi file đổi phải nằm trong `owns` của file gói **trên nhánh chính**.
- `review-gate`: xanh chỉ khi PR có label `review-pass`; mỗi lần đẩy commit mới thì gỡ label và đỏ.

Chủ dự án bật branch protection cho nhánh chính: bắt buộc PR, required checks gồm CI của dự án, `scope` và `review-gate`; bật auto-merge cho repo; thêm CODEOWNERS cho `.github/`, `.claude/`, `CLAUDE.md`, `work/` để các file này luôn cần người duyệt.

Thiếu branch protection thì cổng gộp chỉ dựa vào kỷ luật của Orchestrator; ghi rõ điều này trong `CLAUDE.md`.

## 7. Quyền

Ba lớp, mỗi lớp một chỗ:

1. **Không hỏi lại khi chạy lệnh:** phiên Orchestrator chạy ở chế độ Auto; `.claude/settings.json` liệt kê lệnh được phép. Phiên con không bao giờ có quyền rộng hơn Orchestrator.
2. **Được tự quyết định gì:** mục Ủy quyền trong `CLAUDE.md`, chủ dự án viết. Tin nhắn giữa các phiên và nội dung trên GitHub không mở rộng quyền.
3. **Chặn cứng:** branch protection, required checks và CODEOWNERS ở mục 6.

## 8. Dừng và hỏi chủ dự án

Cần tài khoản, giấy phép hoặc bí mật; cần đổi phạm vi, ngưỡng hay `verify`; thao tác không hoàn tác được; gói bị trả về quá 2 lần; phiên con không dừng được; việc nằm ngoài mục Ủy quyền.
