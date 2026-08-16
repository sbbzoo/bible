# 聖經筆記網站

靜態前端 + Supabase（登入後筆記／分類／標籤雲端同步）。

## 本機預覽

```bash
python3 -m http.server 8765
```

打開 http://localhost:8765

## GitHub Pages 部署

1. GitHub 倉庫 → **Settings** → **Pages**
2. **Source**：Deploy from a branch
3. Branch：`main` / `/ (root)` → Save
4. 數分鐘後網址約為：https://sbbzoo.github.io/bible/

## Supabase 上線設定

在 Dashboard → **Authentication** → **URL Configuration** 加上：

- Site URL：`https://sbbzoo.github.io/bible`
- Redirect URLs：
  - `http://localhost:8765/**`
  - `https://sbbzoo.github.io/bible/**`

資料表請執行 `supabase/schema.sql`。

`anon` key 可放在前端（已設 RLS，每人只能讀寫自己的資料）。勿把 `service_role` key 放進網站。
