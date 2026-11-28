export const sampleRate = 24000;
export const speechSeconds = 120;
export const maxSpeechBytes = speechSeconds * sampleRate * 2;
export const speechTimeoutMs = (speechSeconds + 60) * 1000;
export const fitsSpeech = text => [...text].length <= speechSeconds * 10 && new TextEncoder().encode(text).length <= 6000;
