# WordPress AI 智能文字替换工具

> Gutenberg / Elementor AI Text Replacer — WordPress SEO Content Generator Chrome Extension

一款基于 **Claude AI** 的 Chrome 浏览器扩展，支持 **WordPress 古腾堡（Gutenberg）块编辑器** 和 **Elementor 编辑器**，能够智能生成 SEO 优化内容并批量替换页面文字，大幅提升内容创作效率。

## 核心功能

- **自动检测编辑器类型** — 古腾堡支持 WP API / DOM 结构 / URL 模式 / Spectra 插件四种检测方式；Elementor 通过编辑器 URL 与页面结构自动识别
- **Elementor 原生编辑** — 通过 MAIN world 桥接脚本直接调用 Elementor 编辑器 API（`$e.run('document/elements/settings')`），改动即时反映在预览中并可正常保存/撤销
- **一键扫描页面文字** — 自动识别所有可编辑的文字块（标题、段落、列表、按钮等）
- **AI 三步内容生成** — 由 Claude AI 驱动的三轮优化流程：
  1. 根据网站信息和关键词生成初始内容
  2. SEO 优化（关键词密度、可读性调整）
  3. 机械组合修复（自然语言润色）
- **动态模型选择** — 通过 API 自动获取最新可用的 Claude 模型列表，无需更新代码即可使用新模型
- **可视化高亮** — 在页面上高亮标注所有可编辑的文字元素，一目了然
- **数据自动保存** — API Key、网站信息、模型选择等自动持久化，下次打开无需重填
- **双路径更新** — 优先通过 WordPress Block API 更新内容，失败时自动回退到 DOM 操作

## 安装方法

1. 下载或克隆本仓库到本地
2. 打开 Chrome 浏览器，地址栏输入 `chrome://extensions/`
3. 开启右上角 **开发者模式**
4. 点击 **加载已解压的扩展程序**，选择本项目文件夹
5. 将扩展固定到工具栏方便使用

## 使用步骤

1. 进入 WordPress 后台，使用 **古腾堡编辑器** 或 **Elementor 编辑器** 打开文章/页面
2. 点击 Chrome 工具栏中的扩展图标
3. 点击 **「扫描文字」** 识别页面中所有可编辑文字块
4. 输入 **Claude API Key**，点击 **「测试连接」** 自动获取可用模型
5. 从下拉列表中选择一个 Claude 模型
6. 填写 **网站标题**、**网站描述** 和 **核心关键词**
7. 点击 **「生成内容并替换页面文字」** 开始 AI 智能生成

## 支持的块类型

| 块类型 | 古腾堡标识 | 支持 |
|---|---|---|
| 标题 | `core/heading` | ✅ |
| 段落 | `core/paragraph` | ✅ |
| 列表 | `core/list` | ✅ |
| 按钮 | `core/button` | ✅ |
| 引用 | `core/quote` | ✅ |
| 栏目 | `core/column` | ✅ |
| 群组 | `core/group` | ✅ |
| Spectra (UAG) 块 | `uagb/*` | ✅ |

## 支持的 Elementor 组件

| 组件 | 文字设置项 | 支持 |
|---|---|---|
| 标题 Heading | `title` | ✅ |
| 文本编辑器 Text Editor | `editor` | ✅ |
| 按钮 Button | `text` | ✅ |
| 图标框 / 图片框 Icon Box / Image Box | `title_text` / `description_text` | ✅ |
| 图标列表 Icon List | `icon_list[].text` | ✅ |
| 用户评价 Testimonial | 内容 / 姓名 / 职位 | ✅ |
| 计数器 Counter | `title` / `prefix` / `suffix` | ✅ |
| 行动号召 Call to Action | 标题 / 描述 / 按钮 | ✅ |
| 手风琴 / 折叠 / 选项卡 Accordion / Toggle / Tabs | `tabs[].tab_title` / `tab_content` | ✅ |
| 价格表 / 价格列表 Price Table / Price List | 标题 / 描述 / 条目 | ✅ |
| 翻转盒 / 提醒框 / 引用 / 幻灯片 等 | 见 `js/elementor-main.js` 映射表 | ✅ |
| 第三方组件 | 按 `title` / `text` / `editor` 等常见字段兜底识别 | ⚠️ |

> Elementor 编辑通过桥接脚本调用编辑器原生 API，修改会即时渲染到预览、正常进入撤销历史；点击 Elementor 的 **更新/发布** 按钮即可保存。

## 技术栈

- **浏览器扩展** — Chrome Extension Manifest V3
- **AI 引擎** — Anthropic Claude API（`/v1/messages` 对话，`/v1/models` 模型列表）
- **目标平台** — WordPress Gutenberg 块编辑器
- **开发语言** — 原生 JavaScript（无框架依赖）

## 项目结构

```
├── manifest.json          # 扩展配置文件 (Manifest V3)
├── popup/
│   ├── popup.html         # 弹窗界面
│   ├── popup.js           # 弹窗逻辑（模型管理、表单交互）
│   └── popup.css          # 弹窗样式
├── js/
│   ├── background.js      # Service Worker（API 代理、超时重试）
│   ├── content.js         # 内容脚本（编辑器检测、页面扫描、内容生成与替换）
│   └── elementor-main.js  # Elementor 桥接脚本（MAIN world，调用编辑器原生 API）
├── css/
│   └── content.css        # 内容脚本样式（高亮、标记）
└── icons/
```

## 环境要求

- Google Chrome 111+ 浏览器（或其他 Chromium 内核浏览器；Elementor 支持依赖 MAIN world 内容脚本）
- 使用古腾堡编辑器或 Elementor 编辑器的 WordPress 网站
- Anthropic Claude API Key（[点此获取](https://console.anthropic.com/)）

## 常见问题

**Q: API 测试失败怎么办？**
A: 检查 API Key 是否正确，确认网络可以访问 `api.anthropic.com`，如需代理请在系统层面配置。

**Q: 为什么扫描不到文字？**
A: 请确认当前页面是 WordPress 古腾堡或 Elementor 编辑器页面（URL 包含 `/wp-admin/`），且页面已完全加载。Elementor 页面请等预览区域渲染完成后再扫描。

**Q: Elementor 里替换后的内容怎么保存？**
A: 替换通过 Elementor 编辑器原生 API 完成，文档会自动标记为"未保存"，点击 Elementor 左下角的 **更新（Update）** 按钮即可保存，也可以用 Ctrl+Z 撤销。

**Q: 生成的内容不满意怎么办？**
A: 可以调整网站描述和关键词后重新生成，也可以在编辑器中手动微调。

**Q: 支持哪些 Claude 模型？**
A: 测试 API Key 后会自动获取您账户可用的所有 Claude 模型，包括最新发布的模型，无需等待插件更新。

## 许可证

MIT License

---

`wordpress` `gutenberg` `chrome-extension` `claude-ai` `seo` `content-generator` `ai-writing` `wordpress-seo` `anthropic` `block-editor` `古腾堡` `WordPress插件` `AI写作` `SEO优化` `内容生成`
