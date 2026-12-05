# Linear Board for Antigravity

喺 Antigravity App 左側 **Plugins → Linear Board** 開全頁看板，或者喺對話右邊撳 **＋ → Plugins → Linear Board** 開側欄。互動看板需要 Antigravity App 2.34.0 或以上。Antigravity IDE 同 `agy` 可以用文字工具。

- 第二行直接撳專案名切換。再撳一次就清除專案篩選。
- 右邊 **Filters** 可以組合狀態、負責人、優先度、標籤同週期。**Display** 可以用浮動框改分組同排序。
- 喺對話旁邊嘅看板打開 issue，再撳 **New Antigravity chat → Start chat**，就會用嗰個 issue 開一個獨立背景對話。

## 設定 Linear API key

喺 Antigravity **Customizations → Installed → Linear Board** 啟用插件，填入你自己嘅 Linear Personal API Key。要更換 key，都喺同一個位置改。[取得 Linear API key](https://linear.app/settings/account/security)

## 開發

```bash
npm ci
npm run build
npm test
agy plugin validate . --strict
agy plugin install .
```

更新後，可以喺 **Customizations → Installed → Linear Board → MCP → ⋮ → Restart** 重啟插件服務，再重新開看板。
