# agent-workflow

Skill điều phối dự án chạy bằng nhiều phiên Claude Code. Phiên bản 3.0.0.

GitHub là nguồn sự thật duy nhất. Gói việc là một file YAML trên nhánh chính, trạng thái là trạng thái PR, còn cổng gộp là các required check. Không có sổ trạng thái hay khóa riêng.

## Cấu trúc

| Đường dẫn | Nội dung |
| --- | --- |
| `SKILL.md` | Các bước agent thực hiện |
| `references/protocol.md` | Giao thức; `init` chép thành `docs/agents.md` của dự án |
| `assets/package.example.yaml` | Ví dụ file gói |
| `assets/claude-md.md` | Mẫu mục `CLAUDE.md`, gồm bảng Ủy quyền |
| `assets/agent-workflow.yml` | Workflow cổng gộp: job `scope` và `review-gate`, chạy cả trong merge queue |
| `assets/pull_request_template.md` | Mẫu mô tả PR của Builder |
| `assets/claude-settings.json` | Danh sách lệnh được phép cho `.claude/settings.json` |
| `scripts/workflow.mjs` | CLI Node.js không dependency |
| `examples/simulate.mjs` | Mô phỏng trọn vòng cục bộ: Git và CLI thật, GitHub giả lập |
| `tests/` | Bộ test `node:test` |

## Lệnh

```bash
node scripts/workflow.mjs init <repo> [--apply]
node scripts/workflow.mjs validate <repo>
node scripts/workflow.mjs check-scope <repo> <id | wp/<id>> [--base <ref>] [--head <ref>]
node scripts/workflow.mjs status <repo> [--repo owner/repo] [--pulls <file.json>]
```

Sau `init`, dự án có bản sao CLI ở `.github/agent-workflow.mjs`, nên các phiên không cần thư mục skill. `status` đọc PR qua `gh api`. Cần Node.js 18 trở lên và Git.

## Mô phỏng

```bash
node examples/simulate.mjs
```

Chạy một vòng đủ 14 bước: Orchestrator giao 2 gói song song, CI `scope` chặn file ngoài `owns`, Reviewer duyệt, commit sau khi duyệt làm mất `review-pass`, gộp xong thì gói phụ thuộc chuyển `ready`. Git, `init`, `validate`, `check-scope`, `status` là thật; PR, label, bình luận và job `review-gate` được giả lập (cùng logic với `assets/agent-workflow.yml`). Không cần mạng. `tests/simulate.test.mjs` chạy mô phỏng này và kiểm từng kết quả.

## Test

```bash
node --test
```

## Thay đổi so với 2.0.0

Đã bỏ sổ event và máy trạng thái 13 bước, `record`, `ticket`, `lease`, `detect`, phiên cố định cùng luật tạo lại phiên, `agent-workflow.json`, `enum_style`, các mẫu bàn giao và báo cáo. Thay vào đó, trạng thái suy ra từ PR, cổng gộp do GitHub giữ, và ủy quyền ghi trong `CLAUDE.md`.
