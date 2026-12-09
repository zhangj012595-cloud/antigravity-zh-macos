# Antigravity 简体中文启动器

适用于 macOS 上的 Google Antigravity 桌面版。已在 Apple Silicon Mac 上验证 Antigravity 2.39.0，支持在窗口右上角通过「中 / EN」即时切换界面语言。

## 使用

1. 安装 Google Antigravity 和 Node.js 22 或以上版本。
2. 下载并解压发行包，保留解压后的完整文件夹。
3. 保存 Antigravity 当前工作，按 ⌘Q 退出，再双击 `启动简体中文.command`。
4. 在右上角点击「中」或「EN」。运行期间保留启动终端，启动器会记住上次选择。

界面汉化在当前用户的本地窗口生效，保留官方应用包和签名。已验证首页、模型菜单、会话操作、自动化及新建表单、插件市场及详情，以及常规、应用、外观、快捷键、通知、模型、浏览器和会话设置。

## 补译

在 `界面词表.json` 添加英文原文与中文译文。专用词条可加 `settings:`、`model:`、`automation:` 或 `plugins:` 前缀。保存后，正在运行的窗口会更新词表。

```bash
node launcher.mjs --check
```

## 译文来源

- [Antigravity-Hans 词表](https://github.com/yuexps/Antigravity-Hans/tree/c02e68bf78da3ea355896a53974f7c61dbcb7cf5/resources/src/dict)
- [antigravity-chinese v3.3.71 词表](https://github.com/yiheng8023/antigravity-chinese/tree/v3.3.71/dict/src)，随附其 [MIT 许可文本](LICENSE-antigravity-chinese.txt)
