# Проверки T-011

- `cd client && npm test` — 30/30 pass.
- `cd client && npm run build` — успешно.
- `cd client && npm run build:demo` — успешно.
- `git diff --check` — без ошибок.
- Калибровка шапки на стенде (headless Chrome): 390×1500 — 94 px (старое правило 485); 414×896 и 360×780 — 94; 834×1194 — 151; 1440×1000 — 227.
