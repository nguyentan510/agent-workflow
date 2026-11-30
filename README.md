# agent-workflow

Skill điều phối dự án chạy bằng nhiều phiên Claude Code: một Orchestrator, Builder cố định theo làn, một Reviewer cố định. Phiên bản 2.0.0.

## Cấu trúc

| Đường dẫn | Nội dung |
| --- | --- |
| `SKILL.md` | Các bước agent thực hiện |
| `references/protocol.md` | Giao thức chung; `setup` sinh `docs/agents.md` của dự án từ tệp này |
| `assets/` | Mẫu gói, ví dụ, mẫu bàn giao, mẫu báo cáo Reviewer, mẫu ghi đè cho `CLAUDE.md` |
| `scripts/workflow.mjs` | CLI Node.js không cần dependency |
| `tests/` | Bộ test `node:test` |

Dự án ghi đè cách viết ở hai nơi: `CLAUDE.md` (văn xuôi) và `agent-workflow.json` ở root repo (máy đọc được).

## Lệnh

```bash
node scripts/workflow.mjs detect <target>
node scripts/workflow.mjs setup <target> --project <tên> [--apply]
node scripts/workflow.mjs validate <target>
node scripts/workflow.mjs status <target>
node scripts/workflow.mjs record <target> event.json
node scripts/workflow.mjs ticket <target> <id> --role builder|reviewer --report-to <session-id>
node scripts/workflow.mjs lease <target> acquire|release|show <name> --holder <session-id>
```

Cần Node.js 18 trở lên và Git.

## Test

```bash
node --test tests/workflow.test.mjs
```
