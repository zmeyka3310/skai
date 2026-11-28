/**
 * UI texts (not model output). Kept in data, selected by user language.
 * Russian is the default; English is used when the user's language is not Russian.
 */
export default {
  routerMemory: { title: 'Router model', hint: 'Enter the model only, not a serial number or password', save: 'Save', use: 'Insert into message', remove: 'Clear', saved: 'Model saved.', removed: 'Model cleared.', invalid: 'Enter a router model, not contact details or other information.', failed: 'Could not save the model in this browser.' },
  header: {
    title: 'SkyNet assistant',
    statusIdle: 'online',
    statusThinking: 'thinking…',
    statusBoot: 'connecting…',
    restart: 'Start over',
    close: 'Minimise',
  },
  launcher: {
    label: 'Open the SkyNet assistant chat',
    title: 'Assistant',
    brand: 'SkyNet',
  },
  boot: 'Connecting to the assistant…',
  thinking: 'thinking',
  placeholder: 'Ask about plans, speed or your router',
  placeholderBusy: 'Thinking about the answer…',
  send: 'Send',
  welcome:
    'Hello! I am the SkyNet assistant. I can help you pick a plan, check your address and sort out your router — just ask.',
  welcomeBack: 'Welcome back! Let us continue where we left off.',
  emptyReply: 'The assistant sent no text. Please rephrase the question.',
  retry: 'Retry',
  rating: {
    like: 'Helpful answer',
    dislike: 'Not helpful',
    thanks: 'Thanks, noted',
  },
  operator: {
    label: 'Contact an operator',
    href: 'https://skynet.example.invalid/contacts',
  },
  footNote: 'Answered by a digital assistant. Complex cases go to an operator.',
  errors: {
    session: {
      text: 'The session has expired — press “Retry” to continue.',
      retryable: true,
    },
    offline: {
      text: 'No connection to the service. Check your network and try again.',
      retryable: true,
    },
    unavailable: {
      text: 'The service is unavailable right now. Please try again in a minute.',
      retryable: true,
    },
    input: {
      text: 'The message was not sent: it is empty or too long.',
      retryable: false,
    },
    offtopic: {
      text: 'I only help with SkyNet internet: connection, plans, routers and support. Could you rephrase?',
      retryable: false,
    },
    badReply: {
      text: 'The answer came in an unreadable form. Please try again.',
      retryable: true,
    },
    config: {
      text: 'The widget is not configured: the service address is missing.',
      retryable: false,
    },
  },
};
