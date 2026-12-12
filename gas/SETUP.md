# 後端建置指南（Google Sheets + Apps Script）

本系統完全獨立，不與既有關懷紀錄系統共用資料庫。

## 步驟 1：建立 Google 試算表與初始化
1. 到 Google Drive 新增一個空白的 **Google 試算表**，命名為「外展第一次接觸紀錄系統」。
2. 點選上方選單 **「擴充功能」→「Apps Script」**。
3. 刪除預設的 `myFunction`，將 [`Code.gs`](./Code.gs) 的內容完整貼入。
4. 先按一次 **儲存（Ctrl+S / Cmd+S）**。
5. 在編輯器上方函式下拉選單選擇 **`initDatabase`**，點選 **「執行」**。
   - 第一次執行會跳出「需要授權」，請點選「審查權限」→ 選自己的 Google 帳號 → 若出現未經 Google 驗證警告，點選「進階」→「前往…（不安全）」→「允許」。
   - 執行完成後回到試算表，會看到已自動建立 4 個分頁：`新朋友名單`、`聯繫紀錄`、`夥伴名單`、`活動清單`（並已將您的帳號自動登錄為管理員）。

## 步驟 2：部署為 Web App API
1. 在 Apps Script 編輯器右上角點選 **「部署」→「新增部署作業」**。
2. 齒輪圖示選擇類型：**「網頁應用程式」**。
3. 設定如下：
   - **說明**：`v1`
   - **執行身分**：`我`（您的帳號）
   - **誰可以存取**：`所有人`（註：所有 API 請求都會驗證前端傳來的 Google 登入 ID Token，未登入無法讀寫任何資料）
4. 點選 **「部署」**，複製產生的 **「網頁應用程式網址」**（結尾為 `/exec`）。

## 步驟 3：申請 Google 登入用戶端 ID（OAuth Client ID）
為了讓前端（GitHub Pages）使用 Google 帳號免密碼登入，請進行一次性的免費設定：
1. 前往 [Google Cloud Console](https://console.cloud.google.com/)，建立一個新專案（例如 `Outreach-First-Contact`）。
2. 左側選單進入 **「API 和服務」→「OAuth 同意畫面」**（或 Google Auth Platform）：
   - User Type 選 **「外部（External）」**，填寫應用程式名稱與您的 Email 后儲存即可（不需要提交審查，一般登入 `email/profile` 可直接使用）。
3. 進入 **「憑證」→「+ 建立憑證」→「OAuth 用戶端 ID」**：
   - 應用程式類型選 **「網頁應用程式」**。
   - **已授權的 JavaScript 來源** 請加入：
     - 本機測試：`http://localhost:5500` 或 `http://127.0.0.1:5500`（依您本地預覽埠號）
     - 正式上線：`https://peterpeng-maker.github.io`
   - **已授權的重新導向 URI** 請加入（手機與 PWA 跳轉登入必要設定，避免兩步驟驗證彈窗卡在空白畫面）：
     - 本機測試：`http://localhost:5500/` 或 `http://127.0.0.1:5500/`
     - 正式上線：`https://peterpeng-maker.github.io/outreach-first-contact/`
4. 建立後複製 **「用戶端 ID」**（格式類似 `123456789-xxxx.apps.googleusercontent.com`）。
5. 將這串用戶端 ID 同時填入：
   - Apps Script 的 `Code.gs` → `CONFIG.GOOGLE_CLIENT_ID`，然後按 **「部署」→「管理部署作業」→ 編輯（鉛筆）→ 版本選「建立新版本」→「部署」**。
   - 前端根目錄的 [`config.js`](../config.js) → `GOOGLE_CLIENT_ID`（`WEB_APP_URL` 已預先填入您的網址）。

## 步驟 4：發佈前端至 GitHub Pages
1. 在 GitHub（`peterpeng-maker`）建立新的公開 Repository（例如 `outreach-first-contact`）。
2. 將 `outreach-first-contact` 資料夾內容（含 `index.html`、`style.css`、`app.js`、`config.js`）推送至 `main` 分支。
3. 到該 Repository 的 **Settings → Pages**：
   - **Source** 選 `Deploy from a branch`
   - **Branch** 選 `main`、資料夾選 `/ (root)`，點選 **Save**。
4. 等待約 1–2 分鐘，即可透過 `https://peterpeng-maker.github.io/outreach-first-contact/` 使用系統。

