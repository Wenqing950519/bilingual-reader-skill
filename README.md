# 雙語文獻閱讀器 · Bilingual Reader

把 arXiv 論文或公開英文網頁做成一份離線 HTML。每段英文下方接臺灣繁中譯文，可切換語言、劃重點、寫筆記，再另存含筆記的版本。翻譯由目前對話的模型完成，程式負責擷取、排版和結構檢查。

[開啟 Skill](bilingual-html-reader/SKILL.md) · [下載完整 Skill ZIP](https://github.com/Wenqing950519/bilingual-reader-skill/releases/download/v1.0.1/bilingual-html-reader.zip) · [外掛版與試讀](https://reader.lisheng.cv/)

## 免安裝試讀

在能讀取公開網址、執行 Python 和提供下載檔的 ChatGPT 或 Claude 對話，複製下方整段文字。第二個網址是含公式的英文短文，換成想讀的公開文章或 arXiv HTML 全文即可。

```text
請用這個 GitHub Skill 把下方文章全文做成可下載的英繁雙語 HTML，保留公式和筆記功能。只用這次對話的暫存空間，不安裝、不用既有的同名外掛。完成後請附上本版識別碼和驗證結果。
https://github.com/Wenqing950519/bilingual-reader-skill
https://raw.githubusercontent.com/Wenqing950519/bilingual-reader-skill/main/examples/reading-check.html
```

試讀完成時應有 7 段對照，原文與譯文各有一道公式。若平台只能讀到倉庫首頁，可改貼 [SKILL.md 原始檔](https://raw.githubusercontent.com/Wenqing950519/bilingual-reader-skill/main/bilingual-html-reader/SKILL.md)。若無法下載資源，可以把上方 ZIP 附在對話中，指定只解壓至暫存工作區。若平台只提供文字回覆，可請它先做段落對照。這種用法沒有離線檔的互動功能。

## 完整使用

Skill 入口為 [bilingual-html-reader/SKILL.md](bilingual-html-reader/SKILL.md)。下載後請保留整個 `bilingual-html-reader/` 資料夾，包含程式、閱讀器樣式、筆記功能和[翻譯規則](bilingual-html-reader/references/translation-rules.md)。此處提供獨立 Skill，外掛安裝需要使用[網站上的對應套件](https://reader.lisheng.cv/#guide)。

有 Python 3 和 Beautiful Soup 4 的環境可以在倉庫根目錄執行以下檢查。GitHub Raw 會將試讀頁標成純文字，所以範例用 `--input` 讀取同一份 HTML，以 `--url` 保留來源。一般公開 HTML 可省略 `--input`。先檢閱程式，再於隔離環境執行。

```sh
python -X utf8 bilingual-html-reader/scripts/reader.py doctor
python -X utf8 bilingual-html-reader/scripts/test_reader.py
python -X utf8 bilingual-html-reader/scripts/reader.py prepare --url https://raw.githubusercontent.com/Wenqing950519/bilingual-reader-skill/main/examples/reading-check.html --input examples/reading-check.html --job work/example
```

`prepare` 會擷取原文。接著依 Skill 的 `next`、`import` 逐批填入譯文，待 `pending=0` 後執行 `build` 與 `verify`。命令列程式不會自行呼叫翻譯服務。使用者需要有權處理來源內容，並遵守對話平台的額度與資料使用規則。

## 支援範圍

- arXiv 需有 HTML 全文。一般文章需能取得全文，原生 PDF、掃描檔與受限頁面不在範圍內。
- 保留可擷取的圖表與公式。圖片內的字、程式碼、作者資料與參考文獻條目維持原文。結構驗證通過後仍需核對重要譯句。
- 筆記預設存在瀏覽器。跨裝置前請另存含筆記 HTML 或匯出備份。
