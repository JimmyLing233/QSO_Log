# 界面翻译

界面文字以简体中文为原文，其他语言是“原文 → 译文”的对照表。

| 语言 | 文件 | 说明 |
|---|---|---|
| 简体中文 `zh-Hans-CN` | （原文） | 代码里直接写 |
| 繁体中文（中国台湾）`zh-Hant-TW` | 生成 | OpenCC 转换 + 术语表 + `zh-Hant-TW.overrides.json` |
| 繁体中文（中国香港）`zh-Hant-HK` | 生成 | 只收和台湾繁体不同的条目，其余回退到 `zh-Hant-TW` |
| 英文 `en` | `en.json` | 美式拼写 |
| 英文（英式）`en-GB` | 生成 | 由 `en.json` 改拼写（colour、licence…），`en-GB.manual.json` 可人工补充 |
| 日文 `ja` | `ja.json` | です・ます体；按钮用名词 |

网页从 `app/static/i18n-<语言>.json` 读译文；服务器（`app/i18n.py`）用同一批文件翻译接口错误。

## 改了界面文字之后

```bash
node docs/tools/i18n_extract.js        # 重新收集原文，写 docs/i18n/source.json
```

新出现的原文要在 `en.json`、`ja.json` 里补上译文，然后：

```bash
python3 docs/tools/i18n_engb.py        # 生成英式拼写差异层
python3 docs/tools/i18n_build.py       # 生成 app/static/i18n-*.json（繁体由这里转换）
node tests/test_i18n.js                # 检查齐全、一致
```

生成繁体需要 `pip install opencc`。地名表（`app/static/i18n-places-*.json`）由 `python3 docs/tools/i18n_places.py` 生成，需要 `pip install opencc pypinyin`；只有 `regions.json`、`countries.json` 变了才需要重新生成。

## 写代码时

- 界面文字一律写成 `_('原文')`；带变量的写成整句模板 `_('已导入 {0} 条', [n])` 或 `_('{label}超出范围', { label: x })`，不要把一句话拆成几段拼接（各语言语序不同）。
- 先选好原文再翻译的写成 `_(cond ? N_('原文甲') : N_('原文乙'))`，`N_()` 只是让收集脚本找到它。
- 记录里的地名（国家、省市区县）显示时用 `P(名称)`，保存的值不变。
- 服务器的错误写成 `ApiError(400, "模板 {name}", name=值)`；要在网页上显示的服务器文字用 `T_("原文")` 标记，网页端再 `_()`。
- 同一个原文在不同地方意思不同时（例如“快”），给出完整的句子作原文，不要共用短词。

## 校对与反馈

繁体（台湾、香港）和日文由程序和人工翻译初稿生成，还没有当地使用者逐条校对。发现用词不地道、不准确的地方：

- 台湾繁体：改 `zh-Hant-TW.overrides.json`（原文 → 译文）；如果是常用术语，在 `glossary.csv` 加一行，写明 `tw_avoid`（台湾不用的写法）。
- 香港繁体：改 `zh-Hant-HK.overrides.json`，术语同样写进 `glossary.csv` 的 `hk_avoid`。
- 英文、日文：直接改 `en.json`、`ja.json`。

改完运行上面的生成和测试命令。
