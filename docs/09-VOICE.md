# 09 — Голосовой канал (шов под whisper/телефонию, вне scope)

Телефония — не часть первой поставки. Задача этого документа — зафиксировать шов, чтобы
добавление голосового канала не потребовало переделки ядра.

## 1. Что уже заложено

- Ядро (L2–L7) работает с **текстом** и не знает про браузер: вход — `InboundTurn`,
  выход — `OutboundTurn`.
- L3 image-триаж и L5 image-блоки — только для web; голосовой канал их не использует
  (в будущем — MMS/фото по ссылке, отдельным решением).
- `notice`/`actions` — UI-независимые объекты; голосовой адаптер может проигнорировать
  actions (озвучивать только `text`) или превратить в DTMF-меню.
- Персона и skills нейтральны к каналу; ответы — короткие абзацы, читаемые вслух.

## 2. Интерфейсы (Phase 7, `src/channels/contracts.ts`)

```ts
export type Channel = 'web' | 'phone'

export interface InboundTurn {
  sessionId: string
  turnId: string
  channel: Channel
  text: string                 // уже распознанный текст (или набранный)
  attachments: AttachmentRef[] // в телефонии пусто
  siteContext?: { address?: AddressInput; page?: string }
}

export interface OutboundTurn {
  sessionId: string
  turnId: string
  text: string                 // то, что можно озвучить/показать
  notice?: Notice
  actions: UiAction[]          // голосовой адаптер решает, как их использовать
  outcome: 'ok' | 'error'
}

export interface TranscriptionProvider {
  readonly id: 'whisper' | 'null'
  transcribe(input: { audio: ReadableStream | Buffer; mimeType: string; language?: 'ru' | 'en' }
  ): Promise<{ text: string; language: 'ru' | 'en'; confidence?: number }>
}

export interface SpeechSynthesisProvider {
  readonly id: 'tts' | 'null'
  synthesize(input: { text: string; language: 'ru' | 'en' }): Promise<{ audio: Buffer; mimeType: string }>
}
```

Phase 1–6: `NullTranscriber` (бросает `UNSUPPORTED_CHANNEL`) и `NullSynthesizer`; web-адаптер
не использует ни то, ни другое.

## 3. Как будет выглядеть телефонный поток

```mermaid
sequenceDiagram
  participant PBX as Телефония/провайдер
  participant PH as PhoneChannelAdapter (future)
  participant STT as TranscriptionProvider (whisper)
  participant W as L2–L7 (ядро)
  PBX->>PH: входящий звонок, аудиопоток
  PH->>PH: VAD/сегментация реплики
  PH->>STT: audio
  STT-->>PH: text
  PH->>W: InboundTurn(channel=phone)
  W-->>PH: OutboundTurn(text, notice, actions)
  PH->>PH: TTS или озвучка оператором
  PH-->>PBX: аудио/подсказки
```

## 4. Правила, которые нельзя нарушить

1. **Никакой зависимости ядра от браузера.** Если для фичи нужен DOM/SSE — она живёт в
   web-адаптере, а не в L2–L7.
2. **Длина ответа.** Голосовой адаптер может запросить «короткий режим» (≤2 предложения) —
   это параметр `OutboundTurn`, а не отдельная персона.
3. **Подтверждения.** Consent в голосе — явная фраза («да, оформляйте») с повторным чтением
   условий; тот же `consent_token`, что и в web.
4. **PII.** Аудио не хранится дольше транскрипции; текст проходит тот же L2-редактор;
   голосовой отпечаток — не собираем.
5. **Ошибки распознавания.** Низкая уверенность STT → «не расслышал, повторите» (не отдаём
   мусор классификатору); это отдельный код `STT_LOW_CONFIDENCE`.
6. **Image-триаж** для телефона отключён: `attachments` пусты; фото через телефон — вне scope.

## 5. Что понадобится добавить (future, не сейчас)

- `PhoneChannelAdapter` (webhook/WS к телефонии, VAD, barge-in);
- `WhisperTranscriber` (локальный whisper.cpp/ONNX или API) с языком ru/en и таймаутом;
- `TtsSynthesizer` (локальный/облачный), кэш коротких фраз;
- политика записи звонков и согласие;
- метрики: доля успешных распознаваний, latency STT/TTS, доля повторных переспросов;
- тесты с записанными короткими аудио (без PII) и фейковым STT.

## 6. Ограничения и риски

- Точность STT на именах/адресах: адрес придётся подтверждать цифрами/повтором;
- телефонный канал не умеет показывать кнопки/ссылки — deeplink-actions деградируют в
  «продиктую адрес»/«отправлю SMS»;
- шум/перебивание: нужен VAD и ограничение длины реплики;
- стоимость TTS/STT и латентность: держать бюджет хода ≤3 с на реплику.

## 7. Критерий готовности шва

Наличие `Channel`/`InboundTurn`/`OutboundTurn`/`TranscriptionProvider` в коде ядра,
`NullTranscriber` в web-пути, отсутствие браузерных зависимостей в L2–L7 и зелёные тесты
`test/unit/channels` (web-путь не сломан). Реальный голос — отдельная фаза.
