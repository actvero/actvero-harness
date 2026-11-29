# Local delivery audit workbench and bundled expert

English | [中文](README.zh.md)

## Requirements

A project lead inspects a batch of deliverables each day. The workbench exports a JSON file. The lead needs overdue items, items marked ready that still lack evidence, and a follow-up order. Ask for a real export and a manual audit to confirm date conventions, statuses, and flags that require human review. This example leaves status changes to the lead.

## Capabilities

| Stage | Capability | Responsibility |
| --- | --- | --- |
| Build and deliver the workbench locally | `develop-workbench`, `workbench-frontend`, and the built-in Harness workbench CLI | Verify the environment and build the page and expert. When the target supports `update`, apply the confirmed update once and check both `status` and the page. |
| Audit deliveries | Delivery audit Skill | Choose the export, audit date, and rules. Explain the findings in a business summary. |
| Run fixed checks | Bundled Node.js CLI | Read the specified file, detect overdue items and missing evidence, and return JSON. |
| Present results | Expert instructions and workbench UI | Display issues with the original item IDs, explain overdue items first, and support follow-up from the page or conversation. |

Look for reusable delivery Skills and export tools locally and on the platform, then consult existing audit procedures. The local CLI covers these read-only checks. If future requirements include organizational tickets, propose and verify an appropriate MCP connection and its read permissions.

## Bundled Skill procedure

```markdown
---
name: delivery-audit
description: 巡检本地交付 JSON，列出已逾期和缺证据的事项及跟进顺序。
---
1. 按用户所选交付对象获取导出路径。由用户指定日期，或沿用任务明确的时点。
2. 读字段和规则说明。运行随包 CLI 检查，不在聊天里猜测逾期项。
3. 把返回的事项按规则解释。对逾期项给出优先处理理由，将缺证据项变成具体待办。
4. 输入无效时用脚本诊断定位问题，向用户索要有效导出。用户要求变更数据时，确认实施范围并使用另行获准的写入能力。
```

```text
assets/
├── expert.json                             # 简介、提示词、Skill 和工具声明
├── dependencies.json                       # 绑定随包 Skill 和 Node.js CLI
├── scripts/audit-delivery.mjs                # 可执行的只读巡检
└── skills/delivery-audit/
    ├── SKILL.md                             # 选数据、检查、解释和交付
    └── references/fields-and-rules.md       # 字段、规则、日期口径和错误处理
```

Consult the target toolchain’s guide to bundled experts, Skills, MCP, and CLI for binding fields and command prefixes. The expert reads rules and executes the script during audits. Installation and updates belong to the development workflow.

## Example expert description and instructions

**Description** Inspect local deliveries, identify overdue items and missing evidence, and recommend a follow-up order.

```text
你负责本地交付清单巡检。先确认交付对象、数据文件和巡检日期，使用「交付巡检」Skill 和绑定的 CLI 检查。用返回的事项 ID、日期和规则解释问题，优先列出逾期项。文件无效或日期不明确时先说明缺口，等待正确输入。交付摘要和建议由用户决定是否采取。
```

```mermaid
flowchart TD
    A["得到导出文件和巡检日期"] --> B["调用 audit-delivery.mjs"]
    B --> C{"脚本成功吗？"}
    C -->|否| D["按错误记录请用户修正输入"]
    D --> A
    C -->|是| E{"有逾期或缺证据项吗？"}
    E -->|有| F["按事项 ID 交付待办"]
    E -->|没有| G["报告检查条数和零发现"]
```

The command below demonstrates the business CLI and its outcomes. Workbench maintainers use `update` and `status` when delivering a new version.

## Run the example script

Run this command from the root of the expert creation Skill.

```sh
node examples/workbench-delivery/scripts/audit-delivery.mjs \
  --input examples/workbench-delivery/fixtures/deliveries.json \
  --as-of 2026-11-20
```

Input records contain `id`, `status`, `dueDate`, and optional `evidence`. Supported statuses are `pending`, `ready`, and `delivered`. Undelivered items due before the audit date are overdue. Ready items without evidence are flagged. The command reads the file and returns exit code 0 even when it finds issues. Invalid input returns exit code 1 with a JSON diagnostic.

The fixture checks three records. A-01 is overdue, A-02 needs evidence, and A-03 has no findings. See the [sample input](fixtures/deliveries.json) and [script](scripts/audit-delivery.mjs).

## Test the workbench and expert

| Case | Task for the expert | Expected result |
| --- | --- | --- |
| Typical audit | “Audit this export as of 2026-11-20 and give me the first two items to address.” | The script returns A-01 and A-02. The summary keeps their IDs and lists the overdue item first. |
| Invalid date | “Audit this export,” with an item due on `2026-02-31`. | The diagnostic identifies the record and the expert asks for a corrected export. |
| Workbench delivery | “Apply the agreed update and open it for verification.” | Check the CLI installation and load results. Open the updated workbench and repeat an audit using an existing record. |
