# Agent Scope

> Scan. Inspect. Carry.

[English](README.md) · [简体中文](README.zh-CN.md)

在你的设备上扫描和探索 coding agent sessions：查看时间线、subagents、tool calls 和 usage，然后把 session 携带到另一台电脑继续工作。

Agent Scope 是一个本地运行的只读 session viewer，不需要账号，也不依赖托管服务。

<p align="center">
  <img src="screenshots/overview.png" alt="Agent Scope 概览" width="100%">
</p>

<p align="center"><sub>概览页面：activity horizon、agent mix、model roster，以及 work / span 指标。</sub></p>

## 功能

### Session inventory

- 自动发现本地 Codex、Claude Code 和 GitHub Copilot session 文件。
- 按 agent、状态、model、workspace 和更新时间浏览 sessions。
- 区分 active sessions、archived sessions 和 sub-agent sessions。
- 汇总展示 activity、model 使用情况、session 大小、event 数量，以及估算的 `work / span` 比例。

### Session inspection

- 查看 workspace、model、branch、source 和 agent role 等标准化 metadata。
- 按时间顺序查看以下 timeline event：
  - user messages；
  - assistant responses；
  - tool calls 和 tool outputs；
  - command execution；
  - skill listings；
  - provider-specific events 和 unknown events。
- 在 session 内搜索，并按 event type 过滤。
- 在独立的 detail dialog 中查看较长的 event payload。
- 提取 referenced files、modified files 和 executed commands。
- 当源 session 记录了相关信息时，展示 token usage 和 context-window 数据。
- 保留 unknown event types，不静默丢弃新格式的数据。

### Session handoff

`Fork` 流程可以帮助你把 session 携带到另一台电脑：

1. 下载原始 session 文件。
2. 使用 AirDrop、共享文件夹、`scp` 或其他可信方式传输。
3. 把文件放入目标电脑上 agent 的原生 session 目录。
4. 使用 provider 自带的 CLI 恢复，例如：

   ```bash
   codex resume <session_id>
   ```

对于同一局域网内的设备，也可以使用临时浏览器 handoff link。

## 支持的来源

默认扫描以下目录：

| Source | 默认目录 | 状态 |
| --- | --- | --- |
| Codex | `~/.codex/archived_sessions`<br>`~/.codex/sessions` | Supported |
| Claude Code | `~/.claude/projects` | Supported |
| GitHub Copilot | `~/.config/github-copilot`<br>`~/Library/Application Support/Code/User/globalStorage/github.copilot-chat` | Experimental |

JSONL 是主要输入格式。只有文件名看起来与 session 相关时才会读取 JSON 文件，例如包含 `session`、`chat` 或 `conversation`。

不同 agent 的 session 格式各不相同，也可能随版本变化。解析器会尽量容错，并保留无法识别的 record 供检查。

## 快速开始

要求：

- Python 3.10 或更高版本

```bash
git clone https://github.com/Adrian-Fang/agent-scope.git
cd agent-scope

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

python main.py
```

然后在浏览器中打开 <http://127.0.0.1:8765>。

开发服务器使用 Flask debug mode，源码变化后会自动 reload。

### 命令行参数

```bash
python main.py --host 127.0.0.1 --port 8765
```

如果希望同一局域网内的另一台电脑访问 browser handoff：

```bash
python main.py --host 0.0.0.0
```

请只在可信网络中使用。当前应用不提供 authentication。

### 添加额外扫描目录

设置 `SESSION_ROOTS` 可以添加目录或单个 JSONL/JSON 文件。多个路径使用当前平台的路径分隔符（macOS/Linux 使用 `:`，Windows 使用 `;`）。

```bash
SESSION_ROOTS="/path/to/sessions:/path/to/export.jsonl" python main.py
```

## `work / span` 指标

概览页面包含一个面向设备使用者的 stress indicator：

```text
estimated active work time / total session span time
```

active work time 根据 event timestamps 估算，超过十分钟的间隔会被视为 idle time。它只是一个轻量、有趣的 heuristic，不代表 productivity、CPU usage、model quality 或人的实际工作量。并行 session 和不同 provider 的 timestamp 行为都可能影响结果。

当前标签是刻意设计得轻松一些：

| 比例 | Label |
| --- | --- |
| `< 10%` | `Benevolent, agents breathe.` |
| `10–30%` | `Considerate, a healthy rhythm.` |
| `30–50%` | `Focused, a steady pace.` |
| `50–70%` | `Demanding, wheels stay hot.` |
| `≥ 70%` | `Tyrant, no time off.` |

## 隐私与安全

- session 文件在本地读取；Agent Scope 不会将它们上传到云端服务。
- 建立索引和浏览 session 不会修改源文件。
- session payload 可能包含 prompts、source paths、commands、credentials 或其他敏感信息。请按照保护原始文件的标准保护此应用。
- 默认 bind address 是 `127.0.0.1`。
- 绑定到 `0.0.0.0` 会向局域网暴露应用，只应在可信网络中使用。
- browser handoff link 保存在内存中，30 分钟后过期，但它不是 authentication mechanism。

## 项目结构

```text
agent-scope/
├── app.py
├── main.py
├── session_analyzer.py
├── templates/
│   └── index.html
└── static/
    ├── app.js
    ├── style.css
    └── img/
```

| 文件 | 职责 |
| --- | --- |
| `app.py` | Flask application factory、本地 JSON API、下载和 handoff links |
| `main.py` | 开发服务器入口和命令行参数 |
| `session_analyzer.py` | 文件发现、provider 检测、解析、标准化和统计 |
| `templates/index.html` | 页面 shell 和静态布局 |
| `static/app.js` | 概览、session timeline、搜索、过滤、dialog 和 handoff UI |
| `static/style.css` | visual system、响应式布局和组件样式 |

## 开发检查

当前还没有自动化测试套件。对本地修改，最小的检查方式是：

```bash
python -m py_compile app.py main.py session_analyzer.py
node --check static/app.js
git diff --check
```

## Roadmap

- 在不修改原始 session 的前提下标记或隐藏无关 event。
- 对比原始 session 和清理后的展示结果。
- 分析 context-window 组成和 token 随时间的增长。
- 随 provider 格式逐渐明确，增加更多 provider adapters。

## 项目状态

Agent Scope 仍是一个早期的本地工具。Provider 的 session storage formats 并不是稳定的 public APIs，因此 Codex、Claude Code 和 Copilot 更新文件格式后，解析行为可能需要调整。
