<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import lottie from 'lottie-web/build/player/lottie_light.min.js'
import mascotData from './mascot.json'
import thinkData from './mascot-think.json'
import quietData from './mascot-quiet.json'
import { createHttpTransport } from './transport.js'
import texts from './texts.js'
import { createSession } from './demo/engine.js'
import { renderAssistantMarkdown } from './markdown.js'
import { encodeChatPhoto, isChatPhoto, photoTypes } from './photo.js'

const props = defineProps({
  config: { type: Object, default: () => ({}) },
})

/* Два источника данных при одном и том же интерфейсе:
 *  - live (по умолчанию) — реальный API middleware: whoami / history / sendMessage;
 *  - demo — сценарий на локальных фикстурах (карточки, чипы, форма) для стенда.
 * Демо-движок вшивается в бандл только при сборке с SKAI_DEMO=1 (`npm run build:demo`),
 * поэтому задеплоенная страница физически не может отвечать заготовками. */
const demoAvailable = typeof __SKAI_DEMO__ !== 'undefined' && __SKAI_DEMO__ === true
const mode = demoAvailable && props.config.mode === 'demo' ? 'demo' : 'live'
const isLive = mode === 'live'
const transport = isLive ? createHttpTransport({ apiBase: props.config.apiBase || '/api' }) : null
const operatorHref = props.config.operatorHref || texts.operator.href

/* ------------------------------------------------------------------ *
 * Состояние
 * ------------------------------------------------------------------ */
let session = isLive ? null : createSession()
const livePhase = ref(isLive ? 'idle' : 'ready')
const liveError = ref(null)
let lastSent = null
let seq = 0
const nextId = () => `m${++seq}`

const open = ref(false)
const messages = ref([])
const chips = ref([])
const typing = ref(false)
const draft = ref('')
const photoMenu = ref(false)
const draftPhoto = ref('')
const photoConsent = ref(false)
let draftMedia
const photoError = ref('')
const photoLoading = ref(false)
const photosEnabled = ref(!isLive)
const photoUrls = new Set()
let photoToken = 0
const step = ref('welcome')
const progress = ref(0)
const formError = ref('')

const form = reactive({ name: '', phone: '', agree: false })

const pageEl = ref(null)
const launcherEl = ref(null)
const topOffset = ref(0)
const bodyEl = ref(null)
const launcherMascot = ref(null)
const idleMascot = ref(null)
const thinkMascot = ref(null)
const attachEl = ref(null)
const cameraEl = ref(null)
const photoFileEl = ref(null)
const draftEl = ref(null)

const motionQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null

let reduced = motionQuery ? motionQuery.matches : false

const SPEEDS = [
  { v: 100, text: 'HD-видео, два видеозвонка, 3 устройства' },
  { v: 400, text: '4K на телевизоре, 6 устройств, онлайн-игры' },
  { v: 1000, text: '4K на двух экранах, тяжёлые игры, 10+ устройств' },
]

const fmt = (n) => new Intl.NumberFormat('ru-RU').format(n)

const inputEnabled = computed(() => !['order', 'done'].includes(step.value))
const placeholder = computed(() => {
  if (draftPhoto.value) return texts.photo.caption
  if (isLive) return texts.placeholder
  if (step.value === 'address' || step.value === 'no-coverage') return 'Улица и дом: Ленинградский 12'
  if (step.value === 'router-model') return 'Модель роутера, напр. TP-Link TL-WR740N'
  return 'Спросите: «какой тариф для 4K?»'
})

const busy = computed(() => typing.value || livePhase.value === 'init')
const canSend = computed(() => !!draft.value.trim() && !busy.value && !photoLoading.value &&
  (!isLive || !draftPhoto.value || photoConsent.value))
const headerTitle = computed(() => (isLive ? texts.header.title : 'Помощник СкайНэт'))
const headerStatus = computed(() => {
  if (typing.value) return isLive ? texts.header.statusThinking : 'думает…'
  if (livePhase.value === 'init') return texts.header.statusBoot
  return isLive ? texts.header.statusIdle : 'подбор тарифа по адресу'
})

/* ------------------------------------------------------------------ *
 * Маскот
 * ------------------------------------------------------------------ */
let launcherAnim = null
let idleAnim = null
let thinkAnim = null

const LOTTIE = {
  renderer: 'svg',
  loop: true,
  autoplay: !reduced,
  rendererSettings: { preserveAspectRatio: 'xMidYMid slice' },
}

/* ------------------------------------------------------------------ *
 * Диалог
 * ------------------------------------------------------------------ */
let runToken = 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const delayFor = (m) => (m.kind === 'text' ? Math.min(760, 200 + m.text.length * 9) : 460)

function scrollDown() {
  nextTick(() => {
    const el = bodyEl.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

async function play(turn) {
  const token = ++runToken
  typing.value = true
  scrollDown()

  let result
  try {
    result = await turn
  } catch (cause) {
    if (token === runToken) {
      typing.value = false
      fail(cause)
      scrollDown()
    }
    return
  }

  for (const m of result.messages) {
    await sleep(delayFor(m))
    if (token !== runToken) return
    messages.value.push(m)
    scrollDown()
  }

  typing.value = false
  chips.value = result.chips || []
  step.value = result.step
  progress.value = result.progress || 0
  scrollDown()
}

function pick(id) {
  if (typing.value || photoLoading.value || draftPhoto.value || !id) return
  photoMenu.value = false
  chips.value = []
  if (isLive) return
  play(session.pick(id))
}

function releasePhoto(url) {
  if (photoUrls.delete(url)) URL.revokeObjectURL(url)
}

function keepPhoto(blob) {
  const url = URL.createObjectURL(blob)
  photoUrls.add(url)
  return url
}

function clearPhotos() {
  photoToken++
  photoLoading.value = false
  photoMenu.value = false
  draftPhoto.value = ''
  draftMedia = undefined
  photoConsent.value = false
  photoError.value = ''
  for (const url of photoUrls) releasePhoto(url)
}

async function selectPhoto(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || !photosEnabled.value || busy.value || photoLoading.value) return
  photoMenu.value = false
  photoError.value = ''
  if (!photoTypes.includes(file.type) || !file.size || file.size > 10_000_000) {
    photoError.value = texts.photo.invalid
    nextTick(() => attachEl.value?.focus())
    return
  }

  const token = ++photoToken
  photoLoading.value = true
  const url = keepPhoto(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (token !== photoToken) return
    const normalized = isLive ? await encodeChatPhoto(image) : file
    const media = isLive ? new Uint8Array(await normalized.arrayBuffer()) : undefined
    if (token !== photoToken) return
    releasePhoto(draftPhoto.value)
    draftPhoto.value = isLive ? keepPhoto(normalized) : url
    draftMedia = media
    photoConsent.value = false
  } catch {
    if (token === photoToken) photoError.value = texts.photo.invalid
  } finally {
    if (url !== draftPhoto.value) releasePhoto(url)
    if (token === photoToken) {
      photoLoading.value = false
      nextTick(() => (photoError.value ? attachEl.value : draftEl.value)?.focus())
    }
  }
}

function removePhoto() {
  releasePhoto(draftPhoto.value)
  draftPhoto.value = ''
  draftMedia = undefined
  photoConsent.value = false
  photoError.value = ''
  nextTick(() => attachEl.value?.focus())
}

function sendText() {
  const text = draft.value.trim()
  if (!canSend.value) return
  // команда «новый диалог»: окно очищается, токен удаляется и выдаётся новый
  if (text === '/new' && !draftPhoto.value) {
    draft.value = ''
    startNewDialog()
    return
  }
  if (isLive) {
    const message = { text, media: draftMedia, photo: draftPhoto.value }
    draft.value = ''
    draftPhoto.value = ''
    draftMedia = undefined
    photoConsent.value = false
    photoMenu.value = false
    photoError.value = ''
    liveSend(message)
    return
  }
  messages.value.push({ id: `u${++seq}`, from: 'user', kind: 'text', text, photo: draftPhoto.value })
  draftPhoto.value = ''
  photoError.value = ''
  photoMenu.value = false
  draft.value = ''
  chips.value = []
  scrollDown()
  play(session.send(text))
}

/* ------------------------------------------------------------------ *
 * live: тот же интерфейс поверх существующего middleware
 * ------------------------------------------------------------------ */
function fail(cause) {
  const spec = texts.errors[cause?.kind] || texts.errors.unavailable
  liveError.value = { kind: cause?.kind, text: spec.text, retryable: spec.retryable }
}

const asMessage = (message) => ({
  id: nextId(),
  from: message.client ? 'user' : 'bot',
  kind: 'text',
  text: message.text,
  photo: message.client && isChatPhoto(message.media)
    ? keepPhoto(new Blob([message.media], { type: 'image/jpeg' }))
    : '',
})

async function connectLive() {
  const token = runToken
  livePhase.value = 'init'
  liveError.value = null
  clearPhotos()
  typing.value = true
  messages.value = []
  chips.value = []
  scrollDown()

  try {
    const capabilities = await transport.whoami()
    if (token !== runToken) return
    photosEnabled.value = capabilities.photos
    const history = await transport.history()
    if (token !== runToken) return
    const restored = history.filter((message) => message.text || (message.client && isChatPhoto(message.media))).map(asMessage)
    // Приветствие — первое сообщение диалога; оно остаётся и после перезагрузки
    // страницы, история восстанавливается из /history следом за ним.
    messages.value = [{ id: nextId(), from: 'bot', kind: 'text', text: texts.welcome, system: true }, ...restored]
    typing.value = false
    livePhase.value = 'ready'
  } catch (cause) {
    if (token !== runToken) return
    typing.value = false
    livePhase.value = 'error'
    fail(cause)
  }
  scrollDown()
}

async function liveSend(message, { resend = false } = {}) {
  if (busy.value) return
  const token = runToken
  liveError.value = null
  if (!resend) {
    messages.value.push({ id: nextId(), from: 'user', kind: 'text', text: message.text, photo: message.photo })
    lastSent = message
    lastSent.id = messages.value.at(-1).id
  }
  typing.value = true
  scrollDown()

  try {
    const reply = await transport.send(message.text, message.media)
    if (token !== runToken) return
    const bubble = messages.value.find((entry) => entry.id === message.id)
    if (bubble) bubble.photoFailed = false
    lastSent = null
    if (reply.text) {
      messages.value.push({ id: nextId(), from: 'bot', kind: 'text', text: reply.text })
    } else {
      messages.value.push({ id: nextId(), from: 'bot', kind: 'text', text: texts.emptyReply, system: true })
    }
  } catch (cause) {
    if (token !== runToken) return
    const bubble = messages.value.find((entry) => entry.id === message.id)
    if (bubble?.photo) bubble.photoFailed = true
    if (cause?.kind === 'session') {
      // Сессию обновляем, но отправку не повторяем сами: у middleware нет
      // идентификатора хода (D4), дубль POST создал бы второе сообщение.
      try {
        const capabilities = await transport.whoami()
        if (token !== runToken) return
        photosEnabled.value = capabilities.photos
        livePhase.value = 'ready'
      } catch {
        if (token !== runToken) return
        livePhase.value = 'error'
      }
    }
    fail(cause)
  } finally {
    if (token === runToken) typing.value = false
  }
  scrollDown()
}

function retry() {
  if (busy.value) return
  liveError.value = null
  if (!lastSent) {
    connectLive()
    return
  }
  liveSend(lastSent, { resend: true })
}

function startChat() {
  if (isLive) return connectLive()
  return play(session.start())
}

/** Новый диалог по команде `/new` (и по кнопке «Начать заново»):
 *  окно сообщений очищается, в live-режиме middleware отзывает токен и выдаёт новый. */
async function startNewDialog() {
  const token = ++runToken
  clearPhotos()
  messages.value = []
  chips.value = []
  typing.value = false
  draft.value = ''
  formError.value = ''
  form.name = ''
  form.phone = ''
  form.agree = false
  progress.value = 0
  liveError.value = null
  lastSent = null

  if (!isLive) {
    session = createSession()
    play(session.start())
    return
  }

  livePhase.value = 'init'
  typing.value = true
  scrollDown()
  try {
    await transport.reset()
  } catch (cause) {
    if (token !== runToken) return
    typing.value = false
    livePhase.value = 'error'
    fail(cause)
    scrollDown()
    return
  }
  if (token === runToken) await connectLive()
}

/* ------------------------------------------------------------------ *
 * Заявка
 * ------------------------------------------------------------------ */
const digits = (s) => String(s || '').replace(/\D/g, '')

function formatPhone(value) {
  let d = digits(value)
  if (d.startsWith('8')) d = `7${d.slice(1)}`
  if (!d.startsWith('7')) d = `7${d}`
  d = d.slice(0, 11)
  const p = d.slice(1)
  let out = '+7'
  if (p.length) out += ` ${p.slice(0, 3)}`
  if (p.length > 3) out += ` ${p.slice(3, 6)}`
  if (p.length > 6) out += `-${p.slice(6, 8)}`
  if (p.length > 8) out += `-${p.slice(8, 10)}`
  return out
}

function onPhoneInput(event) {
  form.phone = formatPhone(event.target.value)
  event.target.value = form.phone
}

function submitOrder() {
  formError.value = ''
  const name = form.name.trim()
  if (name.length < 2) {
    formError.value = 'Напишите, как к вам обращаться'
    return
  }
  if (digits(form.phone).length !== 11) {
    formError.value = 'Проверьте номер телефона — нужно 11 цифр'
    return
  }
  if (!form.agree) {
    formError.value = 'Нужно согласие на обработку персональных данных'
    return
  }

  messages.value.push({
    id: `u${Date.now()}`,
    from: 'user',
    kind: 'text',
    text: `${name}, ${form.phone}`,
  })
  scrollDown()

  const turn = session.submit({ name, phone: form.phone })
  const order = session.state.order
  window.__skynetChatOrder = order
  window.dispatchEvent(new CustomEvent('skynet:order', { detail: order }))
  play(turn)
}

/* ------------------------------------------------------------------ *
 * Открыть / закрыть
 * ------------------------------------------------------------------ */
let savedScroll = 0
let pageLocked = false
let savedHtmlOverflow = ''
let savedBodyOverflow = ''

/** Нижняя граница шапки сайта: чат занимает всё, что под ней.
 *  Работает и с <header>, и со sticky-nav — на skynet.ru шапка сделана навигацией. */
function measureSiteHeader() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  let bottom = 0

  for (const el of document.querySelectorAll('header, nav, [role="banner"]')) {
    const r = el.getBoundingClientRect()
    if (r.height < 24 || r.height > vh * 0.45) continue
    if (r.width < vw * 0.5) continue
    if (r.top > vh * 0.3) continue
    bottom = Math.max(bottom, r.bottom)
  }

  return Math.max(0, Math.round(bottom))
}

function lockPage() {
  if (pageLocked) return
  savedScroll = window.scrollY || document.documentElement.scrollTop || 0
  savedHtmlOverflow = document.documentElement.style.overflow
  savedBodyOverflow = document.body.style.overflow
  window.scrollTo(0, 0)
  topOffset.value = measureSiteHeader()
  document.documentElement.style.setProperty('overflow', 'hidden')
  document.body.style.setProperty('overflow', 'hidden')
  pageLocked = true
}

function unlockPage() {
  if (!pageLocked) return
  if (savedHtmlOverflow) document.documentElement.style.overflow = savedHtmlOverflow
  else document.documentElement.style.removeProperty('overflow')
  if (savedBodyOverflow) document.body.style.overflow = savedBodyOverflow
  else document.body.style.removeProperty('overflow')
  window.scrollTo(0, savedScroll)
  pageLocked = false
}

function openChat() {
  if (open.value) return
  open.value = true
  launcherAnim?.pause()
  lockPage()
  if (!reduced) idleAnim?.play()

  nextTick(() => {
    // панель только что смонтировалась — оживляем маскота у строки ввода
    pageEl.value?.focus({ preventScroll: true })
    if (!idleAnim) idleAnim = makeAnim(idleMascot.value, mascotData)
    if (!thinkAnim) thinkAnim = makeAnim(thinkMascot.value, thinkData, false)
    if (!messages.value.length && !busy.value) startChat()
  })
}

function closeChat() {
  photoMenu.value = false
  open.value = false
  unlockPage()
  nextTick(() => launcherEl.value?.focus())
  idleAnim?.destroy()
  idleAnim = null
  thinkAnim?.destroy()
  thinkAnim = null
  if (!reduced) launcherAnim?.play()
}

function resetChat() {
  if (isLive && busy.value) return
  startNewDialog()
}

function onKeydown(event) {
  if (!open.value) return

  if (event.key === 'Escape') {
    if (photoMenu.value) {
      photoMenu.value = false
      nextTick(() => attachEl.value?.focus())
      return
    }
    closeChat()
    return
  }

  // ловушка фокуса: Tab не уходит на страницу под диалогом
  if (event.key !== 'Tab' || !pageEl.value) return
  const items = Array.from(
    pageEl.value.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.getClientRects().length > 0)
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && (document.activeElement === first || document.activeElement === pageEl.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function onResize() {
  if (open.value) topOffset.value = measureSiteHeader()
}

function onMotionChange(event) {
  reduced = event.matches
  if (reduced) {
    launcherAnim?.pause()
    idleAnim?.pause()
    thinkAnim?.pause()
    return
  }
  if (!open.value) launcherAnim?.play()
  else if (typing.value) thinkAnim?.play()
  else idleAnim?.play()
}

function onVisibility() {
  if (document.hidden) {
    launcherAnim?.pause()
    idleAnim?.pause()
    thinkAnim?.pause()
  } else if (!reduced) {
    if (!open.value) launcherAnim?.play()
    else if (typing.value) thinkAnim?.play()
    else idleAnim?.play()
  }
}

/* Маскот у строки ввода меняет позу: думает / отдыхает */
watch(typing, (value) => {
  if (value) {
    idleAnim?.pause()
    if (!reduced) thinkAnim?.play()
  } else {
    thinkAnim?.pause()
    if (!reduced) idleAnim?.play()
  }
})

function makeAnim(el, data, autoplay = !reduced) {
  if (!el) return null
  try {
    const anim = lottie.loadAnimation({ ...LOTTIE, container: el, autoplay, animationData: data })
    if (reduced || !autoplay) anim.goToAndStop(0, true)
    return anim
  } catch {
    return null
  }
}

onMounted(() => {
  launcherAnim = makeAnim(launcherMascot.value, quietData)
  idleAnim = makeAnim(idleMascot.value, mascotData)
  thinkAnim = makeAnim(thinkMascot.value, thinkData, false)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
  document.addEventListener('visibilitychange', onVisibility)
  motionQuery?.addEventListener?.('change', onMotionChange)
})

onBeforeUnmount(() => {
  runToken++
  clearPhotos()
  unlockPage()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('visibilitychange', onVisibility)
  motionQuery?.removeEventListener?.('change', onMotionChange)
  launcherAnim?.destroy()
  idleAnim?.destroy()
  thinkAnim?.destroy()
})
</script>

<template>
  <div
    class="sa"
    :class="{ 'sa--open': open }"
    :style="{ '--sa-top': topOffset + 'px' }"
  >
    <!-- ── панель чата ───────────────────────────────────────────── -->
    <Transition name="sa-page">
      <section
        v-if="open"
        ref="pageEl"
        class="sa-page"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="headerTitle"
      >
        <header class="sa-head">
          <span class="sa-head__info">
            <b class="sa-head__title">{{ headerTitle }}</b>
            <span class="sa-head__status">
              <i class="sa-dot" :class="{ 'is-typing': busy }"></i>
              {{ headerStatus }}
            </span>
          </span>

          <button class="sa-icon" type="button" title="Начать заново — /new" aria-label="Начать заново" :disabled="isLive && busy" @click="resetChat">⟲</button>
          <button class="sa-icon" type="button" title="Свернуть" aria-label="Свернуть чат" @click="closeChat">✕</button>

          <span class="sa-bar"><i :style="{ width: progress * 100 + '%' }"></i></span>
        </header>

        <div ref="bodyEl" class="sa-page__body" role="log" aria-live="polite">
          <div class="sa-thread">
          <template v-for="m in messages" :key="m.id">
            <!-- реплика пользователя -->
            <div v-if="m.from === 'user'" class="sa-row sa-row--user">
              <figure v-if="m.photo" class="sa-bubble sa-photo">
                <img :src="m.photo" :alt="texts.photo.sent" />
                <figcaption>{{ m.text }}<small v-if="m.photoFailed">{{ texts.photo.notConfirmed }}</small></figcaption>
              </figure>
              <p v-else class="sa-bubble">{{ m.text }}</p>
            </div>

            <!-- ответ помощника -->
            <div v-else class="sa-row sa-row--bot">
              <template v-if="m.kind === 'text'">
                <div class="sa-bubble sa-markdown" v-html="renderAssistantMarkdown(m.text)"></div>
              </template>

                <!-- адрес проверен -->
                <div v-else-if="m.kind === 'address'" class="sa-card sa-addr">
                  <span class="sa-addr__ico" aria-hidden="true">📍</span>
                  <span class="sa-addr__text">
                    <b>{{ m.data.display }}</b>
                    <span>адрес проверен · доступно до {{ m.data.maxSpeed }} Мбит/с</span>
                  </span>
                  <span class="sa-addr__ok" aria-hidden="true">✓</span>
                </div>

                <!-- сравнение скоростей -->
                <div v-else-if="m.kind === 'speeds'" class="sa-card sa-speeds">
                  <p class="sa-speeds__cap">Скорость — это не цифра, а что вы успеваете:</p>
                  <div
                    v-for="row in SPEEDS"
                    :key="row.v"
                    class="sa-speeds__row"
                    :class="{ 'is-on': row.v === m.data.target }"
                  >
                    <b>{{ row.v === 1000 ? '1 Гбит/с' : row.v + ' Мбит/с' }}</b>
                    <span>{{ row.text }}</span>
                    <i v-if="row.v === m.data.target">вам</i>
                  </div>
                </div>

                <!-- тарифы -->
                <template v-else-if="m.kind === 'tariffs'">
                  <article
                    v-for="t in m.data.items"
                    :key="t.id"
                    class="sa-card sa-tariff"
                    :class="{ 'is-rec': t.id === m.data.recId }"
                  >
                    <div class="sa-tariff__head">
                      <span class="sa-tariff__speed">{{ t.speed }}<i>Мбит/с</i></span>
                      <span class="sa-tariff__name">
                        <b>{{ t.name }}</b>
                        <span>{{ t.extra ? t.extra.join(' · ') : t.pitch }}</span>
                      </span>
                    </div>
                    <span v-if="t.id === m.data.recId" class="sa-tag">рекомендую</span>

                    <p class="sa-tariff__price">
                      {{ fmt(t.price) }} ₽<i>/мес</i>
                      <em v-if="t.priceAfter">первые {{ t.promoMonths }} мес.</em>
                    </p>
                    <p v-if="t.priceAfter" class="sa-tariff__after">
                      дальше {{ fmt(t.priceAfter) }} ₽/мес — как базовый тариф
                    </p>

                    <ul class="sa-tariff__facts">
                      <li v-for="f in t.facts" :key="f">{{ f }}</li>
                    </ul>

                    <button class="sa-btn" type="button" @click="pick('tariff:' + t.id)">
                      Выбрать
                    </button>
                  </article>
                </template>

                <!-- примечание -->
                <div v-else-if="m.kind === 'notice'" class="sa-note" :class="`sa-note--${m.data.tone}`">
                  <b>{{ m.data.title }}</b>
                  <p>{{ m.data.text }}</p>
                </div>

                <!-- роутер: вердикт -->
                <div v-else-if="m.kind === 'router'" class="sa-card sa-router">
                  <div class="sa-router__head">
                    <b>{{ m.data.router ? m.data.router.name : 'Роутер из каталога' }}</b>
                    <span
                      v-if="m.data.check"
                      class="sa-badge"
                      :class="`sa-badge--${m.data.check.verdict}`"
                    >
                      {{ m.data.check.verdict === 'ok' ? 'справится' : m.data.check.verdict === 'partial' ? 'Wi-Fi медленнее' : 'обрежет скорость' }}
                    </span>
                  </div>

                  <p v-if="m.data.router" class="sa-router__spec">
                    порты до {{ m.data.router.port }} Мбит/с · {{ m.data.router.wifi }}
                  </p>
                  <p v-if="m.data.check" class="sa-router__spec">
                    по кабелю ~{{ m.data.check.cable }} Мбит/с · по Wi-Fi ~{{ m.data.check.wifi }} Мбит/с
                  </p>

                  <div v-if="m.data.upgrade" class="sa-upgrade">
                    <span class="sa-upgrade__cap">Предлагаю заменить на</span>
                    <b>{{ m.data.upgrade.name }}</b>
                    <span class="sa-upgrade__spec">{{ m.data.upgrade.note }} · {{ m.data.upgrade.wifi }}</span>
                    <p class="sa-upgrade__price">{{ fmt(m.data.upgrade.price) }} ₽ <i>разово</i></p>
                  </div>
                </div>

                <!-- сводка заявки -->
                <div v-else-if="m.kind === 'summary'" class="sa-card sa-sum">
                  <p class="sa-sum__cap">Заявка</p>
                  <dl class="sa-sum__list">
                    <div><dt>Адрес</dt><dd>{{ m.data.address }}<i class="sa-ok">проверен</i></dd></div>
                    <div><dt>Тариф</dt><dd>{{ m.data.tariff.name }}</dd></div>
                    <div><dt>Скорость</dt><dd>{{ m.data.tariff.speed }} Мбит/с</dd></div>
                    <div v-if="m.data.router">
                      <dt>Роутер</dt><dd>{{ m.data.router.name }} <i class="sa-muted">+{{ fmt(m.data.router.price) }} ₽</i></dd>
                    </div>
                    <div v-else-if="m.data.ownRouter"><dt>Роутер</dt><dd>{{ m.data.ownRouter.name }} <i class="sa-muted">ваш</i></dd></div>
                  </dl>
                  <p class="sa-sum__total"><span>в месяц</span><b>{{ fmt(m.data.monthly) }} ₽</b></p>
                  <p v-if="m.data.tariff.priceAfter" class="sa-sum__hint">
                    После {{ m.data.tariff.promoMonths }} мес. — {{ fmt(m.data.tariff.priceAfter) }} ₽/мес
                  </p>
                </div>

                <!-- форма заявки -->
                <form v-else-if="m.kind === 'form'" class="sa-card sa-form" @submit.prevent="submitOrder">
                  <p class="sa-form__cap">Куда позвонить?</p>
                  <label class="sa-field">
                    <span>Имя</span>
                    <input v-model="form.name" type="text" autocomplete="name" placeholder="Как к вам обращаться" />
                  </label>
                  <label class="sa-field">
                    <span>Телефон</span>
                    <input
                      :value="form.phone"
                      type="tel"
                      inputmode="tel"
                      autocomplete="tel"
                      placeholder="+7 900 000-00-00"
                      @input="onPhoneInput"
                    />
                  </label>
                  <label class="sa-check">
                    <input v-model="form.agree" type="checkbox" />
                    <span>Согласен на обработку персональных данных</span>
                  </label>
                  <p v-if="formError" class="sa-error">{{ formError }}</p>
                  <button class="sa-btn sa-btn--wide" type="submit">Отправить заявку</button>
                </form>

                <!-- успех -->
                <div v-else-if="m.kind === 'success'" class="sa-card sa-done">
                  <span class="sa-done__ico" aria-hidden="true">✓</span>
                  <b>Заявка №{{ m.data.number }} принята</b>
                  <p>{{ m.data.address }}</p>
                  <p>
                    {{ m.data.tariffName }}
                    <template v-if="m.data.routerName"> · {{ m.data.routerName }}</template>
                  </p>
                </div>

                <!-- заявка на проверку адреса -->
                <div v-else-if="m.kind === 'request'" class="sa-card sa-done sa-done--wait">
                  <span class="sa-done__ico" aria-hidden="true">⌛</span>
                  <b>Заявка №{{ m.data.number }} на проверку</b>
                  <p>{{ m.data.address }}</p>
                  <p>Уточним техническую возможность и перезвоним.</p>
                </div>
            </div>
          </template>

          <!-- ошибка связи: только для живого режима -->
          <div v-if="liveError" class="sa-fail" role="alert">
            <b>Не получилось связаться</b>
            <p>{{ liveError.text }}</p>
            <p v-if="liveError.retryable && lastSent?.media">{{ texts.photo.duplicate }}</p>
            <div class="sa-fail__actions">
              <button v-if="liveError.retryable" class="sa-btn" type="button" @click="retry">{{ lastSent?.media ? texts.photo.resend : texts.retry }}</button>
              <a class="sa-fail__link" :href="operatorHref" target="_blank" rel="noreferrer noopener">Связаться с оператором</a>
            </div>
          </div>

          <!-- маскот «думает» — анимация стоит у строки ввода -->
          <div v-if="typing" class="sa-think" aria-label="Помощник думает">
            <span>думаю</span><i></i><i></i><i></i>
          </div>
          </div>
        </div>

        <footer class="sa-page__foot">
          <div class="sa-dock">
            <div class="sa-dock__stand">
              <div class="sa-stand" aria-hidden="true">
                <span ref="idleMascot" class="sa-mascot" :class="{ 'is-dim': typing }"></span>
                <span ref="thinkMascot" class="sa-mascot" :class="{ 'is-dim': !typing }"></span>
              </div>
            </div>

            <div class="sa-dock__main">
              <div v-if="chips.length" class="sa-chips">
                <button
                  v-for="c in chips"
                  :key="c.id"
                  class="sa-chip"
                  :class="{ 'sa-chip--primary': c.primary }"
                  type="button"
                  :disabled="!!draftPhoto || photoLoading"
                  @click="pick(c.id)"
                >
                  {{ c.label }}
                </button>
              </div>

              <form v-if="inputEnabled" class="sa-composer" @submit.prevent="sendText">
                <div v-if="draftPhoto" class="sa-photo-draft">
                  <img :src="draftPhoto" :alt="texts.photo.preview" />
                  <button type="button" :aria-label="texts.photo.remove" :title="texts.photo.remove" :disabled="photoLoading" @click="removePhoto">✕</button>
                </div>
                <label v-if="isLive && draftPhoto" class="sa-photo-consent">
                  <input v-model="photoConsent" type="checkbox" :disabled="busy || photoLoading" />
                  <span>{{ texts.photo.consent }}</span>
                </label>
                <p v-if="photoError" class="sa-photo-error" role="alert">{{ photoError }}</p>
                <div class="sa-input">
                  <div v-if="photosEnabled" class="sa-attach">
                    <button
                      ref="attachEl" class="sa-input__clip" type="button"
                      :aria-label="texts.photo.attach" :title="texts.photo.attach"
                      :aria-expanded="photoMenu" :disabled="busy || photoLoading"
                      @click="photoMenu = !photoMenu"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                        <path d="M21 11.5 12.5 20a5 5 0 0 1-7.1-7.1l9.2-9.2a3.5 3.5 0 0 1 5 5l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
                      </svg>
                    </button>
                    <div v-if="photoMenu" class="sa-attach__options">
                      <button type="button" @click="cameraEl?.click()">{{ texts.photo.camera }}</button>
                      <button type="button" @click="photoFileEl?.click()">{{ texts.photo.choose }}</button>
                      <p v-if="!isLive">{{ texts.photo.local }}</p>
                    </div>
                    <input ref="cameraEl" type="file" accept="image/*" capture="environment" hidden @change="selectPhoto" />
                    <input ref="photoFileEl" type="file" :accept="photoTypes.join(',')" hidden @change="selectPhoto" />
                  </div>
                  <input
                    ref="draftEl"
                    v-model="draft"
                    type="text"
                    :placeholder="busy ? texts.placeholderBusy : placeholder"
                    :disabled="busy"
                    :aria-label="draftPhoto ? texts.photo.caption : texts.placeholder"
                    @focus="photoMenu = false"
                    @input="photoConsent = false"
                  />
                  <button class="sa-input__send" type="submit" :disabled="!canSend" :aria-label="texts.send">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 11.5 20 4l-7.5 16-2.2-6.3L4 11.5Z" fill="currentColor" />
                    </svg>
                  </button>
                </div>
              </form>
              <p v-else class="sa-foot__note">Выберите вариант в сообщении выше</p>
            </div>
          </div>
        </footer>
      </section>
    </Transition>

    <!-- ── кнопка-плашка с маскотом ─────────────────────────────── -->
    <Transition name="sa-launch">
      <button
        v-show="!open"
        ref="launcherEl"
        class="sa-launch"
        type="button"
        :aria-expanded="open"
        aria-label="Открыть чат с помощником SkyNet"
        @click="openChat"
      >
        <span class="sa-launch__ava">
          <span ref="launcherMascot" class="sa-mascot"></span>
        </span>
        <span class="sa-launch__text">Помощник <em>SkyNet</em></span>
      </button>
    </Transition>
  </div>
</template>
