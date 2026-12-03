# 问答双栏 / Q&A split view

## 安装 / Install

这个仓库本身就是插件包（`package.json` 在根目录），无需构建。

1. DSH → **插件** → 添加插件，来源选 **GitHub 地址** 并填入本仓库地址；或选 **压缩包** 选择 `npm pack` 产出的 `.tgz`；或选 **本地目录** 指向本目录。
2. 安装完成后启用「问答双栏」。
3. 刷新页面；左侧栏底部出现「问答双栏」按钮。

This repository is the plugin package itself (`package.json` at the root); no build step.
Install it from **Plugins → Add plugin** by GitHub address, by a `.tgz` tarball, or by
local directory, enable it, then reload the page.

Tested against DSH 0.2.2-rc.5. The plugin rides on the transcript's internal
`data-chat-*` markers, so a later release may need an update; when the markers
change it falls back to the product's single-column transcript instead of
breaking it.

## 许可 / License

MIT — see [LICENSE](LICENSE).

DSH draws a conversation as one column: your prompt, then the reasoning, tool rows and final answer of that turn stacked underneath it. This plugin regroups the same column into two tracks so a turn reads as a question beside its answer.

- **两栏 / two columns.** Only the prompt of the turn stays in the left track. Every other row — a mid-answer interjection, a question card that asked you to choose, the process summary, tool calls, the final answer — goes into the right track, so a turn keeps one prompt and folds as a whole. A turn is laid out once, and the question spans the whole card, so a tall prompt never leaves a blank block under the first answer row.
- **每回合一个彩色画框 / one frame per turn.** Each turn is enclosed by a rounded accent-coloured frame drawn above the transcript. Frames alternate two accent tints and keep a fixed gap, so adjacent turns never share or overlap a border.
- **可拖动分割线 / draggable divider.** 分割线画在每个画框内部——只在圆角边框包住的那一段显示，画框之间的空隙、第一个画框上方和最后一个画框下方都没有线。把鼠标移到两栏之间会出现一个小握把，拖动即可调整宽度；也可以聚焦后按左右方向键（Shift 步子更大）。位置按浏览器记住。 The boundary is drawn by each card, so no line runs above the first card or below the last one; hovering the gap shows a grip.
- **双栏填满宽度 / fill the window width.** 默认打开：会话列不再受宿主阅读宽度限制，两栏铺满窗口左右两侧的空白。在 设置 → 通用 里可以关掉，回到居中的阅读宽度。 On by default; the switch is in Settings → General.
- **折叠旧回答 / fold older answers.** With the option on, a finished turn that is not the latest one folds down to its own summary row: the prompt stays in the left track, and every other row of the turn (process, tool cards, the answer) is hidden with the product's own `hidden="until-found"` marker, so in-page search still finds it. Opening that turn's summary restores it. When the summary is a plain duration label the product will not collapse (no process content), clicking that summary line itself expands or collapses the turn; no extra control is drawn. The newest turn, a running turn, and a turn without a recognizable summary row are never folded.

## Where the switches are

- 左侧栏底部、设置按钮旁边有一个 **问答双栏** 按钮，点击立即切换双栏视图，悬停提示当前状态。
- The sidebar foot has a **Q&A split** button beside Settings; it toggles the split view immediately and its tooltip states the current state.
- 最快的方式是**右键**左侧栏底部的「问答双栏」：弹出的快捷菜单里可以直接开关双栏、折叠旧回答、填满宽度。
- 三个开关同样在插件自己的页面里：**插件 → 问答双栏**，位于描述下方、组件列表上方。
- Right-click the **Q&A split** entry at the sidebar foot for a quick menu with the same three switches, without leaving the conversation.
- The bundle's own page in **Plugins → Q&A split** carries the three switches, **Q&A split view**, **Fold older answers**, and **Fill the window width**, between the description and the component list. All take effect at once.

A fresh install starts with the split view on, the fold off, and the fill-width option on, so every turn shows its complete question and answer side by side across the window. Turning the fold on trades that for a compact list of turns.

## What it touches

The plugin only decorates the rendered transcript: it sets the grid placement of rows it already finds, adds one frame layer, and toggles the `hidden` marker. Turning the split view off removes every attribute and style it wrote. When the fold switch is off it also restores the answers it hid. Recorded session events, the stored transcript, and the product's own fold state are never changed.

If the transcript is narrower than 480 px the split view stays off and the conversation keeps its single column; the fold still works.

It depends on these internal markers: `data-chat-flow`, `data-slot="conversation.chat.flow"`, `data-chat-turn`, `data-chat-flow-kind` (with `user`, `steering`, `assistant-step`, `turn-process`), `data-submission-echo`, `data-pending-steering`, and `data-open` / `aria-expanded` for a turn's process row. If a DSH release renames them, the plugin stops finding rows and leaves the conversation unchanged until it is updated.
