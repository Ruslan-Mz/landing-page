# Архитектурные решения (ADR)

Формат — MADR 4. Одно решение — один файл; принятые решения не переписываются,
а заменяются новыми с `supersedes`.

| № | Решение | Статус | Дата |
|---|---|---|---|
| [0001](0001-geo-split-hosting-yandex-ru-netlify-global.md) | Два хостинга с разделением по стране: РФ → Yandex Object Storage, остальные → Netlify | proposed | 2026-11-07 |
| [0002](0002-gcore-dns-as-authoritative-geodns.md) | Gcore DNS (бесплатный тариф) как авторитетный DNS с гео-ответом | proposed | 2026-11-07 |
| [0003](0003-notes-section-markdown-collection.md) | Раздел «Заметки»: статьи-файлы Markdown в коллекции Astro, вне двух лиц | accepted | 2026-12-25 |
