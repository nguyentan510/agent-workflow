# Giao thức tác nhân (agent-workflow 2.0.0)

Giao thức cho dự án chạy bằng nhiều phiên Claude Code: một Orchestrator, các Builder theo làn và một Reviewer. Skill quy định **cấu trúc**: có những mục nào, theo thứ tự nào, điều kiện nào. Dự án ghi đè **cách viết** (ngôn ngữ, kiểu enum, tên tiêu đề, ngưỡng) theo mục 1.

Tên file, khóa, enum và mã lỗi viết tiếng Anh. Mô tả viết tiếng Việt.

## 1. Nguồn sự thật và lớp ghi đè

| Dữ liệu | Nguồn duy nhất |
| --- | --- |
| Cách làm | `docs/agents.md` của dự án, sinh từ tệp này lúc setup, ghi phiên bản skill ở dòng đầu |
| Ghi đè dạng văn xuôi: ngôn ngữ, thuật ngữ, tên tiêu đề, model, ngưỡng | `CLAUDE.md` của dự án, theo mẫu `claude-md-overrides.md` |
| Ghi đè máy đọc được: `project`, `workflow_dir`, `enum_style`, `lanes`, `models`, `state_write`, `session_reset` | `agent-workflow.json` ở root repo |
| Việc được giao | File gói `<workflow_dir>/packages/<id>.yaml`, không đổi sau khi giao (mục 6) |
| Trạng thái gói | Sổ event `<workflow_dir>/events.jsonl` (mục 13); bảng trong file trạng thái chỉ để hiển thị |
| Dữ liệu Git và CI | Nhà cung cấp Git/CI, đối chiếu theo SHA đầy đủ và run ID |

Dự án được ghi đè: ngôn ngữ của thuật ngữ, `enum_style` (`snake` hoặc `kebab`), tên tiêu đề của ghi chú bàn giao và báo cáo Reviewer, model và effort (chỉ model Claude), ngưỡng, cách ghi nhánh chính. Dự án **không** được ghi đè: số mục và thứ tự mục, hai điều kiện gộp (mục 10), quy tắc không nới ca thử hay ngưỡng để qua `verify`, quy tắc một Orchestrator (mục 3).

Nâng phiên bản skill: so `docs/agents.md` với `references/protocol.md` mới, đưa thay đổi vào qua PR, cập nhật `skill_version` trong `agent-workflow.json`. `validate` cảnh báo khi hai phiên bản lệch.

## 2. Vai và phiên cố định

Năm vị trí cố định. Vị trí giữ môi trường; phiên trong vị trí thay được (mục 4).

| Vị trí | Tên phiên | Số lượng | Giữ giữa các gói | Làm mới mỗi gói |
| --- | --- | --- | --- | --- |
| Orchestrator | `<project>/orchestrator` | 1 | Ngữ cảnh điều phối | Đọc lại file trạng thái, sổ event và GitHub khi mở phiên |
| Builder | `<project>/builder-1`, `-2`, `-3` | 1 mỗi làn (`lanes[0..2]`) | Container, store gói, trình duyệt, thư mục đệm | Ngữ cảnh hội thoại; nhánh `wp/<id viết thường>` mới từ nhánh chính |
| Reviewer | `<project>/reviewer` | 1 | Container và các bộ cài | Ngữ cảnh hội thoại; checkout sạch đúng head; chạy lại `verify` từ đầu |

- Gói đang làm ghi trong bảng phiên (mục 3) và sổ event, không ghi trong tên phiên. Gói `sequential` chạy trên `builder-<sequential_slot>` (mặc định `builder-1`) khi không gói nào khác đang chạy.
- **Giữ môi trường, không giữ suy nghĩ.** Reviewer cố định vẫn kiểm độc lập vì mỗi lượt checkout sạch tại đúng head và chạy lại `verify`. Lời dặn "bỏ qua ngữ cảnh cũ" trong phiếu không tách được ngữ cảnh, nên mục 4 đặt giới hạn tạo lại phiên.
- Mọi vai dùng model Claude theo `models` của dự án. Không đưa model ngoài Claude vào vai nào; `validate` báo `CROSS_MODEL`.
- Bù rủi ro Builder và Reviewer cùng model bỏ sót cùng loại lỗi:
  - Reviewer chỉ đọc file gói, diff và ghi chú bàn giao đã commit; không đọc hội thoại hay tin nhắn của Builder.
  - `done_check` phải có bằng chứng cho từng mục; mục không có bằng chứng ghi `not_verified`, không ghi `pass`.

| Vai | Được ghi | Không được |
| --- | --- | --- |
| Orchestrator | File gói, sổ event, file trạng thái, nhật ký, điểm chờ người | Viết mã sản phẩm; gộp khi thiếu một trong hai điều kiện |
| Builder | Đường dẫn trong `owns`, `adr_path` được cấp, ghi chú bàn giao | Ghi ngoài `owns`; nới ca thử hay ngưỡng; tự chọn số ADR |
| Reviewer | Báo cáo `<workflow_dir>/review/<id>[.r<n>].md` đúng mẫu tên | Sửa mã; gộp; tạo file duyệt thứ hai cho cùng lượt |

## 3. Một Orchestrator và bảng phiên

Chỉ một phiên giữ vai Orchestrator. Bảo đảm bằng **khóa trên remote**, không bằng bảng trong file markdown (hai phiên có thể cùng đọc thấy "trống" rồi cùng ghi):

```
node <skill>/scripts/workflow.mjs lease . acquire orchestrator --holder <session-id>
node <skill>/scripts/workflow.mjs lease . show orchestrator
node <skill>/scripts/workflow.mjs lease . release orchestrator --holder <session-id>
```

Khóa là ref `refs/heads/agent-lease/<project>/<name>`. Tạo ref không `--force` là thao tác nguyên tử: phiên thứ hai nhận `acquired: false` kèm người đang giữ. Chỉ người giữ được gỡ; khóa của phiên đã mất chỉ chủ dự án gỡ (`git push <remote> --delete <ref>`).

Bảng phiên nằm trong file trạng thái của dự án (ví dụ `build/state.md`), Orchestrator cập nhật mỗi khi giao, nhận báo cáo hoặc đổi phiên:

| Vai | ID phiên | Làn | Gói đang làm | Trạng thái |
| --- | --- | --- | --- | --- |
| Orchestrator | `<session-id>` | - | - | `active` |
| Builder | `<session-id>` | A | `WP-K1-02` | `working` |

Quy tắc:

1. Trước khi làm bất cứ việc điều phối nào, phiên nhận vai Orchestrator lấy khóa `orchestrator`, rồi ghi mình vào bảng với trạng thái `active`. Không lấy được khóa thì dừng và báo chủ dự án.
2. Chuyển Orchestrator: phiên cũ dừng giao việc, gỡ khóa, ghi `archived` vào bảng và được lưu trữ **trước** khi phiên mới lấy khóa. Phiên mới nhắn mọi phiên con trong bảng một tin `ORCH →` đổi `report_to` (mục 7).
3. Trước khi tạo phiên con, liệt kê các phiên có tiền tố tên `<project>/`. Vị trí nào đã có phiên đang chạy thì dùng lại, không tạo thêm.
4. Chỉ nhắn, dừng hay lưu trữ phiên có tiền tố tên `<project>/` và có trong bảng phiên. Claude Code chưa có tag phiên trong tài liệu, nên tiền tố tên là dấu nhận dạng.

## 4. Vòng đời phiên

**Mở đầu mỗi gói**, Builder và Reviewer làm đúng thứ tự (xóa trước, cài sau, để bước xóa không xóa mất bản cài):

1. `git fetch <remote>`; Builder tạo nhánh `wp/<id viết thường>` từ `<remote>/<base_branch>`, Reviewer checkout detached tại `head_sha` của phiếu;
2. `git clean -ffdx -e <thư mục đệm>` (store gói, trình duyệt, đệm dựng nằm ngoài repo hoặc được loại trừ);
3. cài theo lockfile (ví dụ `pnpm install --frozen-lockfile`);
4. ghi `setup_seconds` (từ lúc nhận phiếu tới khi cài xong) vào ghi chú bàn giao hoặc báo cáo.

**Tạo lại phiên.** Theo tài liệu Claude Code, phiên cloud tự tóm tắt ngữ cảnh khi gần đầy; bản tóm tắt có thể mang thông tin của gói trước. Vì vậy vị trí được thay phiên mới khi gặp điều kiện nào đến trước:

- phiên đã tự tóm tắt ngữ cảnh (`session_reset.on_auto_compaction`);
- Builder đã làm `session_reset.builder_max_packages` gói (mặc định 3);
- Reviewer đã duyệt `session_reset.reviewer_max_reviews` lượt (mặc định 5);
- phiên hỏng, hoặc máy ảo bị thu hồi (mở lại thấy môi trường trống).

Giá trị mặc định là điểm khởi đầu; chỉnh theo `setup_seconds` và chi phí mỗi gói ghi lại được. `/clear` làm mới ngữ cảnh trong cùng phiên cloud; khi chủ dự án chạy được `/clear` cho phiên con thì dùng nó thay cho tạo lại.

**Môi trường dựng sẵn.** Dùng setup script của môi trường cloud để cài sẵn công cụ, store gói, trình duyệt và thư viện hệ thống. Script chạy ở phiên đầu, sau đó filesystem được chụp lại và phiên mới dùng lại bản chụp; nhờ vậy tạo lại phiên không phải cài lại từ đầu. Việc cài giữa phiên không sang được phiên khác.

**Phiên con chạy sai** (trùng vai, sai gói, không nghe lệnh):

1. Orchestrator gửi `ORCH → <id>: dừng` kèm lý do, rồi ghi phiên đó là `stopping` trong bảng;
2. phiên con dừng thì Orchestrator ghi `archived` và lưu trữ nó;
3. không dừng được, hoặc công cụ dừng bị bộ kiểm quyền chặn: mở điểm chờ người để chủ dự án dừng tay. Orchestrator **không** sửa quy tắc quyền của chính nó để vượt qua.

**Lưu trữ** phiên cố định chỉ khi đóng mốc, khi tạo lại theo các điều kiện trên, hoặc khi phiên hỏng. Không lưu trữ Reviewer sau mỗi lần gộp, không lưu trữ Builder vì làn tạm hết gói.

## 5. Vòng đời gói

Enum viết theo `enum_style` của dự án; bảng dưới dùng `snake`.

```
pending → assigned → submitted → in_review → (returned → submitted)* → passed | awaiting_ci | ready_to_queue → queued → merged
              ↘ blocked | needs_decision ↗                     * → cancelled
```

| Chuyển trạng thái | Điều kiện |
| --- | --- |
| `pending → assigned` | File gói đã lên nhánh chính; `depends` đã `merged`; human gate đã mở; không trùng làn, không chồng scope với gói đang chạy. Cần `base_sha`. |
| `assigned / returned → submitted` | Builder bàn giao PR, `head_sha`, ghi chú bàn giao và mã thoát thật. |
| `submitted → in_review` | Orchestrator đọc lại head của PR, gửi phiếu cho Reviewer. `review_round` tăng 1. |
| `in_review → returned` | Lỗi thuộc phạm vi Builder. Tăng `return_count`; hết `max_returns` thì chuyển `needs_decision`. |
| `in_review → awaiting_ci / passed / ready_to_queue` | Reviewer `pass` tại đúng head đã review. `passed` khi CI đã xanh trên đúng head. |
| `awaiting_ci / queued → returned` | CI hoặc hàng đợi báo lỗi cần Builder sửa. Tăng `ci_return_count`. |
| `* → submitted` (trước `merged`) | Head đổi. Verdict cũ mất hiệu lực. |
| `passed / queued → merged` | Nhà cung cấp xác nhận đã gộp, có `merge_sha`. |
| `* → blocked / needs_decision` | Ghi `reason` và `resume_to`. Gói vẫn giữ scope. |
| `blocked / needs_decision → resume_to` | `resume_to` chỉ là trạng thái ngay trước khi dừng, bước hợp lệ kế tiếp của nó, hoặc `assigned` để giao lại. Mọi điều kiện của bước đó vẫn được kiểm. |
| `* → cancelled` | Bỏ gói, ghi `reason`. Trạng thái cuối, giải phóng scope. |

`package_revision` chỉ đổi khi giao lại (`→ assigned`); khi đó bộ đếm trả lại đếm từ 0. Giao lại cùng revision giữ nguyên bộ đếm. Mọi SHA là SHA đầy đủ.

## 6. File gói

Mẫu `package.template.yaml`, ví dụ `package.example.yaml`. Orchestrator điền đủ, chạy `validate`, rồi đưa file gói lên nhánh chính **trước** khi giao. Sau khi giao, file gói không đổi; muốn đổi phạm vi, tiêu chí hay lệnh kiểm thì ghi `needs_decision`, xuất bản revision mới và giao lại. Trạng thái không nằm trong file gói.

- `owns`, `out_of_scope`, `reads`: đường dẫn tương đối, tên tệp hoặc thư mục kết thúc bằng `/`. `out_of_scope` nằm trong một thư mục `owns` là loại trừ một phần, hợp lệ; bao trọn một mục `owns` là lỗi.
- Scope của gói gồm `owns` và `adr_path`. Hai gói chỉ chồng scope khi phần giao nhau không bị `out_of_scope` của gói nào loại trừ.
- `lane`: một làn trong `lanes`, hoặc `sequential`. Mỗi làn một gói chạy một lúc; gói `sequential` chạy một mình.
- `verify`: mỗi mục `{id, cwd, shell, run, source, status}`; `status` là `confirmed`, `proposed` hoặc `unavailable`.
- `done`: mỗi mục có `criterion` và `evidence`; luôn có "không file nào ngoài owns bị đổi".

## 7. Phiếu giao việc

Sinh bằng lệnh, không viết tay:

```
node <skill>/scripts/workflow.mjs ticket . <id> --role builder|reviewer --report-to <session-id của Orchestrator>
```

Phiếu mở bằng đúng câu: "Bỏ qua ngữ cảnh của gói trước; chỉ dựa vào phiếu này và file gói." Sau đó là **tám mục, đúng thứ tự, mục rỗng ghi `-`**: `1. identity`, `2. goal`, `3. scope`, `4. context`, `5. round_context`, `6. done_when`, `7. ask_before`, `8. report`.

- Mục 1 có `ticket_id` (`<id>-<role>-r<n>-v<version>`), `session`, `package_revision`, `round`, `branch`, `lane`, và `base` (Builder) hoặc `head_sha` (Reviewer).
- Mục 8 có khóa bắt buộc `report_to: <session-id của Orchestrator>`. Không dựa vào phiên cha.
- Phiên con trả lời `ACK <ticket_id>` cho `report_to` ngay khi nhận. Không có ACK trong thời hạn dự án đặt thì Orchestrator gửi lại **cùng** phiếu; cùng `ticket_id` nghĩa là cùng việc, phiên con không làm lần hai.
- Mỗi lần mở phiên, Orchestrator đối chiếu sổ event với PR, branch và CI trên GitHub, không chỉ trông vào tin nhắn: tin nhắn có thể đến phiên đang nghỉ hoặc phiên đã chuyển giao.

Orchestrator gửi phiên con:

```
ORCH → <id> [r<n>]: <yêu cầu một câu>
reason: <nguyên nhân đã kiểm>
do: <các bước>
constraints: <không rebase, không force-push, không nới ca thử...>
```

## 8. Báo cáo về Orchestrator

Dòng đầu cố định: `<ROLE> <id> r<n>: <status>`. Builder: `submitted` | `blocked` | `needs_decision`. Reviewer: `pass` | `returned`.

Các dòng sau đủ mọi khóa, đúng thứ tự, không có nội dung ghi `-`:

```
ticket: <ticket_id>
pr: <link | ->
commit: <sha đầy đủ>
verify: <id>=<mã thoát>; ...
ci: <green | red | pending | unchecked>@<sha CI đã chạy>
blocking: <mỗi lỗi một dòng | ->
decisions: <câu hỏi đóng cho Orchestrator | ->
unchecked: <điều chưa kiểm | ->
detail: <đường dẫn ghi chú bàn giao hoặc báo cáo Reviewer>
```

- Mã thoát là số thật đã chạy. `ci` luôn kèm SHA mà CI đã chạy, vì head có thể đổi sau khi duyệt.
- Reviewer chỉ ghi `pass` khi đã đọc CI trên cùng commit; CI chưa xong thì ghi `pending`.
- Tin nhắn chỉ trỏ tới chi tiết; nội dung dài nằm trong file đã commit, để báo cáo không mất khi tin nhắn đi lạc.

## 9. Ghi chú bàn giao và báo cáo Reviewer

- Ghi chú bàn giao `<workflow_dir>/handoff/<id>.md`: năm mục theo `handoff.template.md` (`done`, `decisions`, `uncertain`, `measurements`, `how_to_verify`). `measurements` luôn có `setup_seconds`.
- Báo cáo Reviewer `<workflow_dir>/review/<id>.md` (lượt 1) hoặc `<id>.r<n>.md` (lượt n ≥ 2): tám mục theo `review.template.md` (`verdict`, `verify_rerun`, `ci`, `done_check`, `scope_check`, `blocking`, `non_blocking`, `unchecked`).
- File thêm vào nhánh gói phải đúng mẫu tên. Gặp file lạ, Orchestrator chạy lệnh kiểm owns của dự án trước khi quyết giữ hay gỡ.

## 10. Gộp và CI

Chỉ gộp khi **cả hai**: Reviewer `pass` và CI xanh trên **đúng head đang gộp**. Nếu nhánh chính đã đổi phần mã sau lần CI xanh, merge nhánh chính vào nhánh gói, chờ CI chạy lại, rồi mới gộp. Commit chỉ chạm các file trạng thái (mục 11) không tính là đổi phần mã.

- Không rebase, không force-push, không sửa lịch sử nhánh người khác.
- CI đỏ: tìm nguyên nhân gốc; lỗi runner chạy lại tối đa một lần; không tắt hay bỏ qua ca thử.
- Không nới ca thử hay ngưỡng để qua `verify`.

| Bằng chứng | Điều kiện |
| --- | --- |
| Review | `(pr, package_revision, reviewed_head)` trùng việc đang xét |
| CI | Đủ required checks, run ID hợp lệ, SHA CI chạy trùng head đang gộp (hoặc merge group của hàng đợi) |
| Quyền | Quyền gộp và approvals được nhà cung cấp thỏa mãn |

Nhánh chính không có branch protection thì hai điều kiện gộp chỉ dựa vào kỷ luật của Orchestrator; ghi điều này vào file trạng thái để chủ dự án biết.

## 11. Ghi trạng thái lên nhánh chính

Dự án chọn trong `CLAUDE.md` và `state_write` của `agent-workflow.json`:

| Cách | Khi dùng | Điều kiện |
| --- | --- | --- |
| `direct`: Orchestrator đẩy thẳng | Nhanh, không chờ CI | Chỉ các file trong `state_paths` (file trạng thái, nhật ký, sổ event, điểm chờ người). CI bỏ qua lần đẩy chỉ chạm các file này (ví dụ `paths-ignore`). Nhánh chính phải cho phép đẩy thẳng. |
| `pr`: qua pull request | Nhánh chính bắt buộc PR, hoặc dự án muốn duyệt mọi thay đổi | Chậm thêm một vòng CI cho mỗi lần ghi |

File gói luôn đi qua PR vì nó là hợp đồng của việc được giao. Lệnh kiểm owns đọc `owns` từ nhánh chính, nên file gói phải lên nhánh chính trước khi giao và không đổi khi nhánh gói đang mở.

## 12. Đo hiệu năng

- Mọi phép đo hiệu năng và bản dựng nghiệm thu chạy dưới khóa `perf`, lần lượt. Quy tắc áp cho **cả Builder và Reviewer**.
- Mỗi phiên cloud chạy trên máy ảo riêng, nên khóa phải dùng chung giữa các phiên: `lease . acquire perf --holder <session-id>`, đo, rồi `release`.
- Mỗi lần đo ghi `lscpu` và `free`. Số đo nghiệm thu chỉ so được khi cùng loại máy.

## 13. Sổ event

`<workflow_dir>/events.jsonl`, mỗi dòng một event JSON, chỉ nối thêm. Không sửa tay dòng cũ; sai thì ghi event mới. Sổ này khác với sổ chi phí của dự án (nếu có).

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `event_id`, `at` | `record` tự điền | Định danh, thời điểm |
| `package_id`, `package_revision` | Có | Gói và revision đang áp dụng |
| `expected_revision` | Có | Số event đã có của gói; lệch nghĩa là report cũ hoặc trùng |
| `review_round` | Có | Tăng 1 khi chuyển `in_review` |
| `operation_id` | Có | Khóa cho tác vụ với nhà cung cấp (tạo PR, gộp) |
| `from`, `to` | Có | Trạng thái trước và sau, viết theo `enum_style` |
| `actor`, `ticket_id` | Không | Phiên ghi event, phiếu liên quan |
| `base_sha` | Khi `assigned` | Commit gốc |
| `head_sha` | Khi `submitted`, `in_review` và từ `awaiting_ci` tới `queued` | Từ `awaiting_ci` phải trùng head đã review |
| `merge_sha` | Khi `merged` | SHA nhà cung cấp trả về |
| `human_gate_approved_by` | Khi giao gói có `human_gate` | Người duyệt |
| `reason` | Khi `blocked`, `needs_decision`, `cancelled` | Lý do |
| `resume_to` | Khi `blocked`, `needs_decision` | Trạng thái quay lại |
| `evidence` | Khi `awaiting_ci`, `passed`, `ready_to_queue`, `merged` | Đường dẫn, URL PR, run ID |

| Lệnh | Tác dụng |
| --- | --- |
| `validate <target>` | Kiểm cấu hình, model, file gói, DAG, scope và phát lại sổ event. Exit 1 nếu có lỗi. |
| `status <target>` | Trạng thái từng gói, phiên phụ trách, lý do chờ; `ready_to_assign`, `ready_conflicts`, `assignable_together`. |
| `record <target> <event.json \| ->` | Khóa sổ, kiểm event theo trạng thái hiện tại rồi nối thêm. |
| `ticket <target> <id> --role … --report-to …` | Sinh phiếu giao việc tám mục. |
| `lease <target> acquire\|release\|show <name> --holder …` | Khóa dùng chung giữa các phiên (mục 3, 12). |

File gói viết bằng tập con YAML: mapping, list dạng khối hoặc `[a, b]`, chuỗi, số nguyên, `true`/`false`/`null`, comment. Không dùng anchor, block scalar `|`/`>` hay flow map.

## 14. Dừng và hỏi chủ dự án

Cần tài khoản hoặc giấy phép; cần xem hoặc nghe; cần đổi ngưỡng hoặc phạm vi; thao tác không hoàn tác được; số đo trái với giả định thiết kế; không lấy được khóa `orchestrator`; không dừng được phiên con. Ghi vào file điểm chờ người của dự án, không tự trả lời.

## 15. Tài liệu đối chiếu

- [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web) (`/clear`, auto-compaction, máy ảo tạm dừng và thu hồi)
- [Cloud environments](https://code.claude.com/docs/en/cloud-environments) (setup script, bản chụp môi trường)
- [Permissions](https://code.claude.com/docs/en/permissions), [permission modes](https://code.claude.com/docs/en/permission-modes)
- [Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging), [sub-agents](https://code.claude.com/docs/en/sub-agents)
- [Git push](https://git-scm.com/docs/git-push), [Git clean](https://git-scm.com/docs/git-clean)
- [GitHub required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks), [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)
