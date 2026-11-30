# Agent protocol

Tên file, khóa, enum và thuật ngữ dùng tiếng Anh. Mô tả và diễn giải viết tiếng Việt.

## Nguồn sự thật

| Dữ liệu | Nguồn |
| --- | --- |
| Quy trình liên vai | Tài liệu này và chỉ dẫn hiện hành của repo |
| Cấu hình dự án đã xác nhận | Project profile của repo, có đường dẫn và bằng chứng từng lựa chọn |
| Hợp đồng công việc | Package YAML tại Git commit đã xuất bản hoặc một revision bất biến của backend |
| Trạng thái điều phối | Ledger do một Orchestrator ghi |
| Dữ liệu Git và CI | Nhà cung cấp Git/CI, đối chiếu với SHA và run ID |

`STATE.md` và log là bản hiển thị từ ledger nếu dự án sử dụng. Gói mới có trạng thái hiệu lực `pending` khi chưa có event. Dùng PR cấu hình hoặc backend được dự án chấp thuận để xuất bản package. Khi thay phạm vi, tiêu chí hoặc lệnh kiểm, xuất bản revision mới, vô hiệu hóa bằng chứng cũ và giao lại.

## Nhận diện và setup

Xác định repository root bằng Git, lấy HEAD và branch của checkout. Xác định target từ yêu cầu người dùng và marker theo đường dẫn. Với monorepo, kiểm thành viên workspace từ manifest gốc và scripts của package đích. So các lockfile ở cùng phạm vi. Nếu mâu thuẫn hoặc thiếu target, ghi `needs_decision`. Remote HEAD lưu cục bộ và branch checkout là gợi ý cho base. Xác nhận base từ cấu hình đã duyệt hoặc metadata nhà cung cấp trước khi giao.

Ghi từng lệnh kiểm ở dạng `{id, cwd, shell, run, source, status}` với repo-relative cwd. Ưu tiên cấu hình đã duyệt, chỉ dẫn theo đường dẫn, CI đúng scope, rồi script và lockfile. Gắn `confirmed` khi đã đối chiếu nguồn, `proposed` khi còn suy luận và `unavailable` khi thiếu lệnh hoặc runtime. Ghi các điều kiện như phần cứng đo, giới hạn mạng, toolchain và quyền. Khảo sát chỉ đọc. Setup xem trước, tạo riêng file thiếu và xử lý nội dung hiện có qua diff có chủ đích.

`setup --apply` tạo các tệp sau nếu chưa có, không ghi đè tệp đã tồn tại:

| Tệp | Nội dung |
| --- | --- |
| `docs/agents.md` | Bản ngắn cho dự án: vị trí dữ liệu, lệnh và quy tắc chính |
| `.agent-workflow/project.json` | Base branch, capability và lệnh kiểm đã xác nhận |
| `.agent-workflow/ledger.jsonl` | Ledger rỗng |
| `.agent-workflow/.gitignore` | Bỏ qua `ledger.lock` |
| `.agent-workflow/packages/_template.yaml`, `_example.yaml` | Mẫu gói và ví dụ đã điền |
| `.agent-workflow/templates/handoff.yaml`, `review.yaml` | Mẫu artifact bàn giao và review |

| Runtime | Chỉ dẫn dự án | Cấu hình agent |
| --- | --- | --- |
| Codex CLI/IDE | `AGENTS.md`, xét `AGENTS.override.md` theo phạm vi | `.codex/agents/*.toml`, model và `model_reasoning_effort` theo cấu hình được hỗ trợ |
| Claude Code | `CLAUDE.md` theo phạm vi | `.claude/agents/*.md`, model, effort, tools và worktree khi có |
| ChatGPT Work hoặc runtime khác | Chỉ dẫn và công cụ thực sự hiện diện | Kiểm khả năng spawn, context mới, quyền, lưu checkpoint và thao tác Git riêng |

Chỉ dẫn gợi ý trong file runtime: “Tuân theo `docs/agents.md` khi điều phối work package. Áp dụng các chỉ dẫn gần thư mục thay đổi.” Kiểm sandbox, quyền PR, quyền review của danh tính, khả năng đọc checks/rulesets, merge, worktree và checkpoint. Khi thiếu khả năng bắt buộc, chuyển giao thủ công tại đúng bước. Ghi `blocked` nếu quy trình chưa đủ điều kiện tiếp tục.

## Vai và giao gói

| Vai | Trách nhiệm | Được ghi |
| --- | --- | --- |
| Orchestrator | Tách mốc, cấp ADR, kiểm phụ thuộc và tranh chấp scope, giao việc, xác minh merge gate | Package, ledger, bản hiển thị trạng thái và human gate |
| Builder | Làm gói, chạy verify, mở hoặc cập nhật PR theo quyền, bàn giao | `owns`, đường dẫn ADR đã cấp và artifact handoff |
| Reviewer | Fresh context, đọc package/diff/handoff, chạy lại verify và kiểm từng tiêu chí | Artifact review và đầu ra tạm phục vụ kiểm tra trong checkout riêng |

Kiểm `depends` không có chu trình, mọi dependency đã `merged`, human gate đã mở và hai gói đang chạy có scope không chồng lấn. `owns` và `out_of_scope` dùng đường dẫn tương đối phân biệt hoa thường như Git, tên tệp chính xác hoặc tiền tố thư mục kết thúc bằng `/`. `out_of_scope` có ưu tiên từ chối: mục nằm trong một thư mục `owns` là loại trừ một phần và hợp lệ; mục bao trọn một mục `owns` là lỗi. Scope của gói gồm `owns` và `adr_path`; hai gói chỉ chồng scope khi phần giao nhau không bị `out_of_scope` của gói nào loại trừ. Gói `lane: sequential` không chạy cùng bất kỳ gói đang chạy nào; gói `parallel` chạy song song với gói `parallel` khác nếu `owns` không chồng lấn. Thêm ADR vào phạm vi được dự án cấp. Bảo vệ cấu hình policy, package revision, workflow và ngưỡng kiểm bằng rulesets/quyền thích hợp. Checkout riêng giúp cô lập thao tác Git, còn quyền ghi cần sandbox, token và CI đủ mạnh.

Giữ mã định danh Builder `<project>/builder/<package-id>`; dùng `wp/<id-lowercase>` theo quy ước dự án. Lưu runtime ID nếu có. Khi phiên mất, giao Builder mới theo cùng định danh logic và khôi phục checkpoint. Mỗi Reviewer mới có suffix `r<n>`, ngữ cảnh mới và checkout sạch detached tại đúng SHA. Lưu bằng chứng ngoài nhánh sản phẩm. Để tránh lặp quy tắc, phiếu giao việc chỉ gồm các tham chiếu sau.

```yaml
role: builder
package_id: WP-K0-01
package_revision: "<revision>"
review_round: 1
branch: wp/wp-k0-01
base_sha: "<sha>"
head_sha: null
prior_review: null
```

## Trạng thái và khôi phục

| Chuyển trạng thái | Điều kiện |
| --- | --- |
| `pending → assigned` | Package revision đã xuất bản. Worktree, base và quyền đã đối chiếu. |
| `assigned / returned → submitted` | Builder bàn giao PR và head SHA, kết quả chạy thật và phạm vi thay đổi. |
| `submitted → in_review` | Orchestrator đọc lại PR head, mở phiên Reviewer mới. |
| `in_review → returned` | Lỗi cụ thể thuộc phạm vi Builder. Tăng `return_count` khi gửi yêu cầu sửa. Nếu đã dùng hết `max_returns`, chuyển `needs_decision`. |
| `in_review → awaiting_ci` | Reviewer pass ở đúng revision và head. Checks đang chờ. |
| `in_review / awaiting_ci → passed` | Direct merge đã đủ review, required checks, approvals và điều kiện nhánh. |
| `in_review / awaiting_ci → ready_to_queue → queued` | Review và các điều kiện đầu vào của queue đã đạt. Provider xác nhận nhận gói và tự kiểm ứng viên tích hợp. |
| `awaiting_ci / queued → returned` | CI hoặc queue báo lỗi cần Builder sửa. Tăng `ci_return_count`, không tính vào `return_count`. |
| `in_review / awaiting_ci / passed / ready_to_queue / queued → submitted` | PR head đổi trước merge. Verdict cũ mất hiệu lực. |
| `passed / queued → merged` | Nhà cung cấp xác nhận PR đã gộp, ghi merge SHA. |
| `* → blocked / needs_decision` | Mất capability, bằng chứng không truy xuất được, hoặc chạm `ask_before`/human gate. Ghi lý do và `resume_to`. Gói vẫn giữ scope. |
| `blocked / needs_decision → resume_to` | `resume_to` chỉ được là trạng thái ngay trước khi dừng, một bước hợp lệ tiếp theo của trạng thái đó, hoặc `assigned` để giao lại. Mọi điều kiện của bước đó vẫn được kiểm như khi không dừng. |
| `* → cancelled` | Bỏ gói, ghi lý do. Trạng thái cuối, giải phóng scope. Gói phụ thuộc vào gói đã hủy phải sửa `depends`. |

`package_revision` chỉ đổi khi giao lại (`→ assigned`). Muốn đổi hợp đồng giữa chừng, ghi `needs_decision` với `resume_to: assigned` rồi giao lại với revision mới; khi đó `return_count` và `ci_return_count` đếm lại từ 0. Giao lại cùng revision thì giữ nguyên bộ đếm, nên `max_returns` không thể vượt bằng cách tạm dừng. Mọi SHA trong ledger là SHA đầy đủ (40 hoặc 64 ký tự hex thường).

Khi PR head thay đổi trước merge, vô hiệu verdict cũ và quay lại `submitted` sau khi kiểm head mới. Tăng số lượt review khi tạo phiên Reviewer mới. Đồng bộ base, CI pending và lỗi runner có bộ đếm riêng với `return_count`. Phân nguyên nhân CI đỏ trong giới hạn truy cập. Lỗi cần sửa quay về Builder. Lỗi runner có thể retry tối đa một lần rồi ghi blocker rõ ràng.

Ghi event với `event_id`, `expected_revision`, `package_id`, `package_revision`, `review_round`, `operation_id`, `from`, `to`, SHA và bằng chứng liên quan. Trước tác vụ tạo PR, enqueue hoặc merge, ghi intent và khóa logic trên gói. Khi timeout hoặc resume, truy vấn nhà cung cấp để tìm tác vụ đã thực hiện trước khi thử lại. So version khi ghi để từ chối report cũ hoặc trùng. Ghi bằng chứng merge rồi mới giải phóng worktree và phạm vi. Chỉ có một writer trong bản thủ công. Một runner nhiều phiên cần lưu trạng thái bền vững và khóa hoặc giao dịch thực sự.

## Ledger

Ledger là `.agent-workflow/ledger.jsonl`, mỗi dòng một event JSON, chỉ nối thêm. Trạng thái của gói là kết quả phát lại các event theo thứ tự. Không sửa tay dòng cũ; sai thì ghi event mới.

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `event_id` | Có (`record` tự sinh) | Định danh duy nhất |
| `at` | Không (`record` tự điền) | Thời điểm ISO 8601 |
| `package_id`, `package_revision` | Có | Gói và revision đang áp dụng |
| `expected_revision` | Có | Số event đã có của gói trước event này; lệch nghĩa là report cũ hoặc trùng |
| `review_round` | Có | Tăng 1 khi chuyển `in_review`, giữ nguyên ở các event khác |
| `operation_id` | Có | Khóa idempotent cho tác vụ với nhà cung cấp (tạo PR, enqueue, merge) |
| `from`, `to` | Có | Trạng thái trước và sau |
| `actor` | Không | Định danh logic của vai ghi event |
| `base_sha` | Khi `to = assigned` | Commit gốc giao cho Builder |
| `head_sha` | Khi `submitted`, `in_review`, `awaiting_ci`, `passed`, `ready_to_queue`, `queued` | Head đang xét; từ `awaiting_ci` trở đi phải trùng head đã review |
| `merge_sha` | Khi `merged` | SHA nhà cung cấp trả về |
| `human_gate_approved_by` | Khi giao gói có `human_gate` | Người đã duyệt |
| `reason` | Khi `blocked`, `needs_decision`, `cancelled` | Lý do |
| `resume_to` | Khi `blocked` hoặc `needs_decision` | Trạng thái sẽ quay lại |
| `evidence` | Khi `awaiting_ci`, `passed`, `ready_to_queue`, `merged` | Danh sách đường dẫn artifact, URL PR, run ID |

Ví dụ:

```json
{"package_id":"WP-K1-02","package_revision":"3f2a91c","expected_revision":0,"review_round":0,"operation_id":"assign-WP-K1-02-1","from":"pending","to":"assigned","actor":"proj/orchestrator","base_sha":"9b1e4d07c3a85f2e6d104b7a9c3e5f8a2b6d0c41"}
```

Lệnh của `scripts/workflow.mjs`, chạy với target là thư mục bất kỳ trong repo:

| Lệnh | Tác dụng |
| --- | --- |
| `validate <target>` | Kiểm mọi package (trường bắt buộc, đường dẫn, `owns` chồng `out_of_scope`, DAG) và phát lại ledger. Exit 1 nếu có lỗi. |
| `status <target>` | Trạng thái, số lượt review/trả về của từng gói, lý do chờ của gói `pending`. `ready_to_assign` là các gói giao được nếu xét riêng; `ready_conflicts` chỉ ra các cặp trong đó loại trừ nhau; `assignable_together` là một nhóm giao cùng lúc được. |
| `record <target> <event.json \| ->` | Khóa ledger, kiểm event theo trạng thái hiện tại rồi nối thêm. Từ chối nếu ledger đang lỗi hoặc package không hợp lệ. |

Package viết bằng tập con YAML: mapping, list dạng khối hoặc `[a, b]`, chuỗi, số nguyên, `true`/`false`/`null` và comment. Không dùng anchor, block scalar `|`/`>` hay flow map. Đặt SHA và revision trong ngoặc kép để không bị đọc thành số.

## Verify, review và merge

Ghi `package_revision`, `base_sha`, `head_sha`, kết quả từng lệnh với exit code thực, artifact và các mục chưa kiểm. Handoff gồm thay đổi, measurements, quyết định và giới hạn. Review ghi verdict `pass` hoặc `returned`, từng tiêu chí, scope, findings và bằng chứng. Reviewer có thể pass phần code/verify khi CI pending. Orchestrator chờ required checks và approvals riêng.

Chạy kiểm scope ghi nhận cả xóa/thêm khi rename, staged, unstaged và untracked ở Builder. Dùng diff commit range từ merge-base tại review; để ý symlink, submodule, đổi kiểu tệp và generated files. Giữ dependency lockfile nếu verify cần; thay đổi lockfile chỉ nằm trong scope được cấp. Đo hiệu năng trên máy quy định và dùng lease/khóa nếu cần phép đo tuần tự.

| Bằng chứng | Điều kiện |
| --- | --- |
| Review | `(pr, package_revision, reviewed_head)` trùng công việc đang xét |
| CI | Danh sách required checks theo repo, tên/app và run ID hợp lệ. Ghi `ci_subject.kind` và `ci_subject.sha` của PR head, test merge commit hoặc merge group |
| Quyền | Quyền merge và required approvals/Code Owner được nhà cung cấp thỏa mãn |
| Direct merge | Branch protection có strict checks và thao tác có điều kiện `expected_head = reviewed_head` |
| Merge queue | Giữ cơ chế kiểm ứng viên tích hợp của provider; với GitHub Actions, required workflow phải chạy cho `merge_group` |

Probe head và rule hiện hành ngay trước thao tác. Dừng ở handoff nếu thiếu bằng chứng required checks hoặc thiếu điều kiện chống race. Khi provider xác nhận đã gộp, cập nhật ledger idempotent. Với squash hoặc rebase theo chính sách gộp của repo, merge SHA có thể khác head SHA. Tránh force-push; đồng bộ nhánh theo quy trình đã duyệt và vô hiệu review khi head thay đổi.

## Đối soát với tài liệu chính thức

- [Agent Skills specification](https://agentskills.io/specification)
- [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) và [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents) và [project memory](https://code.claude.com/docs/en/memory)
- [Git worktree](https://git-scm.com/docs/git-worktree), [Git diff](https://git-scm.com/docs/git-diff)
- [GitHub required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks), [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue), [merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)
