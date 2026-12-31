# 🍼🐲 NaiLoong · 奶-hub

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](http://makeapull.com)
[![Data Linter](https://img.shields.io/badge/CI-Data%20Linter-blue?logo=github)](https://github.com/lin-alg/NaiLoong/actions/workflows/pr-check.yml)
[![Static Site](https://img.shields.io/badge/Static-SPA%20%2B%20zero%20build-8dd6ff?logo=github)](./index.html)
[![Repo Size](https://img.shields.io/github/repo-size/lin-alg/NaiLoong?color=blue)](https://github.com/lin-alg/NaiLoong)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/lin-alg/NaiLoong)

奶-hub 是一个奶科生物表情包网站，旨在帮助新手入门 GitHub 的使用。

## 快速开始

- **只分享表情：** 在[投稿区](https://github.com/lin-alg/NaiLoong/issues/1)的评论中上传图片。
- **想入门 GitHub 且合并表情修改到网站：** 从[交互式 Git 投稿教程](contribute.html)开始，或查看[完整文字指南](docs/github-beginner-guide.md)。
- **想改进项目：** 阅读[项目结构与开发指南](docs/project-maintainers-guide.md)。
- **贡献入口：** 查看[贡献指南](CONTRIBUTING.md)。

## 网站功能

- 直接打开首页的 `#library` 进入表情库，按 `/` 聚焦搜索框。默认跨角色搜索动图和静图，点「筛选」限定角色、聊天反应、造型、主题或场景。滚动到底部可以追加图片或按页跳转。
- 顶栏「上传图片」使用独立上传服务，每次最多上传 10 张，每张不超过 5 MB。上传后需等待审核。也可以在[投稿区](https://github.com/lin-alg/NaiLoong/issues/1)评论发图，或通过 GitHub 协作流程投稿。
- 在表情库搜索时也能看到相关专题。进入「专题」可搜专题名或其中的表情，浏览系列、精选特辑和角色图鉴。想参与维护，可以[帮这张图补一个叫法](docs/github-beginner-guide.md#给已有表情补一个叫法)。
- 点开表情可看同套作品和相似表情，点标签继续查找。左右键切换当前列表，点推荐后可用浏览器后退逐层返回，关闭详情回到原列表。「复制链接」可选详情页或原图。
- 点星星分别收藏表情和专题。收藏整套后会跟随专题更新，不会给每张图单独加星。收藏保存在当前浏览器，换设备或域名前可在收藏页导出，再到新环境导入。
- 列表展示使用预览图，点击卡片查看原图。
- 在卡片或原图上右键，可下载原图、复制图片 URL 或复制为 Markdown。
- 在页面空白处右键，有几率随机播放一条角色语音。
- 奶蛙桌宠会沿首页首屏底边来回跑。可以拖动它、点它听语音，或用「桌宠」开关隐藏它。
- 支持奶蛙、浅色、深色三种配色；文档和 Git 教程使用更安静的编辑式配色。

## 项目结构

```text
NaiLoong/
├── index.html                       # 页面框架
├── assets/
│   ├── audio/                       # 角色语音
│   ├── css/                         # 页面样式
│   ├── js/                          # 页面逻辑
│   ├── pet/                         # 桌宠动作素材
│   └── placeholders/                # 占位图片
├── contribute.html                  # 交互式 Git 投稿教程
├── tools/data-editor/               # 本地表情数据编辑器
├── tools/meme-similarity/            # 投稿前本地相似图筛查
├── data/
│   ├── catalog/                      # 语义词表和系列
│   ├── manifest.json                # 角色和分类目录
│   ├── pet.json                     # 桌宠动作表
│   ├── tag-translations.json        # 标签名的翻译文件
│   └── <role-id>/                   # 角色数据
├── docs/                            # 贡献与开发指南
├── scripts/                         # 供 Github Actions 使用的 python 脚本
├── tests/                           # 自动化测试
├── .github/workflows/               # GitHub Actions
├── CONTRIBUTING.md                  # 贡献入口
└── LICENSE                          # MIT 许可证
```

## 本地预览

这是一个无需构建的静态网站。在仓库根目录运行：

```bash
python -m http.server 8080 --bind 127.0.0.1
```

然后在浏览器访问 <http://localhost:8080>。不要直接打开 `index.html`，否则可能有CORS问题。

## 常见问题

### 投稿区评论上传图片后会马上出现在网站上吗？

不会。投稿区评论需要有人整理然后发 PR ，通过检查后由维护者合并。

### 如何反馈项目问题？

网站问题和项目建议请[创建反馈 Issue](https://github.com/lin-alg/NaiLoong/issues/new?template=project_feedback.md)。

### 项目中的图片可以随意使用吗？

• 代码部分： 本项目的所有源代码均基于 MIT 许可证 开源，您可以自由修改、分发和商用，仅需注明来源。
• 图片部分： 
本仓库所引用的所有图片为社区共有，如需在商业项目中使用，需征得原作者的同意。
本仓库自带的图片可随意使用，仅需注明来源。

## Star 历史

<a href="https://www.star-history.com/?repos=lin-alg%2Fnailoong&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=lin-alg/nailoong&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=lin-alg/nailoong&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=lin-alg/nailoong&type=date&legend=top-left" />
 </picture>
</a>
