# 弹幕 AI 过滤器

一个运行在 Chrome / Edge 浏览器（其他浏览器未测试）中的 B 站弹幕过滤扩展，通过 **TypeSafe Jev** 或 **OpenRouter Decisions** 等接口对弹幕做语义判定，也可以配合正则和长度规则一起筛选。

> 考虑到速度和成本，AI 只看弹幕文字，不读取视频画面，可能出现误判。

## 界面预览

<table>
  <tr>
    <th align="center">主面板</th>
    <th align="center">设置与配置</th>
  </tr>
  <tr>
    <td align="center" width="35%"><img src="./assets/main-panel.webp" alt="主面板" width="280" /></td>
    <td align="center" width="65%"><img src="./assets/settings-panel.webp" alt="设置与配置" width="512" /></td>
  </tr>
  <tr>
    <th align="center" colspan="2">弹幕决策明细</th>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="./assets/decision-details.webp" alt="弹幕决策明细" width="800" /></td>
  </tr>
</table>

## 功能

- 支持 B 站普通视频页和番剧播放页。
- 支持多套配置文件（未填项自动继承 `default`），可分别设置接口、模型、提示词、屏蔽阈值及隐藏/替换方式，并支持 JSON 导入导出。
- 支持正则和长度规则，可在调用 AI 前直接强制屏蔽或放行。
- 支持全量分析与按播放进度分批处理的动态窗口模式；支持手动运行和切页自动运行。
- 提供请求数、Token 与费用统计、可点击跳转进度的弹幕保留率折线图，以及可筛选搜索的决策明细。
- 自动缓存已分析的视频结果，支持在设置中管理缓存，也支持导出和导入分析结果。

## 安装

1. 从 [Releases](https://github.com/AxolotlXMDev/barrage-ai-filter/releases) 下载最新版扩展压缩包并解压到固定目录（或按下方步骤从源码构建 `dist` 目录）。
2. 打开扩展管理页：Chrome 访问 `chrome://extensions/`，Edge 访问 `edge://extensions/`。
3. 开启“开发者模式”，点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的目录。
4. 打开或刷新 B 站视频页，弹幕栏中出现机器人图标即安装成功。

<img src="./assets/entry-icon.webp" alt="打开入口" width="360" />

安装后请保留该目录。更新文件后，在扩展管理页点击“重新加载”并刷新 B 站页面。

## 使用方法

1. 点击 B 站弹幕栏里的机器人图标打开面板（按住顶部标题栏可拖动位置）。
2. 点击右上角设置图标，在“配置文件”中填写 Base URL、Model 和 API Key，按需调整提示词、阈值、动态窗口或匹配规则后保存。
3. 返回主面板选择配置，点击“开始分析”。分析会调用第三方 API，费用由对应服务商收取。
4. 切到“自动”模式后，刷新或切换视频会自动处理；面板中也支持随时暂停屏蔽、查看决策明细或导出分析结果。

## 从源码构建

需要 Node.js 20.19+（20.x）或 22.12+。

```sh
npm ci
npm run build
```

构建完成后，按上面的安装步骤加载 `dist` 目录即可。

```sh
npm run typecheck          # 类型检查
npm test                   # 自动化测试
npm run package:extension  # Windows 下打包 ZIP（输出到 release 目录）
```

## 开源许可

本项目采用 [MIT License](./LICENSE) 开源，基于 [F-know/spoiler-barrage-ai-filter](https://github.com/F-know/spoiler-barrage-ai-filter) 改造。
