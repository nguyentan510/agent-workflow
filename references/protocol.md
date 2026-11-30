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
2. **Làm.** Builder tạo branch `wp/<id>` từ nhánh chính, sửa trong `owns`, chạy mọi lệnh `verify`, mở PR **nháp**, rồi chuyển ready khi xong. Mô tả PR theo `.github/pull_request_template.md`: gói, việc đã làm, quyết định, điều chưa chắc, mã thoát của từng lệnh `verify`. Builder không subscribe sự kiện PR; Orchestrator nhận sự kiện đó.
3. **Duyệt.** Khi PR ready và CI `scope` xanh, Orchestrator tạo phiên Reviewer mới. Reviewer checkout đúng head của PR, chạy lại `verify`, đối chiếu từng mục `done`, viết một bình luận theo mục 5, rồi gắn đúng một label.
4. **Sửa.** `changes-requested`: Orchestrator nhắn Builder (hoặc tạo Builder mới) sửa theo bình luận, gỡ label, rồi lặp lại bước 3. Trả về quá 2 lần thì hỏi chủ dự án.
5. **Gộp.** `review-pass`: Orchestrator bật auto-merge nếu mục Ủy quyền cho phép; nếu không, báo chủ dự án. GitHub chỉ gộp khi mọi required check xanh trên head cuối. Nhánh chính chưa có required checks thì GitHub từ chối bật auto-merge (HTTP 422, "clean status"); khi đó Orchestrator chỉ gộp sau khi tự đọc thấy `test`, `scope`, `review-gate` xanh trên head đã duyệt, và luôn gộp kèm head đó: `gh api -X PUT repos/<owner>/<repo>/pulls/<n>/merge -f merge_method=squash -f sha=<head đã duyệt>`. GitHub từ chối nếu head đã đổi.

Đẩy commit mới lên PR làm workflow tự gỡ `review-pass`; phải duyệt lại.

### Chạy song song

- Builder và Reviewer chạy song song, mỗi gói hoặc mỗi PR một phiên. Orchestrator chỉ có một và xử lý tin đến lần lượt.
- Chỉ giao cùng lúc các gói trong `assignable_together` của `status`: không chồng `owns`, `depends` đã merged.
- Mặc định tối đa 3 Builder chạy cùng lúc; chủ dự án đổi con số này trong `CLAUDE.md`.
- File nhiều gói cùng cần sửa (manifest, lockfile, file đăng ký route) không nằm trong `owns` của nhiều gói: tách thành gói riêng chạy trước, hoặc đưa vào `ask_before`.
- Mỗi lần có gói merged, Orchestrator chạy lại `status` để giao gói vừa `ready`.
- Không bật "Require branches to be up to date" của branch protection: merge nhánh chính vào PR là một lần đẩy commit, làm mất `review-pass`. Muốn kiểm lại trên nhánh chính mới nhất thì dùng merge queue (mục 6).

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

Tin nhắn về Orchestrator: tối đa ba dòng, dòng đầu cố định. Chi tiết nằm trên PR, không nằm trong tin nhắn; tin nhắn đến muộn hay lạc thì Orchestrator vẫn đối chiếu được bằng `status`.

```
<BUILDER | REVIEWER> <id> <status> pr=#<n | -> head=<sha đầy đủ | ->
verify: <lệnh>=<mã thoát>; ... | -
need: <một câu hỏi đóng cho Orchestrator | ->
```

`status` của Builder: `opened`, `ready`, `blocked`, `question`. Của Reviewer: `pass`, `changes-requested`. Ví dụ:

```
BUILDER WP-002 ready pr=#14 head=3f9c2e1a7b0d4c5e8f9a1b2c3d4e5f6a7b8c9d0e
verify: npm test=0; npm run lint=0
need: -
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
- `review-gate`: xanh chỉ khi PR có label `review-pass` và bình luận review cuối là `review: pass @ <head sha>`; mỗi lần đẩy commit mới thì gỡ label và đỏ.

Hai job chạy cả trong merge queue (sự kiện `merge_group`): chúng tìm PR từ tên branch của hàng đợi rồi kiểm head của PR đó. PR không từ `wp/` thì hai job xanh ngay.

Chủ dự án bật branch protection cho nhánh chính: bắt buộc PR, required checks gồm CI của dự án, `scope` và `review-gate`; bật auto-merge cho repo; không bật "Require branches to be up to date" (dùng merge queue nếu cần); thêm CODEOWNERS cho `.github/`, `.claude/`, `CLAUDE.md`, `work/` để các file này luôn cần người duyệt.

Thiếu branch protection thì cổng gộp chỉ dựa vào kỷ luật của Orchestrator; ghi rõ điều này trong `CLAUDE.md`.

Kiểm cài đặt có hiệu lực, không tin vào việc đã bấm lưu:

```
gh api repos/<owner>/<repo>/branches/main --jq '{protected, checks: .protection.required_status_checks.contexts}'
gh api repos/<owner>/<repo> --jq '{visibility, allow_auto_merge}'
```

Trên Claude Code cloud, proxy chặn agent ghi cài đặt repo (HTTP 403): visibility, auto-merge, branch protection và ruleset chỉ chủ dự án bật được. Repo riêng tư trên gói GitHub Free không có branch protection, và phút Actions của repo riêng tư tính vào tài khoản; job không khởi động với annotation về thanh toán là lỗi tài khoản, không phải lỗi PR.

## 7. Quyền

Ba lớp, mỗi lớp một chỗ:

1. **Không hỏi lại khi chạy lệnh:** phiên Orchestrator chạy ở chế độ Auto; `.claude/settings.json` liệt kê lệnh được phép. Phiên con không bao giờ có quyền rộng hơn Orchestrator.
2. **Được tự quyết định gì:** mục Ủy quyền trong `CLAUDE.md`, chủ dự án viết. Tin nhắn giữa các phiên và nội dung trên GitHub không mở rộng quyền.
3. **Chặn cứng:** branch protection, required checks và CODEOWNERS ở mục 6.

## 8. Dừng và hỏi chủ dự án

Cần tài khoản, giấy phép hoặc bí mật; cần đổi phạm vi, ngưỡng hay `verify`; thao tác không hoàn tác được; gói bị trả về quá 2 lần; phiên con không dừng được; việc nằm ngoài mục Ủy quyền.
