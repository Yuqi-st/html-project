# 实验助手（协作版）

在「实验问答」基础上扩展的 Java 实验学习平台：分步教程 + 动手练习 + 自检 + 先预测再验证 + Java 实验验收台 + 学习进度 + 资料原文查询。课程内容为示例资料。

## 服务端工作台

最终版使用 React、TypeScript、Vite 和 FastAPI。步骤、验收证据、排错记录和反思保存在 SQLite 和私有附件目录中。每位学生登录后访问自己的记录。实验开始时绑定资料版本，后来发布新版也能继续查看原实验及当时使用的原文。

Windows 发布包已预编译前端。装好 Python 3.12 后先把 ZIP 完整解压，再双击解压目录里的 `start.cmd`。首次启动需要联网安装后端依赖，看到 `Lab Assistant is ready` 后会自动打开浏览器。也可以手动打开窗口打印的网址。关闭命令窗口会停止服务。仅从源码启动时需要 Node.js 24，用 PowerShell 运行下面的命令。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npm run build
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

默认地址为 <http://127.0.0.1:8000>。使用 `start.cmd` 时，如果 8000 端口已被占用，就使用窗口打印的新地址。第一次选择「创建账号并登录」。启动时自动创建数据库并载入「学生成绩统计」示例。数据库和上传文件保存在本机 `.data/`，备份时一起复制。可用服务端环境变量 `LAB_DATA_DIR` 改存储目录。

1. 开始实验后查看「实验步骤」，可以记录完成或暂缓。点「获取下一步指导」查看一个具体操作和自检方法，点引用查看对应资料片段及原文件。
2. 在「验收」先导入 `samples/report-fail.json`，核对小数平均分用例。服务端按该版本的输入和输出要求重新计算结果。
3. 在「排错」记录现象、原始日志或代码片段，也可附 PNG、JPEG 或 WebP 截图。追加修复做法和已确认的原因，勾选「改动已完成，等待复测」。中途可暂缓并继续排查。
4. 导入 **修复以后新生成** 的 Java 报告，或进入必测项选择「添加证据或引用复测」。可以直接在该验收项上传截图，也可以选用同一实验的已有相关截图。保存图片后可以先离开，之后回到该用例继续填写。同一次运行的输入和输出确认后才会进入判定。选择关联问题后，复测会同时更新验收和排错。随附的 `samples/report-pass.json` 可演示 5 / 5。用 `node check-java.cjs samples/GradeStats.java --out acceptance-report.json` 可运行参考程序并生成新报告。
5. 在「知识总结」查看学习目标覆盖情况，回看原文、步骤和运行证据，完成自测并保存反思。代码再改动时，可将验收项标为待复测。原报告和反思继续可查，先前保存的截图不能清除待复测状态。

当前验收面向自我练习。服务端校对导入的 JSON 输入和输出，Java 编译与运行发生在学生本机，报告是本地运行记录。

### 发布实验资料

以 `backend/seed/manifest.json` 为例，把资料和清单放在同一目录，为新发布填写新版本号。三种角色为指导书、报告模板、验收要求。支持 Markdown、PDF、DOCX。清单可为同一条课程要求声明多个原文出处，取值不一致时工作台提示核对。解析失败的文件会在预览中列出并阻止发布；扫描页保留页码和待核对状态。

如需从扫描页提取文字，在发布前设置 `LAB_OCR_TESSERACT` 为 Tesseract 可执行文件路径，提供 `pdftoppm`（可用 `LAB_PDF_RENDERER` 指定路径）和所需语言数据（默认 `chi_sim+eng`，通过 `LAB_OCR_LANG` 调整）。OCR 的结果在预览保留原 PDF 页码，并标记需人工核对。导入旧版 DOC 可设置 `LAB_WORD_CONVERTER` 为 LibreOffice `soffice` 路径，服务会保存 DOC 原文件并从临时 DOCX 提取内容。

Windows 已有识别语言时，可设置 `LAB_OCR_WINDOWS=true` 来识别扫描 PDF 页。Windows 上的截图识别默认使用本机 OCR，遇到模糊图片时可补原始日志。识别结果单独保存，学生核对原图后可主动填入验收表单，应用按最终确认的数据判定。设置 `LAB_SCREENSHOT_OCR=false` 可关闭本机截图识别。

在未配置 `LAB_WORD_CONVERTER` 的环境中，安装 Node.js 并运行 `npm ci` 后也能直接导入旧版 `.doc`。纯文本提取使用 WordExtractor，按正文段落显示引用，原始文件可下载。需要保留标题或表格布局时，使用上面的 LibreOffice 转换方式。

清单的 `learning_objectives` 定义学习目标、自测题、关联步骤、必测项和引用小节。自测可配置 `numeric_answer` 或分组关键词 `answer_terms`、`explanation_terms`。同组任一词命中即可，每组都需命中。未配置自测判定规则的目标仍可保存反思。没有显式学习目标的其他实验，会按已发布步骤和必测项生成基础清单。

维护者也可以显式设置 `LAB_OCR_CONNECTION` 为具备图像能力的模型连接 ID。需要识别的页面会发送给该服务，文本提取正常的页面不会发送。默认不启用云端 OCR。

```powershell
.\.venv\Scripts\python.exe -m backend.publish preview backend/seed/manifest.json
.\.venv\Scripts\python.exe -m backend.publish publish <新清单路径>
```

### 可选模型

默认由本地规则和课程资料提供指导。服务端进程可通过 `DEEPSEEK_API_KEY` 启用模型，默认模型为 `deepseek-flash`。使用兼容 Chat Completions 的服务可配置 `LAB_MODEL_BASE_URL` 和 `LAB_MODEL_NAME`。模型不支持图片时设置 `LAB_MODEL_VISION=false`。只有在工作台明确提交模型分析时，才会发送问题和相关片段。截图需单独提交分析。模型不可用或返回的引用不合法时，页面会使用本地指导。

多连接配置可复制 `models.example.json` 成 `models.local.json`，修改地址、模型和能力，将 `LAB_MODEL_CONFIG` 指向该文件。字段 `secret_env` 只填写服务端环境变量名。文字指导可从已配置的连接中选择，截图可以回退到指定的 `vision` 连接。工具调用只读当前实验资料、验收卡和当前学生的排错历史，工具结果可以在回答下展开。上传的原图、模型识别字段和学生提交的验收数据分别留存。

### 验证

在项目根目录可以用独立的临时数据库复跑旧版文档和模型联调。模型选项会向所配置的服务发送示例实验资料及指定截图，请使用脱敏截图。命令使用已配置的服务端环境变量，无需将密钥写到命令行。

```powershell
.\.venv\Scripts\python.exe -m backend.acceptance --legacy-doc "D:/example/sample.doc" --doc-query "文档内独有的检索词"
.\.venv\Scripts\python.exe -m backend.acceptance --models --primary deepseek --secondary another-text-model --screenshot "D:/example/error.png" --expected-error "ArithmeticException"
```

退出码 `0` 表示本次所选检查全部通过，`1` 表示验收失败，`2` 表示缺少实机验收配置或参数错误。

```powershell
.\.venv\Scripts\python.exe -m unittest backend.test_workbench -v
node verify.cjs
```

## 离线实验工作台

1. 在侧栏打开「实验工作台」。点「体验示例数据」可以离线体验失败和修复两次运行。示例与个人记录分别保存在浏览器中。
2. 载入失败示例后，查看「小数平均分」的输入、预期和实际输出，填写并保存排查过程。
3. 载入修复示例。必测状态由本次报告更新为 5 / 5，早先的报告仍可展开。也可以用验收脚本生成自己的 JSON，把它导入个人工作台。
4. 生成知识总结，从总结跳回原报告。输入 78.50，用自己的话解释整数除法会截掉小数、如何改用浮点数，再保存自测和反思。
5. 如果代码又改动了，在对应必测项选择「标记待复测」。实验会回到进行中，旧证据和反思仍可查看。导入一份新的报告后可以重新生成总结。

工作台按已发布的五个用例核对导入文件，检查用例编号、输入和输出，再按最新采用的报告更新状态。实验完成由必测记录决定，知识掌握由本页的小练习判定。个人进度和证据保存于当前浏览器。这一版以单个示例实验为主，范围包含本地验收、排错记录和规则生成的总结。

## 启动

保留目录结构，用 Chrome 或 Edge 直接打开 `index.html`。网页可离线运行，无需安装依赖。

运行「Java 实验验收台」需要 **Node.js 和 JDK**（`javac`、`java` 在 PATH 中）。仅该命令行脚本需要它们；打开网页、导入报告、查看结果都是纯前端，不需要安装任何东西。

如需通过 HTTP 演示，在本目录运行 `python -m http.server 8000 --bind 127.0.0.1`，再访问 `http://127.0.0.1:8000`。此方式需要 Python 3。文件方式与 HTTP 方式的进度分别保存在对应浏览器存储中。

## 学习流程

1. 首页「学习路径」提供两个模块：**Java 环境准备** 和 **学生成绩统计**。
2. 每一步都写明 **目标 / 操作 / 预期结果**；自检题答错会解释原因。
3. 学生成绩统计按 **拆解任务 → 实现逻辑 → 试算验证 → 整理提交** 组织。
4. 在「试算并验证样例」使用「先预测，再验证」：选择普通、边界或空输入样例，先填写预期的人数、平均分和最高分，再点「验证预测」。验证前隐藏实际结果，验证后逐项对比；答错给出具体提示，可修改后重试。
5. 三个样例都验证正确后，新学习者才完成本步（自检通过同样标记完成）。进度写入浏览器本地存储，刷新会恢复并回到第一个未完成步骤。已完成同学仍可回来练习，自由试算入口始终可用。
6. 相关步骤的「查询相关资料」会跳转到「实验问答」，显示答案及可展开的原文引用。

## Java 实验验收台

位置：「学生成绩统计 → 试算并验证样例」中，「先预测，再验证」之后。

页面先约定统一的输入输出格式，学生按同一约定实现：

```
输入：一行整数成绩，用空格或逗号分隔，范围 0～100。

有成绩时输出：
人数：3
平均分：90.00
最高分：100

空输入：没有成绩可统计。
非法输入：请输入 0 到 100 的整数成绩。
平均分保留两位小数。
```

在本目录运行验收脚本（需要 Node.js 和 JDK）：

```bash
node check-java.cjs "路径/GradeStats.java"
# 可指定报告路径
node check-java.cjs "路径/GradeStats.java" --out acceptance-report.json
```

脚本调用本机 `javac` 编译、`java` 运行，覆盖五个用例：普通、边界、空输入、非法输入、小数平均分。随后生成 `acceptance-report.json`。

在网页「Java 实验验收台」点「导入 acceptance-report.json」即可查看：总体通过数，以及每个用例的**输入、预期、实际、结果**。结果区分：通过 / 输出不符 / 运行超时 / 编译错误 / 运行失败。

指导性反馈包括：
- 平均分丢失小数：提示用浮点除法（如 `sum * 1.0 / count`）。
- 空输入处理错误：提示没有成绩时应结束统计。
- 非法输入未拦截：提示超出 0～100 时应给出提示。
- 人数 / 最高分不符：给出应为多少、实际多少。

## 推荐演示顺序

1. 打开「学生成绩统计」→ 第一步完成自检。
2. 进入「试算并验证样例」，先做「先预测，再验证」：普通（3 / 90 / 100）、边界（2 / 50 / 100）、空输入（0 / 留空 / 留空），三个全对后本步完成。
3. 在同一页「Java 实验验收台」按约定实现 `GradeStats.java`，运行 `node check-java.cjs`，导入报告查看每个用例结果。
4. 刷新页面，确认进度保留并定位到第一个未完成步骤。
5. 在任一步点「查询相关资料」，确认问答区显示答案与原文引用。

## 代码结构

- `lessons.js`：课程数据；纯函数 `analyzeScores()`（成绩统计）、`comparePrediction()`（预测对比）、`acceptanceCases`（验收用例）、`parseGradeOutput()` 与 `judgeCase()`（输出解析与判分）。
- `learn.js`：步骤导航、自检、先预测再验证、Java 验收台（格式约定、脚本说明、报告导入与渲染）、自由试算、进度保存与恢复。
- `check-java.cjs`：本地验收脚本，编译运行学生的 `GradeStats.java` 并生成 JSON 报告。
- `materials.js` + `app.js`：资料库与带原文引用的关键词检索，「查询相关资料」入口。
- `index.html` / `styles.css`：三视图布局与样式。
- `verify.cjs`：问答六题 + 课程结构 + 成绩计算 + 预测对比 + 验收判分断言。
- `assistant.js`、`evidence-core.js`：工作台交互、报告核对、验收状态、证据历史及总结自测。

## 命令行验证

```bash
node verify.cjs
```

覆盖原问答六题、学习模块结构、成绩统计、先预测再验证、验收判分逻辑。全部通过打印 `ALL PASSED`，任一断言失败以非零状态退出。浏览器演示不需要 Node.js。

材料中的课程要求均为示例。
