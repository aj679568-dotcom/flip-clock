# 翻頁時鐘 — 網易雲音樂 API 後端

這是給翻頁時鐘（https://aj679568-dotcom.github.io/flip-clock/ ）用的個人後端，
部署在 Vercel 上，讓時鐘裡可以直接登入網易雲音樂、看自己的歌單和播放。

它包裝了開源套件
[`@neteasecloudmusicapienhanced/api`](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)
（Mineradio 桌面版用的也是同一系列的網易雲 API），但只開放一小份白名單功能，
不是把整套 API 公開出去。

## 部署步驟（Vercel）

1. 用 GitHub 帳號登入 [Vercel](https://vercel.com)，點 **Add New → Project**。
2. Import 既有的 `flip-clock` repo（時鐘本體在 repo 根目錄，GitHub Pages 照常運作，不受影響）。
3. 設定專案：
   - **Root Directory**：`netease-api`（重要，不要用 repo 根目錄）
   - **Framework Preset**：Other
   - Build Command / Output Directory：留空（不用填）
4. 展開 **Environment Variables**，新增一組：
   - Name：`API_TOKEN`
   - Value：自己想一串長一點的隨機密碼（例如 32 字元以上）。這串之後要填進時鐘的設定裡，
     兩邊要一模一樣。不要把這串密碼寫進 GitHub 或任何公開地方。
5. 點 **Deploy**，等部署完成，記下專案網址，例如
   `https://flip-clock-netease-api.vercel.app`。
6. 把這個網址和剛才的 `API_TOKEN` 填進時鐘的音樂設定，之後時鐘就會透過這個後端登入網易雲。

`vercel.json` 已把函式區域設為香港（`hkg1`，離網易雲伺服器近、延遲低）。
Vercel Hobby 免費方案只能選一個區域，這樣設定沒問題；
如果部署時 Vercel 對區域有意見，把 `vercel.json` 裡的 `regions` 那行拿掉即可，
功能不受影響，只是慢一點。

## 測試是否活著

瀏覽器打開（把網址換成你的）：

```
https://你的專案.vercel.app/api
```

看到 `{"ok":true,"service":"netease-api"}` 就是部署成功。
這個健康檢查是公開的，但不洩漏任何資訊。

## API 介面

所有功能都打同一個端點，用 POST 傳 JSON，並帶上密碼 header：

```
POST /api
Content-Type: application/json
x-api-token: <你的 API_TOKEN>

{ "action": "cloudsearch", "params": { "keywords": "周杰倫" }, "cookie": "<登入後拿到的 cookie，可省略>" }
```

回傳格式：

```json
{ "ok": true, "status": 200, "body": { "...": "網易雲原始回傳" }, "cookie": "登入類動作才會出現" }
```

支援的 action（白名單以外的一律拒絕）：

| action | 用途 | params |
| --- | --- | --- |
| `captcha_sent` | 發送簡訊驗證碼 | `phone`、`ctcode`（台灣填 `886`） |
| `login_cellphone` | 手機＋驗證碼登入 | `phone`、`captcha`、`countrycode`（台灣填 `886`） |
| `login_qr_key` | 取得 QR 登入 key | — |
| `login_qr_create` | 產生 QR code | `key`、`qrimg`（`true` 回傳圖片） |
| `login_qr_check` | 檢查 QR 是否已掃碼登入 | `key` |
| `login_status` | 檢查登入狀態 | —（帶 cookie） |
| `user_account` | 取得帳號資訊 | —（帶 cookie） |
| `user_playlist` | 我的歌單列表 | `uid`、`limit`、`offset` |
| `playlist_detail` | 歌單詳情 | `id` |
| `playlist_track_all` | 歌單全部歌曲 | `id`、`limit`、`offset` |
| `cloudsearch` | 搜尋 | `keywords`、`type`、`limit`、`offset` |
| `song_url_v1` | 取得播放網址 | `id`、`level`（預設 `exhigh`） |
| `lyric` | 歌詞 | `id` |
| `like` | 紅心／取消紅心 | `id`、`like` |
| `likelist` | 紅心歌曲 id 列表 | `uid` |

範例（登入流程，號碼與驗證碼為示意）：

```bash
# 1. 發送驗證碼
curl -X POST https://你的專案.vercel.app/api \
  -H 'content-type: application/json' -H 'x-api-token: <API_TOKEN>' \
  -d '{"action":"captcha_sent","params":{"phone":"0912345678","ctcode":"886"}}'

# 2. 用驗證碼登入，回傳的 cookie 由時鐘存在手機裡
curl -X POST https://你的專案.vercel.app/api \
  -H 'content-type: application/json' -H 'x-api-token: <API_TOKEN>' \
  -d '{"action":"login_cellphone","params":{"phone":"0912345678","captcha":"123456","countrycode":"886"}}'
```

## 安全與注意事項

- **個人使用**：這是非官方 API，網易雲隨時可能改版或擋下，請低調自用，不要公開分享你的後端網址和 token。
- **cookie 只存在手機**：登入憑證（cookie）由時鐘存在你的手機裡，每次請求才帶過來，
  這個後端不儲存、不記錄 cookie、電話號碼或驗證碼。不要在 Vercel 設定 `NETEASE_COOKIE`
  這個環境變數（套件有這個後門式預設，我們不需要它）。
- **一定要設 `API_TOKEN`**：沒設的話任何人知道網址就能用你的後端；
  設了之後沒有正確 header 一律回 401。時鐘設定裡填同一串。
- **CORS**：只允許時鐘的網域（`https://aj679568-dotcom.github.io`）和本機測試用的 localhost，
  其他網站的瀏覽器呼叫會被擋。
- **海外播放**：後端部署在海外時，網易雲有時不給播放網址，所以 `song_url_v1`
  預設會帶一個隨機中國 IP（`randomCNIP`）去請求；不想用的話在 params 傳 `"randomCNIP": false`，
  或自己指定 `"realIP"`。
- 登入方式只支援簡訊驗證碼和 QR 掃碼，刻意不支援密碼登入，減少憑證經手。
- Node 版本需求 22（`package.json` 的 `engines` 已指定，Vercel 會自動用）。
