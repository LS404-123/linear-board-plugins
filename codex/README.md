# Linear Board for Codex

由本機 Antigravity 版 Linear Board 改編，沿用原有嘅看板、清單、篩選同 issue 編輯介面。桌面版支援由左邊欄開啟看板，亦可喺 Codex 對話入面要求開啟 Linear Board。

## 固定到左邊欄

喺 Codex 左邊欄打開 **Explore**（如果收咗入選單，先開 **More**），搵 **Linear Board**，再揀 **Pin to sidebar**。

更新插件之後，如果仍然見到舊版嘅環境變數說明，喺 Windows 版 Codex 按 **Ctrl+Q** 完全退出，重新開 Codex，再撳 **Linear Board**。

## 連接 Linear

1. 喺 Linear 嘅 **Settings → Security & access → Personal API keys** 取得個人 API key。
2. 開啟 **Linear Board**。首次使用時會直接顯示設定表格，之後可以撳看板右上角嘅 **API key** 更換。
3. 將 key 貼入 **Linear Personal API Key**，再撳 **Save key**。

插件會先向 Linear 驗證 key，再用 Windows 帳戶加密儲存。用同一個 Windows 帳戶開啟插件時會沿用已儲存嘅 key。
