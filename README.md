# Linear Board

同一個套件包含 **Codex** 同 **Antigravity App** 版。兩版都有第二行專案按鈕、浮動 Filters 同 Display，以及 Board／List 檢視。

喺 **Filters → Hide sub-issues** 可以只顯示最上層議題。看板可見同閒置時，每分鐘會自動更新議題。

**[下載 Linear Board 0.5.1](https://github.com/LS404-123/linear-board-plugins/releases/download/v0.5.1/Linear-Board-0.5.1.zip)** · [所有版本](https://github.com/LS404-123/linear-board-plugins/releases)

## Windows 自動安裝

1. 將 ZIP 解壓到一個會保留嘅資料夾。Codex 會記住呢個資料夾作為插件來源。
2. 喺呢個資料夾開啟 Terminal。需要 Node.js 22 或以上。
3. 執行 `node install.mjs` 睇會偵測到邊個平台，再執行 `node install.mjs --install`。兩邊都有就裝兩份，相同或更新嘅版本會保留。
4. 每個平台首次使用都要填入自己嘅 Linear Personal API Key。安裝包只包括程式檔案同說明。

| 平台 | 開啟看板及設定 |
| --- | --- |
| Codex 桌面版 | 喺左邊 **Explore** 搵 **Linear Board** 並固定到 sidebar。喺看板撳 **API key** 設定。 |
| Antigravity App 2.34.0+ | 喺 **Customizations → Installed → Linear Board** 啟用並填 key，再由左邊 **Plugins → Linear Board** 開看板。 |

## 手動安裝

- **Antigravity App** 喺套件根目錄執行 `agy plugin install ./antigravity`。亦可以按官方方法將 `antigravity` 資料夾放到 `~/.gemini/config/plugins/linear-board`。入 App 嘅 **Customizations → Installed** 設定 API key。[Antigravity 插件文件](https://antigravity.google/docs/plugins/#manual-plugin-installation)
- **Codex Windows** 喺套件根目錄執行 `codex plugin marketplace add .`，再執行 `codex plugin add linear-board@local-linear-board`。如果已經有同名 marketplace 指去另一個位置，安裝器會保留原有設定。[Codex 本機 marketplace 文件](https://developers.openai.com/plugins/build/plugins#add-a-marketplace-from-the-cli)

Antigravity 版可用其原生安裝方法喺 macOS／Linux 安裝。Codex 版嘅看板內金鑰儲存使用 Windows 帳戶加密。

## 原始碼

`codex/` 同 `antigravity/` 都有各自嘅原始碼、編譯檔同插件設定。要由原始碼重建，喺對應資料夾執行 `npm ci`、`npm run build` 同 `npm test`。

喺專案根目錄執行 `node --test shared/boardRefresh.test.mjs` 可以測試定時更新同分頁。

專案使用 [MIT 授權](LICENSE)。第三方授權見 [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)。
