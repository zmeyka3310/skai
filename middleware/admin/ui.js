const output = document.querySelector('#response');
const status = document.querySelector('#status');
const buttons = document.querySelectorAll('button');
const transcript = document.querySelector('#transcript');
const flow = document.querySelector('#flow');
const flowNote = document.querySelector('#flow-note');
const entry = ['Local panel', 'Traefik · HTTPS', 'Middleware'];
const paths = {
  whoami: [...entry, 'Session store', 'Local panel · cookie saved'],
  history: [...entry, 'Dsh · read history', 'Middleware · relay', 'Local panel · decode'],
  sendMessage: [...entry, 'Dsh · read history', 'OpenRouter · classify', 'Dsh · handle turn', 'Middleware · relay', 'Local panel · decode'],
};
const notes = {
  whoami: 'Middleware issues or reuses a session. This request does not call Dsh.',
  history: 'Middleware checks the session, then fetches the history from private Dsh.',
  sendMessage: 'Middleware fetches Dsh history and classifies the message. A rejected message never reaches Dsh for a reply.',
  reset: 'Reset only clears the cookie in the local panel. Nothing is sent to the VPS.',
};
let messages = [];

function showTranscript() {
  transcript.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No messages loaded.';
    transcript.append(empty);
  }
  for (const item of messages) {
    const bubble = document.createElement('article');
    bubble.className = 'bubble';
    bubble.toggleAttribute('data-client', Boolean(item.client));
    const speaker = document.createElement('strong');
    speaker.textContent = item.client ? 'Client' : 'Skai';
    const text = document.createElement('p');
    text.textContent = [item.text, item.media && '[Media attached]'].filter(Boolean).join('\n') || '(Empty message)';
    bubble.append(speaker, text);
    transcript.append(bubble);
  }
  transcript.scrollTop = transcript.scrollHeight;
}

function showPath(action) {
  const steps = (paths[action] ?? ['Local panel · reset']).map(label => {
    const step = document.createElement('li');
    step.textContent = label;
    return step;
  });
  flow.replaceChildren(...steps);
  flowNote.textContent = `${notes[action]} Illustrative path, not live tracing.`;

  let index = 0;
  const advance = () => {
    steps.forEach((step, i) => step.toggleAttribute('data-active', i === index));
    index = Math.min(index + 1, steps.length - 1);
  };
  advance();
  const timer = matchMedia('(prefers-reduced-motion: reduce)').matches || steps.length === 1
    ? undefined : setInterval(advance, 350);
  return () => {
    clearInterval(timer);
    for (const step of steps) step.removeAttribute('data-active');
  };
}

async function call(action, body) {
  for (const button of buttons) button.disabled = true;
  const stopPath = showPath(action);
  status.textContent = 'Waiting for response…';
  try {
    const response = await fetch(`/test/${action}`, { method: 'POST', body });
    const result = await response.json();
    output.textContent = JSON.stringify(result, null, 2);
    if (result.error || !response.ok || (result.status && result.status >= 300)) {
      status.textContent = [result.request, `HTTP ${result.status ?? response.status}`, result.error, result.elapsedMs != null && `${result.elapsedMs} ms`].filter(Boolean).join(' · ');
    } else if (action === 'reset') {
      messages = [];
      status.textContent = 'Local session reset.';
      showTranscript();
    } else {
      status.textContent = `${result.request} · HTTP ${result.status} · ${result.elapsedMs} ms · ${result.session ? 'Session active' : 'No session'}`;
      if (action === 'history') messages = result.body?.history ?? [];
      if (action === 'sendMessage' && result.body) messages.push(result.requestBody, result.body);
      showTranscript();
    }
  } catch {
    status.textContent = 'Could not reach the local admin server.';
  } finally {
    stopPath();
    for (const button of buttons) button.disabled = false;
  }
}

for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => call(button.dataset.action));
}

document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  call('sendMessage', document.querySelector('#message').value);
});
