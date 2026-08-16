# 聖經筆記網站

靜態前端 + Supabase（登入後筆記／分類／標籤雲端同步）。

## 本機預覽

```bash
python3 -m http.server 8765
```

打開 http://localhost:8765

## 用 Vercel 部署（建議，若網域已指去 Vercel）

1. 開 [https://vercel.com](https://vercel.com) → **Add New Project**
2. Import GitHub 倉庫 `sbbzoo/bible`
3. Framework Preset 選 **Other**，Root Directory 維持預設，直接 Deploy
4. 部署完成後，去專案 **Settings → Domains** 加：`bible.sbbzoo.com`
5. 若 DNS 早已指去 Vercel，通常會自動驗證；否則跟 Vercel 提示加 CNAME

正式網址：https://bible.sbbzoo.com

## Supabase 網址設定

Dashboard → **Authentication** → **URL Configuration**：

- **Site URL**：`https://bible.sbbzoo.com`
- **Redirect URLs**：
  - `https://bible.sbbzoo.com/**`
  - `http://localhost:8765/**`

資料表請執行 `supabase/schema.sql`。

`anon` key 可放在前端（已設 RLS）。勿把 `service_role` key 放進網站。

## GitHub Pages（可選，若唔用 Vercel）

Settings → Pages → branch `main` / root。  
自訂網域則另設 CNAME 至 `sbbzoo.github.io`。
