# Knowledge Island（知屿）

面向课程 PDF 的本地学习知识库原型：阅读原始 PDF、按页标注、记录笔记，并通过课程片段进行可追溯问答。当前检索流程为 BM25 + 本地 BGE-M3 + RRF；若本地向量模型未就绪，会回退到关键词检索。

## 当前实现

- PDF 上传、阅读、翻页、缩放与页码定位。
- `storage/first_markdown` 保存首次整理结果，`storage/second_markdown` 保存个人笔记整理结果；同一文件和提示词可复用首次阅读缓存。
- BM25、BGE-M3 向量召回与 RRF 融合；`/api/retrieval/preview` 可在本机查看证据片段及页码。
- 课件问答、划词翻译与截图问答可调用用户配置的 DeepSeek API。
- PDF 笔记写入本地数据库和批注文件，并更新个人笔记层。
- 中英文界面和本地账号原型。
- PDF 阅读器支持连续课堂录音、跨页归属、导入音频及本地 Qwen3-ASR 转写；确认后保存为按页笔记。
- 登录后进入笔记社区，公开笔记前五页可预览，同群组成员可完整阅读，其他用户可以积分解锁。
- 课程群可按学校、专业和课程创建；管理员生成邀请链接，同学登录后凭链接加入。
- 个人笔记可发布为固定版本的群组快照。收费笔记用积分解锁，重复请求不会重复扣费；退群或撤回后不能再打开。
- 积分账本记录 PDF 上传、不同课件页的笔记分享、获赞和解锁。体验积分每个账号只可领取一次，不接入真实支付。

Reranker 和本地回答模型仍在规划或开发中。课程群与积分功能是单机演示版，尚不包含真实支付或跨设备服务。

## 课程群与积分体验

1. 用本地账号登录，在“课程群组”创建群组，填写学校、专业和课程。
2. 管理员在群组设置中生成邀请链接；其他账号打开链接并登录后，点击“加入群组”。
3. 在 PDF 阅读器保存笔记，再到群组的“共享笔记”选择该笔记和解锁价格并发布。分享同一课件的 5 个不同页码奖励 10 积分；同一页重复发布不重复计分。
4. 群成员可使用积分解锁笔记，每份笔记只扣费一次。上传 5 页 PDF 奖励 10 积分，收到 10 次有效点赞奖励 5 积分。每个账号还可领取一次 10 积分的体验额度。

积分为演示额度；群组链接由管理员重新生成后旧链接失效。解锁只授予该快照的阅读权，不能读取原作者未发布的私有笔记。

## Windows 本地运行

需要 Python 3.11 或更高版本。项目默认监听 `127.0.0.1:8000`。

```cmd
py -m venv .rag-venv
.rag-venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-rag.txt
copy .env.example .env
start.bat
```

在本机 `.env` 中填写自己的 `DEEPSEEK_API_KEY`。如需语义检索，先将 `BAAI/bge-m3` 下载到 `storage/models`；运行时按本地缓存加载。无缓存或依赖时，聊天仍可使用关键词回退。首次准备 CUDA 版 PyTorch 时，请按本机显卡环境选择相应安装包。

浏览器入口：<http://127.0.0.1:8000/main>。进入学习工作台：<http://127.0.0.1:8000/app>。

## 代码结构

| 目录或文件 | 职责 |
| --- | --- |
| `main.py` | FastAPI 应用组装、数据库初始化、PDF 导入与读取、问答接口 |
| `services/auth.py`、`services/web_pages.py` | 本地账号与页面路由 |
| `services/group_sharing.py`、`services/community.py`、`services/credits.py` | 群组、公开笔记、积分与阅读权限 |
| `services/classroom_notes.py`、`services/note_management.py`、`services/note_audio.py` | 按页笔记管理、语音转写及同步 |
| `services/hybrid_retrieval.py`、`services/rag_chain.py` | 混合检索与证据问答 |
| `prompts/` | 独立提示词函数 |
| `static/app.js` | 工作台入口与初始化 |
| `static/workspace/` | 工作台的公共工具、课件管理、问答、阅读器、标注、PDF 导航及样式入口 |
| `static/classroom-recording.js`、`static/workspace-notes.js` | 录音会话与当前页笔记栏 |
| `static/community.*`、`static/courses.*`、`static/profile.*`、`static/groups.*` | 独立页面及交互 |
| `tests/` | 数据与权限回归测试 |

工作台样式由 `static/workspace/styles.css` 固定加载；页面脚本不再动态插入样式表。修改某个业务功能时，优先编辑对应的模块，避免继续向入口文件追加实现。

## 本地检查

```cmd
.rag-venv\Scripts\python.exe scripts\verify_hybrid_retrieval.py
.rag-venv\Scripts\python.exe scripts\evaluate_retrieval.py --retriever keyword --name keyword-baseline
```

检索评测需要先上传课程 PDF，并在 `evaluation/questions.json` 填写人工核对过的问题；格式见 `evaluation/README.md`。检索预览接口不会调用云端模型。普通问答和翻译在配置 API 后会向 DeepSeek 发送必要文本。

## 代码格式与检查

开发环境额外安装 `requirements-dev.txt`。Black 负责代码格式，isort 负责导入顺序；Flake8 检查基础规范，Ruff 检查常见错误与过时写法。四项检查也会在 GitHub Actions 中运行。

```cmd
.rag-venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.rag-venv\Scripts\python.exe -m isort --check-only main.py services prompts scripts tests
.rag-venv\Scripts\python.exe -m black --check main.py services prompts scripts tests
.rag-venv\Scripts\python.exe -m flake8 main.py services prompts scripts tests
.rag-venv\Scripts\python.exe -m ruff check main.py services prompts scripts tests
.rag-venv\Scripts\python.exe -m unittest discover -s tests -v
```

需要自动整理时，先运行 `python -m isort`，再运行 `python -m black`；Ruff 不再重复执行格式化。

## 数据与使用范围

这是**单机原型**。课程群接口使用服务器端会话并检查成员身份；普通课件与其他旧接口仍需完成全面的多用户隔离审查，因此不要直接开放到公网。`storage/`、SQLite 数据库、模型文件、`.env` 和本地生成物均被 Git 忽略；提交前仍应运行 `git status` 检查。

项目结构：`main.py` 为 FastAPI 入口；`services/` 为 PDF 和检索逻辑；`prompts/` 为提示词；`static/` 为前端；`evaluation/` 为人工标注与评测说明。
