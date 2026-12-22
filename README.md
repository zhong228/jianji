# 简记

本地优先的桌面便签、笔记、待办、提醒与日历工具。基于 Electron，无账号、无云端服务，所有数据保存在本机，可通过设置随时更改存储位置。

## 主要功能

- 便签与待办：快速添加、分类、标签、计划与截止日期、循环任务、静默提醒、稍后提醒
- 笔记：WPS 式纸张富文本，支持图片内联与浮动环绕、缩放、裁剪、对齐、旋转、图层与压缩
- 语音笔记：录音条、无限时长、取消二次确认、播放器卡片、单文件导出，音频随 JSON 备份内嵌
- 日历与回顾：日历拖拽排期、节假日同步、每日回顾热力图、黄历详情
- 组织与检索：时间轴、双向链接、关联搜索、模板、自定义字段、声明式插件、Ctrl+K 命令面板
- 数据安全：版本历史、回收站筛选与恢复、批量操作与撤销、JSON / xlsx / docx 备份互转、PDF 导出
- 界面：主窗与分类独立小窗、小窗靠边吸附与折叠、底部快捷入口、深浅主题与十种配色、iOS 风格液态玻璃

## 技术栈

- Electron 45、Node.js、原生 HTML / CSS / JavaScript
- koffi（原生窗口边缘缩放与系统交互）、lunar-javascript（农历与黄历）
- electron-builder 26（Windows portable / NSIS 打包）

## 本地运行

需要 Node.js 22 与 npm：

    npm ci
    node node_modules/electron/install.js
    npm start

打包前会执行帮助中心版本一致性校验：

    npm run check:help
    npm run dist

## 云端构建与发布

本仓库以 GitHub 为唯一源码源，构建与发布由 GitHub Actions 完成：

- 推送到 main 或手动触发工作流：在 windows-latest 上执行依赖安装、Electron 二进制下载、帮助内容校验与打包，产物 jianji-win-x64 上传为 Actions Artifact（含 portable 与 NSIS 安装包）。
- 推送 v* 标签（例如 v2.5.4）：自动创建 GitHub Release 并附上安装包。

工作流文件：.github/workflows/build.yml。CI 环境下 npm 不会自动下载 Electron 二进制，因此工作流中显式执行 node node_modules/electron/install.js。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| Ctrl+K | 命令面板 |
| Ctrl+N | 新建内容 |
| Ctrl+F | 搜索 |
| Ctrl+1 ~ Ctrl+6 | 切换主模块 |
| Ctrl+Z | 撤销 |
| Enter / Esc | 确认 / 关闭弹窗 |

## 数据与隐私

应用完全本地运行，无登录与网络上传。便签数据为单个 JSON 文件，语音附件保存在独立音频目录；备份支持 JSON 内嵌音频以及 xlsx / docx 转换并附带音频附件。加密分类使用 Windows DPAPI 绑定当前账户，重装系统后需重新绑定 Windows Hello。

## 许可证

MIT
