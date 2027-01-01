# 项目结构与开发指南

本文供修改前端、数据规则、脚本、测试、GitHub Actions 或文档的贡献者使用。网站是零构建的静态站点，检查通过后由 GitHub Actions 触发 Cloudflare Pages 发布。

## 从哪里改

| 要修改的内容 | 文件 |
| :--- | :--- |
| 页面结构和文案 | `index.html` |
| 公共样式、门户和图库 | `assets/css/style.css`、`assets/css/library.css` |
| 界面图标 | `assets/js/icons.js` |
| 首页奶蛙插画与交互 | `index.html` 的 `.cover-art`、`assets/js/app.js` 的 `preparePortal` |
| 站内文档页和 Markdown 渲染 | `docs.html`、`assets/js/docs.js`、`assets/js/md.js`、`assets/css/docs.css` |
| 交互式 Git 投稿教程 | `contribute.html`、`assets/js/contribute.js`、`assets/css/contribute.css` |
| 本地浏览器数据差异编辑器 | `tools/data-editor/`、`assets/js/editor.js`、`scripts/data_editor_core.py`、`scripts/data_editor_server.py` |
| 本地 AI 批量标注 | `scripts/data_editor_ai.py` |
| 投稿前本地相似图筛查 | `tools/meme-similarity/` |
| 页面初始化、原图与门户 | `assets/js/app.js` |
| 图库、片段路由与收藏 | `assets/js/library.js`、`library-route.js`、`favorites.js` |
| 首页访客与浏览统计 | `assets/js/stats.js` |
| 标签解析、搜索和筛选 | `assets/js/search.js` |
| 图片地址转换、代理探测和失败回退 | `assets/js/ghimg.js` |
| 角色与分类 | `data/manifest.json` |
| 表情记录与标签定义 | `data/<role-id>/` |
| 语义词表与系列 / 精选 | `data/catalog/facets.json`、`data/catalog/sets.json` |
| 标签维度的中英文显示名 | `data/tag-translations.json` |
| 数据格式校验 | `scripts/validate_data.py` |
| 新记录 ID 与媒体映射迁移 | `scripts/migrate_ids_media.py` |
| 新语义字段与合集契约 | `scripts/new_data_contract.py`、`data/catalog/` |
| 图片去重、投稿状态和评论认领 | `scripts/meme_hash.py` |
| 本地数据图形化编辑器 | `scripts/data_editor.py` |
| 预览图生成 | `scripts/generate_previews.py` |
| 自动化测试和工作流 | `tests/`、`.github/workflows/` |
| 贡献文档和提交模板 | `docs/`、`CONTRIBUTING.md`、`.github/ISSUE_TEMPLATE/`、`.github/pull_request_template.md` |

## 本地预览和检查

数据校验需要 Python 3.9 或更新版本，JavaScript 测试使用 Node.js（CI 使用 Node 24 LTS）。本地预览无需安装前端依赖。在仓库根目录运行：

```bash
python -m http.server 8080 --bind 127.0.0.1
```

打开 <http://localhost:8080>，按 `Ctrl+C` 停止服务器。修改页面后检查桌面和窄屏布局、键盘操作，以及加载失败、无结果等状态。

图库用 CSS Grid 排列表情，`ResizeObserver` 随图片加载和卡片尺寸变化更新每张卡片跨越的行数。检查横图、竖图和带字图片，确认完整画面可见。追加图片时，地址中的 `batches` 记录当前连续展示的页数，每次最多保留 8 页、128 张。下一页从已展示的最后一张之后开始。清除筛选会保留关键词。

首页可直接进入表情库。点击封面奶蛙或聚焦后按 Enter、空格，检查字幕、表情和双手是否跟随语音。连续点按可换句，切到其他页面后应停止。音频播放失败时仍有无声动作。系统选择减少动态效果时显示静态姿势，仍可主动播放语音。手机首页顶栏可直达专题和收藏，桌宠站在首屏底部的分界线上。

桌面端从首页向下滚动，专题样图和四项筹备预告会从下方盖住封面。预告进入视口或悬停时播放短动作。继续滚动即可看到「这张图，你来发。」覆盖第二页，统计和页脚从底部盖住投稿区的一部分。桌面滚轮需要连续拨动或一次较大幅度滚动才翻页。内容高于窗口时，先滚到这一页的底部，再开始覆盖。窄屏、键盘聚焦封面或开启减少动态效果时使用普通滚动。

使用同源地址 `/#library` 验证全库混排，`/#/naiwa/static` 验证旧角色链接，`/#favorites` 检查导入导出，`/#discover` 查看系列与角色图鉴。若项目部署在子目录，请把片段追加到实际首页地址。打开详情后试用左右键切换、Esc 返回、图片加载失败时的原图链接。窄屏还要测试取消筛选、应用和浏览器返回。检查顶部桌宠在站点名称与上传按钮之间移动，底栏收藏可点击。

在专题列表搜索后打开一套，再用套内返回和浏览器后退分别检查搜索词、分区、顺序与卡片位置。在搜索结果和收藏中分别试用上一套、下一套，核对来源顺序和总数。阻断专题清单后重试应回到原专题，封面失败时检查重试按钮和列表位置。收藏专题和其中一张图，在收藏页分别切换表情和专题，移除一套后单图应保留。导出备份再重复导入，确认按类型去重。旧版仅含单图的备份仍可用。

在 GitHub 交互教程中切换步骤与操作，刷新或复制地址后应定位到同一操作。用「从头开始」清除进度。

PR 和部署工作流会运行以下检查：

```bash
python scripts/validate_data.py
python -m unittest discover -s tests -v
node tests/search.test.js
node tests/library.test.js
node tests/favorites.test.js
node tests/contribute.test.js
node tests/voice.test.js
node tests/ghimg.test.js
node tests/md.test.js
node tests/intro.test.js
node tests/resources.test.js
node tests/stats.test.js
```

数据、脚本或页面逻辑改动请运行相关检查；只改文档时，检查链接、示例和操作顺序即可。上述项目检查使用 Python 标准库和 Node 内置断言，不请求网络。数据投稿者运行 `python scripts/data_editor.py data` 会启动只监听 `127.0.0.1` 的本地浏览器差异编辑器，并使用启动时打印的一次性会话地址；浏览器工具调用本机 Git 和校验器，不执行 PR 分支代码。本地图片接口只返回 `assets/memes/` 下已验证的栅格图片，不提供任意 Git blob 或 SVG/HTML。`python scripts/data_editor.py --tk data` 保留旧 Tk 编辑器；角色和分类路径必须留在 `data/` 内。可选 AI 标注经本地服务请求用户选择的官方 API，密钥不持久化；Google 视频上传完成识别后会尝试删除临时文件。AI 输出不得绕过人工复核与完整数据校验。动画转成 MP4 时保留完整时长；OpenAI / Anthropic 输入按全片取最多 160 个候选帧，用 32×32 RGB 画面去掉近似重复和循环画面，再按时间顺序上传最多 12 张代表帧及其时间位置。Gemini 使用完整 MP4，不额外抽取用不到的帧。

投稿前可用[本地相似图工具](../tools/meme-similarity/README.md)，将待投稿目录与主仓库 `preview` 分支的 `previews/` 全量比对。用 `fetch + worktree` 下载并展开预览，无需推送到 Fork。工具单独依赖 Pillow，64 位 pHash / dHash 任一距离不超过阈值就生成同名提示文件和离线对照报告，不改原图；默认阈值为 14 / 12，候选需人工判断。动图只比首帧，预览尚未生成的条目不在比对范围内，不改变工作流的 SHA-256 去重规则。

修改相似图工具后，额外运行其离线图片测试：

```bash
python -m pip install -r tools/meme-similarity/requirements.txt
python -m unittest discover -s tools/meme-similarity -p "test_*.py" -v
```

预览报告和交互式教程改动也需本地检查桌面、窄屏、键盘操作及减少动态效果。

## 数据如何变成页面

`app.js` 从 `data/manifest.json` 读取角色和分类，再加载各分类文件及该角色的 `tags.json`。`search.js` 解析标签，建立搜索和筛选索引；维度显示名来自 `data/tag-translations.json`。

搜索先显示直接命中，再分组显示相关结果。两组共用筛选、计数和分页。直接命中要求关键词全部匹配。仅符合部分有效词、相关词、旧维度标签或描述的候选可进入相关组。手动选择的角色、媒体和其他筛选条件始终生效。单图搜索按完整专题名匹配成员，避免把标题片段套给所有成员。搜学校时，校级图可填完整校名作关键词，院级图填完整院名，保留校名在标题中的匹配。

图库和专题共用查询解析。从标题、叫法、台词、分类与专题成员用词提取词表。常见请求语和载体描述可省略，组合描述优先展示同时符合多个词的结果。回归时比较短词与加前后描述后的结果，确认旧图仍能找到、符合新增描述的图更靠前，并检查否定句和相近物件没有误命中。

专题名称匹配优先。其余结果综合简介、直接匹配的成员数量和所占比例排序，部分匹配排在后面。输入时即时筛选，按回车或点搜索将焦点移到结果。专题名可忽略标点，中文短语支持部分漏字、错字和相邻字颠倒。近似结果排在直接匹配之后，不计入单图命中数。检查共享成员时，另一套的标题不应单独带出当前专题。补充口语叫法前请核对画面，仅给实际符合的成员填写 `terms`。

列表根据条目的 `url` 推导主仓库 `preview` 分支中的 WebP 地址。`ghimg.js` 负责 GitHub 图片地址转换和请求失败后的回退。详情先显示预览，原图读取成功后替换。下载和分享使用原始文件，复制静图会转换为 PNG。桌面右键菜单保留下载原图、复制图片 URL 和复制 Markdown，手机长按原图使用浏览器菜单。

桌面详情提供下载原图、复制链接和浏览器支持的静图复制。「分享原图」显示在以触屏为主要输入方式的设备上。测试时使用手机信任的 HTTPS 站点。通过局域网 IP 打开的 HTTP 页面通常无法调起系统分享。即使能显示图片，浏览器也需要读到原始文件，并支持分享该文件类型。若无法分享，可下载后从聊天应用发送。复制或分享详情链接前，确认接收方也能访问该地址。

运行 `node scripts/benchmark_search_quality.js`，用当前图库和专题检查常用词与完整专题名。脚本按 ID 检查追加请求语后是否保留短词的全部结果，跳过原本没有结果的短词。另查完整专题名和去标点写法能否让专题排第一、让表情库找到全部成员。若有失败，按输出的查询词在两个入口复查。保留结果不代表排序正确，仍需抽看首屏图片。

运行 `node scripts/benchmark_search.js --counts 10000,30000 --runs 5` 可在内存中生成两组模拟表情，分别测量索引准备、检索、计数和分页。输出中的 `p95_ms` 表示 95% 的采样耗时不超过该值。脚本不写入正式数据。页面布局、图片加载和输入响应要在浏览器里另行验证。

### 关联推荐复测

运行 `node scripts/benchmark_related.js` 输出同套、严格匹配和相似表情的分层样本。传入非负整数偏移量可轮换样本。记录索引时间、候选覆盖和查询耗时，按稳定 ID 核对图片与推荐依据。浏览器缺少中文分词时仍使用已登记的词。

同套按分组和距离推荐。跨套优先具体关键词、动作和反应，排除同套、同图和重复标题。宽泛分类只调节排序。复测时抽查无专题、同词不同义、同角色不同动作以及跨角色同反应的图片。

### 首页访问统计

首页「访客总数」「浏览总数」使用[不蒜子开源版](https://github.com/soxft/busuanzi)的公开接口 `https://bsz.iirose.cn/api`，分别显示 `site_uv` 和 `site_pv`。每次加载首页文档只请求一次统计。刷新页面后重新进入正式页面会增加浏览量，筛选、分页和页内导航不增加。

服务通过 `Set-Bsz-Identity` 响应头签发访客身份，网站将其保存为 `nai-visitor-id` Cookie（站点目录作用域、保存一年、`SameSite=Lax`，HTTPS 下加 `Secure`），后续统计通过 `Authorization: Bearer <访客身份>` 交回同一服务去重。清除 Cookie、换浏览器或禁用 Cookie 后不能保证沿用同一身份；计数结果以不蒜子服务为准。接口失败时显示「—」，不自动重发计数请求。调试网络与计数行为请使用 mock，运行 `node tests/stats.test.js`；浏览器预览时核对首次访问、站内导航、刷新和请求失败。

## 数据规范

### 角色和分类：`data/manifest.json`

```json
[
  {
    "id": "naiwa",
    "name": "奶蛙",
    "icon": "tabler:baby-bottle lucide-lab:frog-face",
    "subcategories": [
      { "id": "animated", "name": "动图", "file": "naiwa/animated.json", "media": "animated" },
      { "id": "static", "name": "静态图", "file": "naiwa/static.json", "media": "static" }
    ],
    "voice": "naiwa/voice.json"
  }
]
```

- manifest 是非空数组，每个角色至少有一个分类。角色和分类的 `name` 均不能为空。
- 角色 ID 在整个 manifest 中唯一；分类 ID 在同一角色内唯一。ID 使用小写英文、数字和单个连字符分隔，例如 `naiwa`、`new-role`。
- 角色目录为 `data/<role-id>/`。`file` 是相对 `data/` 的 `.json` 路径，必须在该角色目录内；分类文件都要在 manifest 中登记。
- 默认从第一个分类文件所在目录读取 `tags.json`。也可以在角色对象的 `tags` 字段中指定相对 `data/` 的标签文件路径。
- `voice` 可选，指向该角色的语音文件；没有语音的角色省略该字段。
- `icon` 可选，是 `assets/js/icons.js` 里登记的图标名，多个名字用空格分隔，图标名写错时校验器报错，前端则渲染为空；界面不使用 emoji。
- `media` 是分类的标准媒体映射，可选以兼容旧 manifest；新分类应明确填写 `static`、`animated` 或 `unknown`。已知旧分类 ID `static` / `animated` 会在过渡期兼容读取。不要从中文名称、文件扩展名或目录推断媒体能力。

### 界面图标：`assets/js/icons.js`

站内图标统一用 SVG，路径取自 [Iconify](https://icon-sets.iconify.design/) 的 lucide、lucide-lab（ISC）与 tabler（MIT）集合，随仓库内联，不引入运行时依赖或 CDN。所有图标都是 24×24 视窗、`stroke="currentColor"`，颜色跟随文字色。

```html
<span data-icon="lucide:search" data-icon-size="40"></span>
```

- 静态 HTML 写 `data-icon` 宿主，页面脚本启动时由 `NaiIcons.hydrate()` 填充；JS 拼 HTML 用 `NaiIcons.svg(name, size)`，角色 `icon` 这类多图标字段用 `NaiIcons.markup(value, size)`。
- 新增图标：从 `https://api.iconify.design/<集合>.json?icons=<名字>` 取 `body`，按 `"集合:名字"` 登记进 `REGISTRY`，同时更新校验器可识别的图标名。
- `scripts/validate_data.py` 会读取该文件里的图标名来校验角色 `icon`，所以注册表的键名保持 `"前缀:名字":` 一行的写法。

### 主题切换

主站、文档和 Git 教程共用 `assets/js/theme.js`，只保留奶蛙、浅色、深色三种主题，存储键为 `nai-theme`。旧 `auto` 值会迁移为奶蛙主题。主题脚本在样式表前恢复已保存状态，页面初始化后再同步按钮、图标和 `theme-color`。

奶蛙主题保留亮黄与钴蓝的漫画识别度；浅色使用温暖纸感配色；深色使用暖石墨、象牙白和淡紫蓝/杏色。文档和 Git 教程使用更安静的编辑式配色，不直接套用首页漫画风格。

### 奶蛙主题背景

首页使用平涂奶黄背景，插画放在 `.cover-art` 内。眨眼通过 `clipPath` 中的 `.naiwa-lid` 上下裁切，瞳孔可跟随指针移动。点击奶蛙使用现有语音数据。系统偏好减少动态效果时，眨眼、跟随和弹跳停止。

首页轮换展示专题。专题页可按名称或成员搜索，分为系列、精选特辑和角色图鉴，各套表情内部保留 `data/catalog/sets.json` 的成员顺序。新进入未筛选的全库会随机排列图片并穿插专题封面。翻页、追加图片、从详情返回时，检查同一次浏览中的顺序保持一致。设置封面后检查它在整套作品中的位置、检索结果和窄屏裁切。调整配色后，检查页尾统计数字在长位数和访问统计不可用时的排版。

### 表情记录：分类文件

分类文件是 JSON 数组，没有表情时填写 `[]`。每条记录包含：

```json
{
  "title": "奶蛙狂笑",
  "url": "你的用户名/<40位图片commit SHA>/assets/memes/laugh.png",
  "tags": [2, 0, 1],
  "id": "m-0123456789abcdef01234567",
  "info": { "aliases": ["狂笑蛙"], "keywords": ["大笑"] }
}
```

`title` 和 `url` 是非空字符串；`tags` 按下面的标签规则填写。修订已有表情时修改原条目，并保留已有来源信息。

#### 稳定 ID 与首次迁移

`id` 是持久的全库唯一 ID，格式为 `m-` 加 24 位小写十六进制。新记录由编辑器按规范化来源地址自动分配；已有记录可以暂时没有 ID。ID 首次由来源地址的 UTF-8 SHA-256 前 24 位生成，owner 与 40 位 commit 统一小写，路径保留大小写，并按 URL 字节规则统一百分号编码（例如中文路径的字面写法和 UTF-8 百分号写法得到同一来源键）。它不是 `hash.txt` 中的图片内容哈希。标题、分类或 URL 修订不改变已有 ID；确实换成另一张作品时才生成新 ID。不要手工改 ID。

维护者批量补齐旧记录时，在最新仓库根目录先运行只读预览：

```bash
python scripts/migrate_ids_media.py
```

默认预览会列出待改 JSON 文件，并对迁移后的临时快照运行完整离线校验；脚本还会在任何写入前扫描重复 ID，冲突时列出两条记录并中止。核对清单、数据快照和校验结果后，才运行 `python scripts/migrate_ids_media.py --apply` 写入。正式写入前会再次校验临时快照，写入后再校验仓库；写入中断或最终校验失败时会恢复本批涉及文件的原始字节。二次预览应显示零个待改文件。迁移只补 ID 和 manifest 的 `media`，保留已有 ID、标题、顺序、来源 URL 与旧标签。仓内占位图使用 `local/` 来源命名空间计算 ID。

#### 可选语义信息：`info`

旧条目可以省略 `id` 和 `info`，新条目由编辑器生成 `id`；未标注字段保持省略，不填一堆空数组。`info` 只接受下列字段：

| 字段 | 形式 | 用途 |
| :--- | :--- | :--- |
| `aliases`、`keywords` | 非空字符串数组 | 用户确实会输入的别名和具体画面词 |
| `related` | 非空字符串数组 | 有画面依据的弱关联词，整词匹配。例如被窝里刷手机可关联「睡觉」 |
| `alsoRoles` | 角色 ID 字符串数组 | 同框作品的其他角色，不重复写主角色 |
| `reaction`、`form`、`topic`、`scene` | 已登记词键的字符串数组 | 聊天反应、造型、主题和场景 |
| `caption`、`description` | 字符串 | 原图可见文字、给读屏用户的画面描述 |

数组项不能是空字符串或重复值；未知字段、数字或嵌套对象会被拒绝。`tags` 仍按角色自己的历史维度解释，不能用新 `info` 取代或重排旧标签。caption 只记录画面上真实可见的文字；description 用简短事实描述，不猜人物身份。AI 结果只是待复核建议。

#### 词表与合集：`data/catalog/`

`facets.json` 登记 `reaction`、`form`、`topic`、`scene` 的可用值。根对象包含 `version: 1`、可选的 `minCount`（默认 0）和按显示顺序排列的 `dimensions`；每个维度有稳定 `id`、中英文 `zh` / `en` 和 `values` 数组。每个值同样有稳定 slug `id` 与中英文名称，可选 `synonyms`（已核实的同义词）、`related`（非空关联词数组）及布尔值 `quick`。值键由维度限定；显示名可以修订，键不得复用。

条目的 `related` 不得重复本条的别称或关键词。词表值的 `related` 不得重复本值的中英文名或同义词。校验时会统一全半角、大小写和空白。只有适用于整类的关联才放在词表中。例如「工作」可关联「下班」，具体拍到下班的单图还可以用关键词直接命中。同一张图有直接依据时只在直接组出现。

全库筛选器展示当前结果中数量达到 `minCount` 的标准标签，专题和收藏内有匹配即可展示。已经选中的标签即使暂时低于阈值也会保留，方便取消筛选。`quick` 只用于高覆盖、边界清楚的主快捷入口。旧角色的 `tags.json` 不参与主分类，选定角色后作为“角色进阶”筛选显示。`aliases` 和 `keywords` 只参与文本搜索，`reaction`、`form`、`topic`、`scene` 才参与结构化筛选。加入新词前先确认边界和检索价值，并用反例说明易混词。

`sets.json` 登记系列或编辑精选，结构为 `{ "version": 1, "sets": [...] }`。每套有 slug `id`、`kind`（`series` 或 `collection`）、非空 `title`、可选 `description`、`members` 和作为成员之一的 `cover`。成员按数组顺序显示，必须引用已有表情 ID 且不能重复；可选 `group` 和 `terms` 描述这张作品在该套中的位置。合集不嵌套。没有实际成员时不要建空套。

新增词键时写明含义、检索用途及易混淆的反例。浏览器差异编辑器只为本轮扫描到的新图或修订图提供 `info` JSON 字段；Tk 编辑器可为选中的条目编辑 `info`。两者都不会创建词表。独立修改旧条目时，由维护者审核最小 JSON 差异 PR。所有写入仍经过 validator。维护者集中整理合集文件，普通单图投稿不需要编辑 `sets.json`。

`python scripts/classify_facets.py` 根据现有人工专题成员和保守的标题规则预览缺失的语义标签；加 `--apply` 后写入。脚本不会覆盖已有 `info.reaction/form/topic/scene`。条目若已填写关键词、相关词、配字或描述，脚本保留其余留空维度。运行后必须复核抽样结果并执行 `python scripts/validate_data.py`；`tests/test_taxonomy_coverage.py` 会检查实际展示的词键达到 `minCount`，避免重新出现只有一两张图的标签。

专题不以张数作为硬门槛：5～9 张也可以是完整自然的专题，10 张以上只是更容易独立成组。新增或调整专题必须逐成员确认主题，不能按单个汉字或关键词命中硬凑；跨主题成员应拆分，拆后仍自然完整的小专题可以保留。封面要能代表整套，成员顺序应有意义。

### 角色语音：`voice.json`

语音文件是 JSON 数组，每条记录一段可播放的语音；没有语音时填写 `[]`。

```json
{
  "text": "咳哈哈哈哈~",
  "src": "assets/audio/nailong_laugh.mp3",
  "action": { "pose": "laugh", "onsetMs": 42, "beatMs": 3520, "endMs": 4000 }
}
```

- `text` 是播放时配着的台词文字，`src` 是音频相对站点根目录的路径，必须指向 `assets/audio/` 下已存在的文件；同一文件中的 `src` 不能重复。
- 可选对象 `action` 控制首页动作和试听长度。省略时播放完整语音，显示台词和默认笑脸。桌宠和右键彩蛋不受试听长度影响。
- `pose` 可填 `laugh`（捧腹）、`greet`（吃惊后发愣，后半句有三次口型）、`slap`（拍框）、`sway`（摇摆）或 `puff`（鼓腮）。从音频起点计时，可选的 `onsetMs` 标记首个姿势对应的起声时间，默认为 0，须为小于 `beatMs` 的非负整数毫秒。摇摆和鼓腮在第一阶段保持原姿势。
- `beatMs` 是切换到第二个姿势的时间，例如大笑从第一刻开始，在该时间点开始收住笑声。`endMs` 是首页停止试听的时间。两者均为整数毫秒，满足 `0 < beatMs < endMs <= 60000`。按实际音频长度设置，动作随播放结束归位。捧腹大笑会在试听结束后闭眼停顿片刻，再睁一只眼偷看。换句或离开首页会取消收尾动作。
- 音频由主仓库提供，不走投稿区。新增语音先把文件放进 `assets/audio/`，再在角色的语音文件中登记。
- 语音不单独成区：在页面空白处点右键有几率随机播放当前角色的一条语音，桌宠说话也从这批记录里取台词和音频。角色没有登记语音时，右键彩蛋回落到 `assets/audio/nailong_laugh.mp3`。

### 桌宠：`data/pet.json`

```json
{
  "sheet": "assets/pet/naifrog-sheet.webp",
  "frameWidth": 192,
  "frameHeight": 208,
  "columns": 8,
  "rows": 10,
  "size": 104,
  "animations": [
    { "id": "idle", "row": 0, "durations": [280, 110, 110, 140, 140, 320] },
    { "id": "walk-right", "row": 1, "durations": [120, 120, 120, 120, 120, 120, 120, 220] },
    { "id": "fear", "row": 9, "durations": [110, 110, 110, 110, 110, 110, 110, 130] }
  ]
}
```

雪碧图按 petdex 规格排列：8 列、每帧 192×208，一行一个动作，逐帧给出停留毫秒数。10 行依次是 idle、walk-right、walk-left、talk、cheer、sleep、wait、run、review、fear；`grab` 复用第 4 行（cheer）。

- `sheet` 指向 `assets/` 下已存在的图片；`frameWidth`、`frameHeight`、`columns`、`rows` 是正整数；`animations` 非空，`id` 用小写 slug 且不重复，必须有 `idle`，`row` 小于 `rows`，帧数不超过 `columns`。`size` 是显示高度，取 24–400 像素。
- 电脑和手机首页的桌宠沿首屏底边移动，触边折返，小睡后继续跑动。开启减少动态效果时不自动漫游。首页跑动使用 `walk-right` 和 `walk-left` 两行素材加快步频，转向时切换素材行。呼吸、迈步摆动和落地挤压由 CSS 叠加。
- 桌宠说话取当前角色 `voice.json` 里的随机一条，台词和音频都不另外维护。
- 雪碧图取自 [`timerring/codex-pet-naiwa`](https://github.com/timerring/codex-pet-naiwa)（MIT），转成 WebP 后放进 `assets/pet/`；属主仓库资源，不走社区 Fork 图片链路。
- 缺少 `data/pet.json`、缺 `idle` 或用户关掉桌宠时，页面不显示桌宠；关闭状态记在 `localStorage` 的 `nai-pet-off`，由顶栏「桌宠」按钮唤出。

### 标签：`tags.json`

```json
{
  "smile": { "0": "轻松绷住", "1": "憋笑", "2": "大笑" },
  "age limit": { "0": "老少咸宜", "1": "朋友整活", "2": "重口" },
  "artistic merit": { "0": "下里巴人", "1": "日常", "2": "阳春白雪" }
}
```

每个顶层键是一个标签维度，维度内的数字键是本地序号。维度名和标签文字不能为空；序号是非负整数，同一维度内的标签文字不能重复。

`tags` 支持两种写法：

- 数组：按 `tags.json` 的维度书写顺序填写，每个维度恰有一个值，值为该维度已定义的整数序号或 `null`。例如 `[2, null, 1]` 表示“大笑、年龄限制未知、日常”。
- 对象：使用维度名作为键，值可为已定义的整数序号、标签文字或 `null`。允许省略未知维度，例如 `{ "smile": "大笑", "artistic merit": 1 }`。

新增或重命名维度时，在 `data/tag-translations.json` 中补齐该维度非空的 `en`、`zh` 显示名。例如：

```json
{
  "smile": { "en": "Smile strength", "zh": "笑容强度", "filterOnly": true }
}
```

可选布尔值 `filterOnly` 默认为 `false`。设为 `true` 后，旧维度仍可在角色筛选中使用，旧标签不再自动参与图库文本检索。

调整维度顺序会改变数组标签的位置；修改已有序号会改变它的含义。两种改动都要同步迁移受影响的条目。

### 图片 URL

社区原图保存在贡献者公开 Fork 的 `image` 分支，数据记录固定到上传图片的 40 位 commit SHA。支持以下等价格式（替换所有尖括号内容）：

```text
<owner>/<commit>/assets/memes/laugh.png
https://github.com/<owner>/NaiLoong/blob/<commit>/assets/memes/laugh.png
https://github.com/<owner>/NaiLoong/raw/<commit>/assets/memes/laugh.png
https://raw.githubusercontent.com/<owner>/NaiLoong/<commit>/assets/memes/laugh.png
```

不能使用 `blob/image/...` 等分支地址、Issue 附件地址或其他图床。SVG/SVGZ 暂不支持；如以后需要，再单独引入安全的转换流程。已有的本地 `assets/placeholders/` 文件作为占位资源保留。

同一图片 URL 在数据集中只能出现一次；紧凑、blob 与 RAW 写法归一后也算重复，owner 和 commit 大小写不影响归一结果，文件路径保留大小写。路径按 UTF-8 百分号编码归一，因此字面中文与等价百分号写法视为同一来源；编码斜线 `%2F` 仍属于单个路径段，与真实 `/` 分隔符不同，预览路径也会保留这一区别。owner 只接受 GitHub 用户名字符，不接受百分号编码。单张原图不超过 **5 MB**，建议小于 2 MB；视频仅收录转换为 GIF 的极短片段。

## 新增角色或分类

1. 为角色建立 `data/<role-id>/`，添加分类数组文件和 `tags.json`；空分类写 `[]`。
2. 在 manifest 登记角色及分类；每个新分类明确设置 `media`。新维度同时补齐中英文显示名。
3. 运行数据校验，在本地检查角色切换、分类、搜索和筛选。

给已有角色加分类，只需新增分类文件并更新该角色的 `subcategories`。角色和分类都由数据生成，不需要在前端写死。

## 自动化

| 工作流 | 触发条件 | 作用 |
| :--- | :--- | :--- |
| `pr-check.yml`（Data Linter） | PR 或手动运行 | 用受信任主分支工具检查 PR 数据，并运行本地检查中的全部命令。 |
| `meme-hash.yml`（Meme Image Hash Check） | 在投稿评论创建、编辑或删除，PR，定时或手动时运行 | 下载图片，检查 5 MB 上限和 SHA-256 重复，更新投稿状态；网络临时错误最多重试 4 次；每天北京时间 02:00 归档已入库哈希。 |
| `generate-previews.yml`（Generate Meme Previews） | 合并到 `main` 的 PR | 优先生成本次投稿的 WebP，再补齐当前图库缺失的预览图，分批写入主仓库 `preview` 分支。 |
| `deploy.yml` | `main` 更新或手动运行 | 全部本地检查通过后触发 Cloudflare Pages 的 `main` 部署；从非 `main` 分支手动运行只执行检查，不部署。 |

首页的 Star 数由 `functions/api/stars.js` 从公开 GitHub 仓库读取，失败时尝试 Shields 的公开徽章计数，边缘缓存一小时。`_routes.json` 仅将 `/api/stars` 交给 Pages Functions。更换仓库时，同步修改该文件中的 GitHub 地址和 `assets/js/app.js` 的 `CONFIG.repo`。本地静态预览直接请求 GitHub，接口不可用时保留浏览器上次读取的数字。

Cloudflare Pages 使用 Git 集成读取仓库，但须关闭自动生产部署和所有预览分支部署；GitHub Actions 检查通过后请求绑定 `main` 的 Deploy Hook。仓库只需配置 Secret `CLOUDFLARE_DEPLOY_HOOK_URL`，不保存 Cloudflare API Token。Deploy Hook URL 仅能触发其绑定项目和分支的部署；若泄露，应在 Cloudflare 删除并重新创建 Hook，再更新仓库 Secret。

`validate_data.py` 只检查 URL 结构和数据中的重复 URL，不下载图片。图片下载、体积检查和内容去重由独立的哈希工作流执行。哈希工作流和预览图工作流使用主仓库脚本，不执行 PR 分支代码。`data_editor.py`、浏览器差异扫描和本地 HTTP 服务只使用 Python 标准库，写入前调用同一套 `validate_data()`，并在失败时恢复本次数据修改。

`hash.txt` 每行保存一个已归档的 SHA-256。尚未归档的已入库哈希和待处理图片哈希保存在 Actions Cache；哈希成功写入 `hash.txt` 后会从 `ingested` 临时记录中清除，并移除已入库评论记录中冗余的哈希数组。缓存是关键状态，恢复失败、状态缺失或结构损坏时工作流会失败，不会静默初始化为空状态；保存前还会重新校验状态 JSON。业务步骤失败时仍保存已经完成的状态释放或入库变更，避免旧认领永久卡住；当前缓存确认保存成功后，即使业务步骤失败也会清理旧缓存。首次部署或缓存确实丢失时，由维护者在 Actions 中手动运行 **Meme Image Hash Check** 并勾选 `bootstrap`；该入口只允许在没有任何旧缓存时创建初始状态，已有缓存时会拒绝覆盖。不要用清空缓存代替恢复。

哈希检查把已入库哈希命中与既有条目的来源 URL 更换分开处理：只要 PR 删除了旧 URL、加入了同一图片内容的新固定 commit URL，哈希不因索引变化而阻断；新增加的重复条目仍会失败。检查会下载被移除的旧 URL，按哈希逐一抵消同内容的新引用；旧图片无法下载时仍会失败，需要恢复来源后重试。预占位的优先级为 PR 高于未被 PR 认领的评论；PR 对 PR、评论对评论继续按先到先得。PR 接管评论图片时，机器人从评论中移除被接管的图片链接，保留说明和其他图片，并把缓存预占位转给 PR；PR 撤回图片或未合并关闭时恢复图片链接和评论预占位，合并后补回普通附件链接供追溯。评论 API 更新失败时，接管意图保存在缓存中，后续运行会继续处理。

PR 图片检查读取事件中的固定 head commit，按 base 和 head 各自 manifest 的 `subcategories[].file` 识别分类文件；语音、桌宠、标签等其他 JSON 不参与图片哈希检查，分类文件的空 URL 仍会报错并显示文件名和条目序号。文件读取或解析失败会使检查失败。PR 描述可以使用投稿评论的完整 GitHub 链接，一次认领多条评论；旧缓存和旧 PR 仍兼容 `MEME-CLAIM-...` 口令。每条认领的评论都必须有可认领的图片，PR 新增图片的哈希必须包含各条认领评论的全部图片哈希。PR 也可以加入自己的图片，所有新增图片一起查重。若 PR 移除某条认领链接、保留该评论的部分图片并继续认领其他评论，保留的图片按普通 PR 接管规则处理。未合并关闭 PR 会解除所有评论认领：仍存在的 Issue 原投稿恢复为待处理，已删除的评论记录和占位一并清理；纯 PR 图片，不在评论区的占位释放，重新打开PR后再检查。删除未认领评论会立即释放占位；删除已认领评论会暂时保留占位，直到对应 PR 合并或关闭。待处理评论换图或清空图片会回收旧占位，临时下载失败则保留原占位等待重试。哈希检查机器人会在 PR 评论中更新角色、分类、表情条目、标题、标签、图片来源 URL、标签定义等变更摘要，并注明检查的 head commit。

Issue 投稿入库后，机器人将 Markdown 图片改成普通原图链接（HTML 图片也转成链接），然后按“已解决”折叠评论，保留说明和附件地址。归档操作可以通过重新运行对应合并事件重试，不删除评论。

生成的预览图保留透明度，最长边不超过 300 像素，文件严格小于 10 KiB。GIF 使用首帧。路径为：

```text
previews/<role-id>/<category-id>/<fork-owner>/<image-commit>/<原图路径>.webp
```

owner 与 commit 使用小写，原图路径保留完整文件名和扩展名，例如 `laugh.gif.webp`。前端优先加载此路径，缺失时尝试旧的 `laugh.webp` 路径，以兼容已有预览；列表不会回退下载原图。预览任务使用 `queue: max` 排队。

## 提交 PR

从最新 `main` 建立工作分支，说明改了什么以及如何验证。数据迁移请说明受影响的角色和条目；页面改动请附截图。修改规则时同步更新实现、测试和相关指南。

## 常见问题

### 为什么检查通过了，图片却打不开？

数据校验不联网检查文件。确认 Fork 公开、固定 commit 和路径正确；如果是新投稿，再查看哈希检查的下载结果。

### 新记录合并后，列表仍显示占位图怎么办？

查看 **Generate Meme Previews** 是否成功，再检查 `preview` 分支中的文件路径是否与角色、分类、图片来源一致。单次任务最长运行 90 分钟。原图可用时，在 Actions 中选择失败的任务并点击 **Re-run failed jobs**。已推送的批次会保留，未推送的部分会重新生成。

### 预览图会自动补齐历史条目吗？

会。每次有 PR 合并到 `main`，工作流都会根据当前 `main` 的清单和分类文件核对 `preview` 分支。已有同路径、非空且小于 10 KiB 的普通文件会在下载前跳过。每生成 50 张就提交并推送一次，最后不足 50 张的也会推送。单张下载或转换失败时继续处理其他图片，任务结束时报告失败。已经移出图库的条目不会重新生成，已有预览也不会被删除。

### 可以直接修改 `hash.txt` 或清空缓存解决重复报错吗？

先确认图片是否已入库或被其他投稿认领，再修正 PR 或投稿。`hash.txt` 保存已归档结果，缓存还保存待处理状态；删除它们会丢失去重记录。

### 哈希任务提示 `cache write denied` 或 `token has no writable scopes` 怎么办？

检查对应 job 的 `cache-mode: write` 和 `actions: write` 权限配置，修复后重新运行任务。

### Issue 附件下载返回 404，应该改数据 URL 吗？

先通过 GitHub API 重新读取评论的 `body_html`，获取有效的签名附件链接；对该图片链接的请求不附加 Bearer Token。仍失败时，请投稿者重新上传附件。分类文件始终使用 Fork 中的固定 commit 图片 URL。
