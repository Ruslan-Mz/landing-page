# Двойной хостинг: Netlify для мира, Yandex для РФ

Решения и их обоснование: [ADR 0001](docs/adr/0001-geo-split-hosting-yandex-ru-netlify-global.md)
(схема) и [ADR 0002](docs/adr/0002-gcore-dns-as-authoritative-geodns.md) (DNS).
Здесь — как это поднять и как поддерживать.

```
                     ┌─ резолвер в РФ ──→ Yandex Object Storage (бакет mozhaev.pro)
mozhaev.pro ─ Gcore ─┤
                     └─ все остальные ──→ Netlify (75.2.60.5)

почта (MX, SPF, DKIM, DMARC, SRV) ──→ Fastmail, без гео
```

Одна сборка уезжает на обе площадки через GitHub Actions, поэтому копии не
расходятся. Каждая площадка — полный сайт: если геоопределение ошиблось,
человек всё равно видит сайт.

Порядок фаз важен: каждая заканчивается проверкой и откатывается одним
действием, а DNS трогается только после того, как обе площадки готовы.

---

## Фаза 0. Netlify на автодеплой

Сейчас Netlify обновляется вручную. Сначала переводим его на CI — тогда
любой push обновляет сайт, а позже и обе площадки сразу.

1. Netlify → User settings → Applications → **Personal access token**.
2. Netlify → сайт → Site configuration → **Site ID**.
3. GitHub → Settings → Secrets and variables → Actions:
   секреты `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID`,
   `GLOBAL_ORIGIN_URL=https://<имя-сайта>.netlify.app/`;
   переменная `DEPLOY_GLOBAL=true`.
4. Push → в Actions зелёные `build`, `deploy-global`, `verify`.

Откат: удалить переменную `DEPLOY_GLOBAL`.

## Фаза 1. Российская площадка (DNS не трогаем)

1. **Yandex Cloud**, платёжный аккаунт физлица с российской картой.
2. **Бакет `mozhaev.pro`** (имя строго = домену):
   чтение объектов — «Для всех»; Настройки → Веб-сайт → Хостинг,
   главная `index.html`, ошибка `404.html`.
3. **Бакет `www.mozhaev.pro`**: Веб-сайт → «Переадресация» на `mozhaev.pro`,
   протокол https.
4. **Сервисный аккаунт** `site-deploy`, роль `storage.editor` на каталог →
   статический ключ доступа (секрет показывается один раз).
5. **GitHub, секреты:** `RU_S3_KEY_ID`, `RU_S3_SECRET`,
   `RU_S3_BUCKET=mozhaev.pro`, `RU_S3_ENDPOINT=https://storage.yandexcloud.net`,
   `RU_ORIGIN_URL=http://mozhaev.pro.website.yandexcloud.net/`;
   переменная `DEPLOY_RU=true`. Push.
   `RU_ORIGIN_URL` — по http: на `*.website.yandexcloud.net` нет валидного
   сертификата для бакета с точками в имени.
6. **Проверка:** `http://mozhaev.pro.website.yandexcloud.net/` — стили и
   шрифты на месте; `/dev/`, `/ru/`, `/dev/ru/` открываются, `/nope/` → 404;
   `curl -sI .../_astro/<любой>.woff2` → `content-type: font/woff2`;
   когда опубликована статья с картинкой,
   `curl -sI .../_astro/<любой>.webp` → `content-type: image/webp`.
7. **Сертификат:** Certificate Manager → Let's Encrypt на `mozhaev.pro` и
   `www.mozhaev.pro`, проверка через DNS. CNAME `_acme-challenge`, который
   покажет консоль, добавить **пока в Namecheap** (в фазе 2 он переедет
   вместе с зоной и останется навсегда — по нему идёт продление).
8. Когда статус `Issued`: оба бакета → Безопасность → **HTTPS** → источник
   Certificate Manager. После этого http→https включается сам.
9. **Адреса эндпоинта:** `dig +short mozhaev.pro.website.yandexcloud.net` —
   записать IP в `docs/dns-zone.md`. Именно они пойдут в гео-ответ для РФ.
10. **HTTPS до переключения DNS:**
    `curl -sI --resolve mozhaev.pro:443:<IP из п.9> https://mozhaev.pro/` →
    200 и сертификат Let's Encrypt на `mozhaev.pro`.

Откат: удалить переменную `DEPLOY_RU`. На посетителей фаза 1 не влияет.

## Фаза 2. Перенос зоны в Gcore (без гео)

Цель фазы — сменить DNS-провайдера так, чтобы **ничего не изменилось**:
сайт по-прежнему на Netlify, почта по-прежнему работает.

1. **Список записей.** Namecheap → Advanced DNS — выписать все записи в
   `docs/dns-zone.md`. Ожидаемый состав:
   - `A @ 75.2.60.5`, `CNAME www → <сайт>.netlify.app` (или как сейчас);
   - Fastmail: `MX @ in1-smtp.messagingengine.com` (10) и `in2-smtp…` (20),
     такие же MX на `*`; `TXT @ v=spf1 include:spf.messagingengine.com ?all`;
     `CNAME fm1._domainkey → fm1.mozhaev.pro.dkim.fmhosted.com`, так же fm2,
     fm3; `TXT _dmarc`; SRV-записи автонастройки клиентов;
   - `CNAME _acme-challenge` от Yandex (фаза 1, п.7);
   - TXT-подтверждения (Google Search Console и т. п.), если есть.

   Сверить с актуальным списком Fastmail (ссылка внизу) — переносить надо то,
   что реально стоит в зоне, а не шаблон.
2. **Gcore** → DNS → добавить зону `mozhaev.pro`, внести все записи из п.1
   как обычные (не динамические), TTL 300.
3. **Проверка до делегирования** — зона у Gcore уже отвечает, хотя мир о ней
   ещё не знает:
   - из ЕС: `dig @<ns1 gcore> mozhaev.pro A`, `MX`, `TXT`,
     `dig @<ns1 gcore> fm1._domainkey.mozhaev.pro CNAME` — совпадают со списком;
   - **из РФ** (знакомый с терминалом или любой сервер в РФ): те же запросы.
     Если серверы Gcore из РФ не отвечают — **стоп**, переход на ClouDNS
     (ADR 0002). Это главный риск всей схемы.
4. **DNSSEC в Namecheap** должен быть выключен (если был включён) — иначе
   после смены NS домен перестанет резолвиться.
5. Namecheap → Domain → Nameservers → **Custom DNS** → NS из Gcore.
6. **Ждать и проверять** (до 48 ч, обычно часы):
   `dig NS mozhaev.pro` отдаёт Gcore; сайт открывается; Fastmail → Settings →
   Domains → проверка зелёная; тестовое письмо наружу и внутрь.

Откат: вернуть в Namecheap «Namecheap BasicDNS». Записи там остаются, пока
их не удалить, — поэтому в Namecheap ничего не удаляем ещё месяц.

## Фаза 3. Включение гео

1. Gcore → запись `A @` → режим динамического ответа (dynamic RRset):
   - значения с меткой страны **RU** → IP эндпоинта Yandex (фаза 1, п.9);
   - значение по умолчанию → `75.2.60.5`;
   - TTL 300.
2. `www` — `CNAME www → mozhaev.pro`: так он наследует гео корня и не
   требует второй динамической записи (на бесплатном тарифе она одна).
   На стороне Yandex его подхватывает бакет `www.mozhaev.pro`, на стороне
   Netlify — домен `www` в настройках сайта.
3. **Проверка ответов по подсети** (ECS):
   `dig @<ns gcore> mozhaev.pro A +subnet=77.88.8.0/24` → адреса Yandex;
   `dig @<ns gcore> mozhaev.pro A +subnet=193.0.0.0/24` → `75.2.60.5`.
4. **Проверка глазами:** из РФ без VPN (мобильный интернет и домашний
   провайдер) и из ЕС. Признак площадки — заголовок `server`: у Netlify
   `Netlify`, у Yandex — свой.
5. **Health check** (на бесплатном тарифе одна проверка): на значение
   по умолчанию (Netlify). Если Netlify лежит, мир получает Yandex. Обратный
   вариант бессмыслен: Netlify из РФ всё равно недоступен.

Откат: снять динамический режим с `A @`, оставить `75.2.60.5` — все снова
на Netlify.

## Фаза 4. Наблюдение

Проверка `verify` в деплое идёт с серверов GitHub за пределами РФ: она
доказывает, что площадки работают, но не что они доступны из России.

- **Мониторинг из РФ:** ping-admin.ru или аналог — проверка
  `https://mozhaev.pro/` с российских узлов, уведомления на почту.
- **Сверка DNS** (план, ADR 0001): workflow по расписанию сравнивает
  РФ-ответ Gcore с текущими адресами `mozhaev.pro.website.yandexcloud.net`.
  Если Яндекс сменил адреса — workflow падает, и правка — одна запись.
- **Через месяц стабильной работы:** удалить старые записи в Namecheap,
  подумать о DNSSEC, перевести ADR 0001 и 0002 в `accepted`.

---

## Справочник: автодеплой

Каждая площадка включается своей переменной репозитория
(Settings → Secrets and variables → Actions → **Variables**):

| Переменная | Что включает |
|---|---|
| `DEPLOY_GLOBAL=true` | выкладку на Netlify и её проверку в `verify` |
| `DEPLOY_RU=true` | выкладку в бакет Yandex и её проверку в `verify` |

Без переменной job пропускается, workflow остаётся проверкой сборки.

| Секрет | Что это |
|---|---|
| `NETLIFY_AUTH_TOKEN` | персональный токен Netlify |
| `NETLIFY_SITE_ID` | ID сайта в Netlify |
| `RU_S3_KEY_ID`, `RU_S3_SECRET` | статический ключ сервисного аккаунта |
| `RU_S3_BUCKET` | `mozhaev.pro` |
| `RU_S3_ENDPOINT` | `https://storage.yandexcloud.net` |
| `GLOBAL_ORIGIN_URL` | `https://<сайт>.netlify.app/` |
| `RU_ORIGIN_URL` | `http://mozhaev.pro.website.yandexcloud.net/` |

Особенности выкладки в бакет (`deploy.yml`):
- порядок: новые хешированные файлы → HTML → удаление лишнего; удалять
  первым нельзя — текущий HTML на минуту останется без своих файлов;
- `.woff2`, `.woff`, `.avif`, `.webp` выгружаются с явным `Content-Type` — иначе
  утилита ставит `application/octet-stream`, и браузер отбрасывает шрифты;
  `.webp` — картинки статей «Заметок» (ADR 0003);
- `_headers` (файл Netlify) в бакет не попадает;
- Object Storage не сжимает ответы — для страниц в десятки килобайт это
  приемлемо; если понадобится, Yandex CDN поверх бакета.

## Ссылки

- [Yandex Cloud: статический сайт в Object Storage](https://yandex.cloud/ru/docs/tutorials/web/static/console)
- [Yandex Cloud: свой домен для бакета](https://yandex.cloud/ru/docs/storage/operations/hosting/own-domain)
- [Fastmail: DNS-записи для своего домена](https://www.fastmail.help/hc/en-us/articles/360060591153)
- [Gcore: тарифы DNS](https://github.com/G-Core/product-documentation/blob/main/dns.mdx)
