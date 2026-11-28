/**
 * UI texts (not model output). Kept in data, selected by user language.
 * Russian is the default; English is used when the user's language is not Russian.
 */
export default {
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
  photo: {
    attach: 'Attach a photo',
    camera: 'Take a photo',
    choose: 'Choose a photo',
    caption: 'Add a caption…',
    preview: 'Photo preview',
    sent: 'Attached photo',
    remove: 'Remove photo',
    invalid: 'Choose a readable photo (JPEG, PNG, WebP, HEIC or HEIF) up to 10 MB.',
    local: 'Demo only. The photo stays on this device. Use a test photo without personal details.',
    consent: 'I agree to send this test photo for the showcase. An AI provider may process it, and it may stay in chat history. Do not include serial numbers, addresses or other personal details.',
    resend: 'Resend photo',
    duplicate: 'The first send may have succeeded. Resending can add a duplicate photo to the chat.',
    notConfirmed: 'Delivery not confirmed',
  },
  welcome:
    'Hello! I am the SkyNet assistant. I can help you pick a plan, check your address and sort out your router — just ask.',
  welcomeBack: 'Welcome back! Let us continue where we left off.',
  emptyReply: 'The assistant sent no text. Please rephrase the question.',
  retry: 'Retry',
  operator: {
    label: 'Contact an operator',
    href: 'https://skynet.example.invalid/contacts',
  },
  footNote: 'Answered by a digital assistant. Complex cases go to an operator.',
  errors: {
    photoNotSupported: { text: 'Send this request as text without a photo.', retryable: false },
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
