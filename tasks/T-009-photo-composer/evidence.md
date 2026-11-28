# Проверки T-009

- `npm test --prefix client` — 27/27, включая проверку объявления возможности фото только при явном включении.
- `npm run build --prefix client` и `npm run build:demo --prefix client` — успешно.
- `npm run typecheck --prefix middleware` — успешно. `npm test --prefix middleware` — 2/2; выключенная конфигурация отклоняет медиа, при включённой JPEG и подпись прошли через middleware и DSH HTTP-сервер с локальными двойниками классификаторов и DSH SDK, восстановились из истории и не попали в дополнительные архивы.
- `browser-smoke.html` — Chrome headless, `--window-size=390,844 --virtual-time-budget=16000 --dump-dom`, `SMOKE PASS`: компактная панель, опции вложения, ошибки, предпросмотр и удаление, подтверждение отправки, retry и история. Нативный интерфейс камеры телефона не проверялся.
- `bash deploy/update.test.sh` — проверка порядка обновления прошла; фактического деплоя не было.
