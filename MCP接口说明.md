# 织影 Codex MCP 接口说明

## 连接方式

先启动本地网页服务：`http://127.0.0.1:8765/`。在 Codex 中执行一次：

```powershell
codex mcp add huoniao -- node "<织影实际安装目录>\mcp.mjs"
codex mcp get huoniao
```

本服务使用本地 stdio MCP。Codex 调用的工具与网页共用同一个 `data/workspace.json`，不直接改 JSON 文件。API Key 由网页设置，使用 Windows 当前用户加密后保存在 `data/api-key.dpapi`，重启自动恢复；MCP 不提供读取密钥的工具。注册后若当前聊天没有显示工具，可开新聊天。

## 工具清单

| 工具 | 作用 | 关键输入 |
| --- | --- | --- |
| `get_workspace` | 获取全部对标视频、款式、颜色、对应提示词、批次及任务 | 无 |
| `get_media_paths` | 获取对标原视频和各颜色主图的本机绝对路径 | 无 |
| `view_benchmark_frames` | 抽取一条对标视频开头、中间、结尾的画面供 Codex 分析 | `benchmarkId` |
| `view_color_image` | 让 Codex 直接查看一款颜色主图 | `styleId`, `variantId` |
| `create_benchmark` | 新增对标视频资料 | `name`, 可选 `prompt`, `scope` |
| `update_benchmark` | 修改对标名字、提示词、允许替换范围 | `benchmarkId`，要修改的字段 |
| `upload_benchmark_video` | 用本机视频路径替换该对标视频文件 | `benchmarkId`, `filePath` |
| `delete_benchmark` | 删除对标视频及其对应提示词 | `benchmarkId` |
| `create_style` | 新增款号和款式名字 | `sku`, 可选 `name` |
| `update_style` | 修改款号或款式名字 | `styleId`，要修改的字段 |
| `delete_style` | 删除款式、颜色、图片和对应提示词 | `styleId` |
| `create_color` | 在款式下新增颜色、面料和细节描述 | `styleId`, `color`，可选 `fabric`, `details` |
| `update_color` | 修改颜色名字、面料或细节描述 | `styleId`, `variantId`，要修改的字段 |
| `organize_colors_batch` | 批量更新多款颜色的面料与细节提示词 | `items[]`: `styleId`, `variantId`, `fabric`, `details` |
| `upload_color_image` | 用本机图片路径替换该颜色的主图 | `styleId`, `variantId`, `filePath` |
| `delete_color` | 删除颜色、图片和对应提示词 | `styleId`, `variantId` |
| `set_pair_prompt` | 保存一组对标 × 颜色的最终提示词 | `benchmarkId`, `variantId`, `prompt` |
| `set_pair_prompts_batch` | 一次批量保存最多 500 组最终提示词 | `items[]`: `benchmarkId`, `variantId`, `prompt` |
| `export_ready_tasks` | 读取资料齐全的组合清单 | 无 |
| `get_connection_status` | 读取 API 地址、代理模式、密钥是否已设置 | 无 |
| `check_api_connection` | 只读检查账户、额度、视频模型和价格 | 无 |
| `preview_batch` | 只读预览选定组合及费用估算 | `model`, `pairKeys[]`，可选秒数、画面比例、分辨率 |
| `submit_batch` | 实际提交可能计费的视频生成批次 | 同上，且 `userConfirmed: true` |
| `list_results` | 获取批次状态和成片本机绝对路径 | 无 |
| `get_job_detail` | 按任务 ID 读取生成历史详情、实际提交请求和本机素材快照路径 | `jobId` |
| `export_style_archive` | 导出全部款式颜色、图片和描述到 ZIP | 可选 `outputPath` |
| `preview_style_archive` | 预览 ZIP 导入将新增、更新的数量 | `filePath` |
| `import_style_archive` | 确认后批量导入 ZIP | `filePath`, `userConfirmed: true` |

`benchmarkId`、`styleId`、`variantId` 从 `get_workspace` 获取。`pairKeys[]` 的格式是 `benchmarkId:variantId`。原视频与图片上传后统一存入项目 `data/assets`；`get_media_paths` 返回当前有效文件的位置，`upload_*` 工具负责替换并更新引用。历史批次使用自己的素材快照，不受后续图片替换影响。

在“对应提示词”页选择对标视频和款式颜色后，点击“一键复制给 Codex / Claude”，即可得到包含这组 ID 的短指令。将它粘贴给已连接 `huoniao` MCP 的助手；助手应读取最新资料和素材、整理最终提示词，调用 `set_pair_prompt` 仅覆写该组，再调用 `get_workspace` 复核。若 Claude 尚未连接本地 MCP，需先为 Claude 配置同一个 `mcp.mjs`，不能只靠粘贴指令完成写回。网页的“读取 MCP 写回结果”会把这组最新保存内容放回编辑框。

快捷指令模板可在网页“API 设置 → Codex / Claude 整合指令模板”编辑、预览并保存到本机。占位符 `{{benchmarkId}}`、`{{styleId}}`、`{{variantId}}` 必须保留；保存接口为 `PUT /api/settings/pair-handoff`，JSON 字段 `template`，传空字符串可恢复默认。默认模板要求从对标资料及原声核对口播，把可确认的逐字台词和时间点写进最终提示词。生成接口默认只收到提示词和款式图片，原视频音轨不上传；提示词无法保证原声被保留，若需精确口播应另做配音或音轨流程。

## 建议给 Codex 的任务描述

> 使用 huoniao 工具读取全部对标视频和款式资料。查看每种颜色主图，抽取对标视频画面，归纳可见的面料、颜色、版型和装饰细节。先给我预览分类与每组最终提示词，再批量写入。提示词尽量保留原视频的场景、人物、镜头、动作和节奏，只替换服装。暂不提交生成。

确认内容后，可再说：

> 把刚才确认的颜色描述与“对标视频 × 颜色款”最终提示词批量保存。调用模型目录和批次预览给我看数量、模型及费用估算；我确认后再生成。

抽帧只包含最多三张静态画面，依赖本机 FFmpeg。无法从主图确定的面料成分、厚度或工艺不应臆测。红鸟 API 文档未承诺逐帧局部替换，因此“只变衣服”是提示词目标，最终效果需要样片验证。

## 款式 ZIP 格式

网页“本地档案”支持直接下载和导入 ZIP。MCP 对应 `export_style_archive`、`preview_style_archive`、`import_style_archive`。ZIP 内有 `manifest.json` 与 `images/`：

```json
{
  "format": "huoniao-style-archive",
  "version": 1,
  "styles": [
    {
      "sku": "7708",
      "name": "衬衫",
      "variants": [
        { "color": "黑色", "fabric": "细纹棉布", "details": "翻领、单排扣", "image": { "file": "images/0-0.png", "name": "黑色主图.png", "mime": "image/png" } }
      ]
    }
  ]
}
```

导入按款号、颜色合并；同名颜色的面料、细节文字和 ZIP 中提供的图片会更新，没有图片的条目会保留现有图片。导入前可预览新增与更新数量。单张图片最多 20 MB，压缩包最多 250 MB，最多 500 张图片。对标视频和最终组合提示词不在款式 ZIP 内，可用 `export_ready_tasks` 另行导出组合清单。

## 代理与生成确认

API 地址默认 `https://open.hongniaoai.com/v1`。本地服务会读取 Windows 系统代理；若需要固定端口，可在网页“API 设置”填写 `http://127.0.0.1:端口`。留空表示自动检测。代理地址不应包含账号密码。

批次面板只列出模型目录中支持单张参考图、且不强制要求参考视频的模型。时长、画面比例和分辨率选项由实时模型目录生成；预览和提交接口也会按目录校验，不支持的值会返回错误。默认仅上传款式主图并发送该组合最终提示词，对标视频留在本地供整理提示词时参考。`preview_batch` 不产生费用；`submit_batch` 会上传图片并请求平台创建视频，可能扣费。只有用户明确确认批次数量与估算费用后才设置 `userConfirmed: true`。若创建请求超时且任务 ID 不明，工作台标记“待人工核对”，不会自动重发。

文档只提供 `GET /v1/videos/{taskId}` 查询完成状态，没有视频完成回调或自动下载到用户电脑的能力。工作台保存任务 ID，每隔至少 3 秒查询；完成后把 `video_url` 下载至 `data/results`。若重启时发现本地成片已存在且非空，会直接标记完成，避免再次下载。
