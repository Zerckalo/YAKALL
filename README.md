<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:4f7cff,100:6366f1&height=180&section=header&text=YU%20AutoSolver&fontSize=52&fontColor=ffffff&fontAlignY=38&desc=%D0%A3%D0%BC%D0%BD%D0%BE%D0%B5%20%D1%80%D0%B0%D1%81%D1%88%D0%B8%D1%80%D0%B5%D0%BD%D0%B8%D0%B5%20%D0%B4%D0%BB%D1%8F%20%D0%AF%D0%BD%D0%B4%D0%B5%D0%BA%D1%81%20%D0%A3%D1%87%D0%B5%D0%B1%D0%BD%D0%B8%D0%BA%D0%B0&descAlignY=62&descSize=17" width="100%" alt="YU AutoSolver Banner" />

<p>
  <img src="https://img.shields.io/badge/Manifest-V3-4f7cff?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/JavaScript-ES2023-f7df1e?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript" />
  <img src="https://img.shields.io/badge/AI-Gemini%20%2F%20OpenAI%20API-6366f1?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Gemini API" />
  <img src="https://img.shields.io/badge/Browser-Chromium-22c55e?style=for-the-badge&logo=brave&logoColor=white" alt="Chromium" />
</p>

<p>
  <a href="#-возможности"><b>Возможности</b></a> •
  <a href="#-поддерживаемые-типы-заданий"><b>Типы заданий</b></a> •
  <a href="#-установка"><b>Установка</b></a> •
  <a href="#%EF%B8%8F-настройка"><b>Настройка</b></a> •
  <a href="#-структура-проекта"><b>Структура</b></a>
</p>

</div>

---

## 🖼️ Интерфейс

<table>
  <tr>
    <td width="300" align="center">
      <img src="assets/preview.png" height="400" alt="image" src="https://github.com/user-attachments/assets/61393b99-d404-4315-ae34-aa21703647df" />
" width="270" alt="Интерфейс YU AutoSolver" />
    </td>
    <td>
      <h3>Тёмная тема и всё под рукой</h3>
      <ul>
        <li>⚡ <b>Запуск в один клик</b> — кнопка <code>Решить</code> и переключатель авто-режима</li>
        <li>🔄 <b>Полная автоматизация</b> — тумблеры для автоотправки <code>«Ответить»</code> и перехода <code>«Дальше»</code></li>
        <li>🌐 <b>Быстрые пресеты</b> — мгновенный выбор между прокси (без VPN) и прямым Google API</li>
        <li>🔒 <b>Безопасность</b> — скрытие API-ключа и локальное хранение в <code>chrome.storage.local</code></li>
      </ul>
    </td>
  </tr>
</table>

---

## ✨ Возможности

- 🧠 **Единый мультимодальный анализ страницы** — парсит текст, таблицы, формулы, изображения и сразу несколько разных виджетов на одной странице за один запрос к ИИ.
- 🔄 **Автоматическая работа над ошибками** — при неверном ответе и наличии попыток нажимает «Ещё раз», сохраняет уже верные заблокированные поля, передаёт модели список прошлых ошибок и пробует снова (до 2 повторов).
- 🎯 **Точная работа с визуальными заданиями** — рендерит доски перетаскивания (`dragimage`) и графы (`polylines`) на `<canvas>` с чёткой разметкой слотов и плиток, чистит доску перед разбором и аккуратно доводит плитки до центра слота.
- 🔌 **Гибкое подключение к API** — поддержка прокси без VPN, прямого Google Gemini API и любых OpenAI-совместимых мультимодальных моделей.

---

## 🧩 Поддерживаемые типы заданий

| Тип задания | Класс на сайте | Как решает расширение |
| :--- | :--- | :--- |
| 📝 **Поля ввода** | `inline-input_type_field` | Вводит значения напрямую через React-совместимый сеттер с генерацией событий `input`/`change`. |
| 📋 **Выпадающие списки** | `inline-input_type_choice` | Открывает селект и выбирает нужный вариант по тексту (с фолбэком на управление с клавиатуры). |
| ☑️ **Выбор варианта(ов)** | `marker-type_choice` | Поддерживает radio и checkbox (включая варианты с картинками), снимает лишние галочки при повторе. |
| 🔗 **Соответствия («Макароны»)** | `marker-type_macaroni` | Соединяет пины кликами или плавным перетаскиванием, отслеживая появление SVG-линий. |
| 🧱 **Перетаскивание плиток** | `marker-type_dragimage` | Размечает слоты `F0..Fn` и плитки `C0..Cn`, учитывает стопки, перетаскивает по плавной траектории и дотягивает при сдвиге. |
| 📈 **Соединение точек** | `marker-type_polylines` | Размечает области `P0..Pn` на `<canvas>`, соединяет пары вершин перетаскиванием или кликами. |

---

## 🚀 Установка

> [!NOTE]
> Расширение работает во всех браузерах на базе Chromium: **Google Chrome**, **Яндекс Браузер**, **Microsoft Edge**, **Brave**, **Opera**.

1. Скачайте репозиторий (**Code → Download ZIP**) или склонируйте его:
   ```bash
   git clone https://github.com/<your-username>/YAKALL.git
   ```
2. Откройте страницу расширений в браузере:
   - Chrome / Edge / Brave: `chrome://extensions`
   - Яндекс Браузер: `browser://extensions`
3. Включите **«Режим разработчика»** (переключатель в правом верхнем углу).
4. Нажмите **«Загрузить распакованное расширение»** (*Load unpacked*) и выберите папку **`ya-autosolver`**.
5. Откройте любое задание на [education.yandex.ru](https://education.yandex.ru/) и настройте расширение.

---

## ⚙️ Настройка

### Режимы работы
- **Авто-решение** — автоматически запускает решение при открытии новой карточки задания.
- **Нажимать «Ответить»** — самостоятельно отправляет заполненный ответ и запускает работу над ошибками при неудаче.
- **Автопереход «Дальше»** — автоматически переходит к следующему заданию после верного решения (или пропускает информационные слайды без полей).

### Подключение к API

| Пресет | API URL | Когда использовать |
| :--- | :--- | :--- |
| 🚀 **Прокси (без VPN)** | `https://gemprox.vercel.app/api/proxy` | Если прямой доступ к Google API ограничен |
| 🌍 **Google (с VPN)** | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | При наличии VPN или прямого доступа |

- **Модель по умолчанию:** `gemini-3.5-flash-lite` (поддерживается любая OpenAI-совместимая мультимодальная модель).
- **API Key:** вставьте ключ вручную и нажмите **«Сохранить настройки»**.

> [!WARNING]
> Никогда не публикуйте свой `API Key` в открытых репозиториях и не прикрепляйте архивы с ключами к коммитам. Ключ хранится локально в `chrome.storage.local` вашего браузера.

---

## 📁 Структура проекта

```text
ya-autosolver/
├── manifest.json     # Конфигурация расширения (Manifest V3)
├── background.js     # Service Worker: запросы к LLM, системный промпт, парсинг JSON, захват вкладки
├── content.js        # Парсинг DOM, рендер canvas, эмуляция ввода и перетаскивания
├── popup.html        # Разметка и стили окна настроек
└── popup.js          # Логика настроек и синхронизация с chrome.storage.local
```

<details>
<summary><b>🔧 Подробнее под капотом (нажмите, чтобы развернуть)</b></summary>

1. `content.js` собирает все блоки `.problem-block` в единый структурированный промпт, игнорируя скрытые спойлеры (`.spoiler__content_closed`) и служебные элементы.
2. Изображения, `dragimage` и `polylines` растеризуются в JPEG через `<canvas>` (с автоматическим фолбэком на `captureVisibleTab` при CORS-ограничениях).
3. `background.js` отправляет текст и изображения модели с требованием сначала пошагово расписать решение (`reasoning`), затем трижды перепроверить вычисления и индексы (`verification`), и только после этого вернуть строгий JSON с ответами.
4. При получении HTTP `429` или `503` фоновый скрипт автоматически делает до 4 попыток с нарастающей задержкой.

</details>

---

## 📌 Дисклеймер

> [!IMPORTANT]
> Проект создан исключительно в образовательных и исследовательских целях (изучение Chrome Extensions Manifest V3, автоматизации DOM-событий и интеграции мультимодальных LLM). Ответственность за использование расширения лежит на пользователе.

<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:4f7cff,100:6366f1&height=90&section=footer" width="100%" alt="Footer" />
</div>
