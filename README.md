# Agent Session Analyzer

一个基于 Flask 的本地 session viewer。当前会自动发现：

- Codex：`~/.codex/archived_sessions`、`~/.codex/sessions`
- Claude Code：`~/.claude/projects`

启动：

```bash
/Users/GeeF/base/bin/python main.py
```

如果换一台环境，先安装依赖：

```bash
pip install -r requirements.txt
```

然后打开 <http://127.0.0.1:8765>。

如果 session 存在于其它目录，可以在启动前追加扫描路径：

```bash
SESSION_ROOTS=/path/to/sessions /Users/GeeF/base/bin/python main.py
```

项目结构：

- `main.py`：命令行入口和 server 启动
- `session_analyzer.py`：文件发现、格式解析、统计和信号提取
- `web_app.py`：Flask app factory 和 JSON API
- `templates/index.html`：页面结构
- `static/style.css`：页面样式
- `static/app.js`：页面交互

工具只读本地 session，不会写回或修改源文件。未知事件会以 `Unknown` 类型保留，并可在时间线中展开原始预览。

详情页会在源 session 提供数据时展示 token usage 和 context window；不同 agent 的存储字段不一致，缺失时会显示 `Not available`，不会用文本长度伪造 token 数。
