<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import lottie from 'lottie-web/build/player/lottie_light.min.js';
import mascotData from './mascot.json';
import thinkData from './mascot-think.json';
import quietData from './mascot-quiet.json';
import { createHttpTransport } from './transport.js';
import texts from './texts.js';

const props = defineProps({
  config: { type: Object, default: () => ({}) },
});

const t = texts;
const transport = createHttpTransport({ apiBase: props.config.apiBase || '/api' });
const operatorHref = props.config.operatorHref || t.operator.href;

/* ── состояние ─────────────────────────────────────────────────── */
const open = ref(false);
const phase = ref('idle'); // idle | init | ready | error
const messages = ref([]);
const typing = ref(false);
const draft = ref('');
const error = ref(null);
const topOffset = ref(0);

const bodyEl = ref(null);
const pageEl = ref(null);
const launcherEl = ref(null);
const launcherMascot = ref(null);
const idleMascot = ref(null);
const thinkMascot = ref(null);

let launcherAnim = null;
let idleAnim = null;
let thinkAnim = null;
let seq = 0;
let lastSent = '';
let savedScroll = 0;
let pageLocked = false;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';

const motionQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
const reduced = ref(motionQuery ? motionQuery.matches : false);

const busy = computed(() => typing.value || phase.value === 'init');
const statusText = computed(() => {
  if (phase.value === 'init') return t.header.statusBoot;
  if (typing.value) return t.header.statusThinking;
  return t.header.statusIdle;
});

const nextId = () => `m${++seq}`;

/* ── маскот ────────────────────────────────────────────────────── */
const LOTTIE = {
  renderer: 'svg',
  loop: true,
  autoplay: !reduced.value,
  rendererSettings: { preserveAspectRatio: 'xMidYMid slice' },
};

function makeAnim(el, data, autoplay = !reduced.value) {
  if (!el) return null;
  try {
    const anim = lottie.loadAnimation({ ...LOTTIE, container: el, autoplay, animationData: data });
    if (reduced.value || !autoplay) anim.goToAndStop(0, true);
    return anim;
  } catch {
    return null;
  }
}

watch(typing, (value) => {
  if (value) {
    idleAnim?.pause();
    if (!reduced.value) thinkAnim?.play();
  } else {
    thinkAnim?.pause();
    if (!reduced.value && open.value) idleAnim?.play();
  }
});

/* ── диалог ────────────────────────────────────────────────────── */
function scrollDown() {
  nextTick(() => {
    const el = bodyEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  });
}

function pushMessage(from, text, extra = {}) {
  const message = { id: nextId(), from, text, ...extra };
  messages.value.push(message);
  scrollDown();
  return message;
}

function fail(kind) {
  const spec = t.errors[kind] || t.errors.unavailable;
  error.value = { kind, text: spec.text, retryable: spec.retryable };
}

/** Сессия + история. Ошибка не оставляет «вечную загрузку» — показываем состояние. */
async function connect() {
  phase.value = 'init';
  error.value = null;
  try {
    await transport.whoami();
    const history = await transport.history();
    const restored = history
      .filter((message) => message.text)
      .map((message) => ({
        id: nextId(),
        from: message.client ? 'user' : 'bot',
        text: message.text,
        fromServer: true,
      }));
    messages.value = restored;
    pushMessage('bot', restored.length ? t.welcomeBack : t.welcome, { system: true });
    phase.value = 'ready';
  } catch (cause) {
    phase.value = 'error';
    fail(cause?.kind || 'unavailable');
  }
}

async function send(text, { resend = false } = {}) {
  const value = String(text || '').trim();
  if (!value || busy.value) return;
  error.value = null;
  if (!resend) {
    pushMessage('user', value);
    lastSent = value;
  }
  typing.value = true;

  try {
    const reply = await transport.send(value);
    typing.value = false;
    if (reply.text) pushMessage('bot', reply.text, { fromServer: true });
    else pushMessage('bot', t.emptyReply, { system: true });
  } catch (cause) {
    typing.value = false;
    if (cause?.kind === 'session') {
      // Сессию обновляем, но отправку не повторяем сами: middleware никогда не ретраит
      // `sendMessage`, а дубль POST без идентификатора хода (D4) создал бы второе сообщение.
      try {
        await transport.whoami();
        phase.value = 'ready';
      } catch {
        phase.value = 'error';
      }
      fail('session');
      return;
    }
    fail(cause?.kind || 'unavailable');
  }
}

function sendText() {
  const text = draft.value.trim();
  if (!text || busy.value) return;
  draft.value = '';
  send(text);
}

function retry() {
  if (!lastSent) {
    connect();
    return;
  }
  error.value = null;
  // повтор не добавляет второй пузырь пользователя
  send(lastSent, { resend: true });
}

function rate(message, rating) {
  message.rating = rating;
  const detail = { messageId: message.id, rating };
  window.__skaiFeedback = [...(window.__skaiFeedback || []), detail];
  window.dispatchEvent(new CustomEvent('skai:feedback', { detail }));
}

/* ── окно ──────────────────────────────────────────────────────── */
function measureSiteHeader() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let bottom = 0;
  for (const el of document.querySelectorAll('header, nav, [role="banner"]')) {
    const rect = el.getBoundingClientRect();
    if (rect.height < 24 || rect.height > vh * 0.45) continue;
    if (rect.width < vw * 0.5) continue;
    if (rect.top > vh * 0.3) continue;
    bottom = Math.max(bottom, rect.bottom);
  }
  return Math.max(0, Math.round(bottom));
}

function lockPage() {
  if (pageLocked) return;
  savedScroll = window.scrollY || document.documentElement.scrollTop || 0;
  savedHtmlOverflow = document.documentElement.style.overflow;
  savedBodyOverflow = document.body.style.overflow;
  window.scrollTo(0, 0);
  topOffset.value = measureSiteHeader();
  document.documentElement.style.setProperty('overflow', 'hidden');
  document.body.style.setProperty('overflow', 'hidden');
  pageLocked = true;
}

function unlockPage() {
  if (!pageLocked) return;
  if (savedHtmlOverflow) document.documentElement.style.overflow = savedHtmlOverflow;
  else document.documentElement.style.removeProperty('overflow');
  if (savedBodyOverflow) document.body.style.overflow = savedBodyOverflow;
  else document.body.style.removeProperty('overflow');
  window.scrollTo(0, savedScroll);
  pageLocked = false;
}

function openChat() {
  if (open.value) return;
  open.value = true;
  launcherAnim?.pause();
  lockPage();
  nextTick(() => {
    pageEl.value?.focus({ preventScroll: true });
    if (!idleAnim) idleAnim = makeAnim(idleMascot.value, mascotData);
    if (!thinkAnim) thinkAnim = makeAnim(thinkMascot.value, thinkData, false);
    if (phase.value === 'idle') connect();
  });
}

function closeChat() {
  open.value = false;
  unlockPage();
  nextTick(() => launcherEl.value?.focus());
  idleAnim?.destroy();
  idleAnim = null;
  thinkAnim?.destroy();
  thinkAnim = null;
  if (!reduced.value) launcherAnim?.play();
}

function restart() {
  messages.value = [];
  error.value = null;
  draft.value = '';
  lastSent = '';
  connect();
}

function onKeydown(event) {
  if (!open.value) return;

  if (event.key === 'Escape') {
    closeChat();
    return;
  }

  // ловушка фокуса: Tab не уходит на страницу под диалогом
  if (event.key !== 'Tab' || !pageEl.value) return;
  const items = Array.from(
    pageEl.value.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.getClientRects().length > 0);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === pageEl.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function onVisibility() {
  if (document.hidden) {
    launcherAnim?.pause();
    idleAnim?.pause();
    thinkAnim?.pause();
  } else if (!reduced.value) {
    if (!open.value) launcherAnim?.play();
    else if (typing.value) thinkAnim?.play();
    else idleAnim?.play();
  }
}

function onResize() {
  if (open.value) topOffset.value = measureSiteHeader();
}

function onMotionChange(event) {
  reduced.value = event.matches;
  if (reduced.value) {
    launcherAnim?.pause();
    idleAnim?.pause();
    thinkAnim?.pause();
    return;
  }
  if (!open.value) launcherAnim?.play();
  else if (typing.value) thinkAnim?.play();
  else idleAnim?.play();
}

onMounted(() => {
  launcherAnim = makeAnim(launcherMascot.value, quietData);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  motionQuery?.addEventListener?.('change', onMotionChange);
});

onBeforeUnmount(() => {
  unlockPage();
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', onResize);
  document.removeEventListener('visibilitychange', onVisibility);
  motionQuery?.removeEventListener?.('change', onMotionChange);
  launcherAnim?.destroy();
  idleAnim?.destroy();
  thinkAnim?.destroy();
});
</script>

<template>
  <div class="sa" :class="{ 'sa--open': open }" :style="{ '--sa-top': topOffset + 'px' }">
    <!-- полноэкранный диалог под шапкой сайта -->
    <Transition name="sa-page">
      <section
        v-if="open"
        ref="pageEl"
        class="sa-page"
        role="dialog"
        aria-modal="true"
        :aria-label="t.header.title"
        tabindex="-1"
      >
        <header class="sa-head">
          <span class="sa-head__info">
            <b class="sa-head__title">{{ t.header.title }}</b>
            <span class="sa-head__status">
              <i class="sa-dot" :class="{ 'is-typing': busy }"></i>
              {{ statusText }}
            </span>
          </span>
          <button class="sa-icon" type="button" :title="t.header.restart" :aria-label="t.header.restart" @click="restart">⟲</button>
          <button class="sa-icon" type="button" :title="t.header.close" :aria-label="t.header.close" @click="closeChat">✕</button>
        </header>

        <div ref="bodyEl" class="sa-page__body" role="log" aria-live="polite" aria-relevant="additions text">
          <div class="sa-thread">
            <p v-if="phase === 'init'" class="sa-boot">{{ t.boot }}</p>

            <div v-for="m in messages" :key="m.id" class="sa-row" :class="`sa-row--${m.from}`">
              <div class="sa-bubble-wrap">
                <p class="sa-bubble">{{ m.text }}</p>
                <div v-if="m.from === 'bot' && m.fromServer && !m.system" class="sa-rate">
                  <template v-if="!m.rating">
                    <button type="button" class="sa-rate__btn" :title="t.rating.like" :aria-label="t.rating.like" @click="rate(m, 'up')">👍</button>
                    <button type="button" class="sa-rate__btn" :title="t.rating.dislike" :aria-label="t.rating.dislike" @click="rate(m, 'down')">👎</button>
                  </template>
                  <span v-else class="sa-rate__done">{{ t.rating.thanks }}</span>
                </div>
              </div>
            </div>

            <div v-if="typing" class="sa-think" :aria-label="t.thinking">
              <span>{{ t.thinking }}</span><i></i><i></i><i></i>
            </div>

            <div v-if="error" class="sa-error" role="alert">
              <p>{{ error.text }}</p>
              <div class="sa-error__actions">
                <button v-if="error.retryable" type="button" class="sa-btn" @click="retry">{{ t.retry }}</button>
                <a class="sa-link" :href="operatorHref" target="_blank" rel="noreferrer noopener">{{ t.operator.label }}</a>
              </div>
            </div>
          </div>
        </div>

        <footer class="sa-page__foot">
          <div class="sa-dock">
            <div class="sa-dock__stand">
              <div class="sa-stand" aria-hidden="true">
                <span ref="idleMascot" class="sa-mascot" :class="{ 'is-dim': typing }"></span>
                <span ref="thinkMascot" class="sa-mascot" :class="{ 'is-dim': !typing }"></span>
                <i class="sa-stand__shadow"></i>
              </div>
            </div>

            <div class="sa-dock__main">
              <form class="sa-input" @submit.prevent="sendText">
                <span class="sa-input__icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2" />
                    <path d="M16.5 16.5 21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                  </svg>
                </span>
                <input
                  v-model="draft"
                  type="text"
                  :placeholder="busy ? t.placeholderBusy : t.placeholder"
                  :disabled="busy"
                  :aria-label="t.placeholder"
                />
                <button type="submit" :disabled="!draft.trim() || busy" :aria-label="t.send">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 11.5 20 4l-7.5 16-2.2-6.3L4 11.5Z" fill="currentColor" />
                  </svg>
                </button>
              </form>
              <p class="sa-foot__note">{{ t.footNote }}</p>
            </div>

            <div class="sa-dock__spacer" aria-hidden="true"></div>
          </div>
        </footer>
      </section>
    </Transition>

    <!-- кнопка-плашка с маскотом -->
    <Transition name="sa-launch">
      <button
        v-show="!open"
        ref="launcherEl"
        class="sa-launch"
        type="button"
        :aria-expanded="open"
        :aria-label="t.launcher.label"
        @click="openChat"
      >
        <span class="sa-launch__ava">
          <span ref="launcherMascot" class="sa-mascot"></span>
        </span>
        <span class="sa-launch__text">{{ t.launcher.title }} <em>{{ t.launcher.brand }}</em></span>
      </button>
    </Transition>
  </div>
</template>
