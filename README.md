# agent-workflow

Skill điều phối nhiều coding agent theo work package với ba vai: Orchestrator, Builder và Reviewer. Dùng được với Claude Code, Codex và các runtime đọc chuẩn Agent Skills.

## Cấu trúc

| Đường dẫn | Nội dung |
| --- | --- |
| `SKILL.md` | Các bước agent thực hiện |
| `references/protocol.md` | Giao thức đầy đủ: vai, trạng thái, ledger, verify, review, merge |
| `assets/` | Mẫu package, ví dụ, mẫu handoff/review, `docs/agents.md` cho dự án |
| `scripts/workflow.mjs` | CLI Node.js không cần dependency |

## Lệnh

```bash
node scripts/workflow.mjs detect <target>            # khảo sát repo, chỉ đọc
node scripts/workflow.mjs setup <target> [--apply]   # xem trước / tạo .agent-workflow
node scripts/workflow.mjs validate <target>          # kiểm package, DAG, scope, ledger
node scripts/workflow.mjs status <target>            # trạng thái và gói sẵn sàng giao
node scripts/workflow.mjs record <target> event.json # ghi một event vào ledger
```

Cần Node.js 18 trở lên và Git.

## Test

```bash
node --test tests/workflow.test.mjs
```
