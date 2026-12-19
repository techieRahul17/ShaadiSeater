// The browser's own speech recognition and voices. Nothing to install, and no audio passes through our servers.

interface Heard {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

interface Recognizer {
  lang: string;
  interimResults: boolean;
  onresult: ((e: Heard) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognizerClass = new () => Recognizer;

const recognizerClass = (): RecognizerClass | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognizerClass; webkitSpeechRecognition?: RecognizerClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Chrome, Edge and Safari can listen. Firefox can't, so people type there. */
export const canListen = () => !!recognizerClass();

const WHY: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in the browser's address bar, or type instead.",
  "service-not-allowed": "This browser doesn't allow speech recognition here. Type instead.",
  "audio-capture": "No microphone was found. Type instead.",
  network: "Speech recognition couldn't be reached. Check your connection, or type instead.",
  "no-speech": "I didn't hear anything. Press the microphone and try again.",
};

/** Listen to one sentence. ``onEnd`` gets what was said, or why nothing was. Call the result to finish early. */
export function listen(onWords: (text: string) => void, onEnd: (text: string, problem?: string) => void): { finish: () => void; cancel: () => void } {
  hush(); // Don't let it hear its own answer.
  const recognizer = new (recognizerClass()!)();
  let text = "";
  let problem: string | undefined;
  recognizer.lang = "en-IN";
  recognizer.interimResults = true;
  recognizer.onresult = (e) => {
    text = Array.from(e.results, (r) => r[0].transcript).join("").trim();
    onWords(text);
  };
  recognizer.onerror = (e) => {
    problem = WHY[e.error] ?? "Listening stopped. Try again, or type instead.";
  };
  recognizer.onend = () => onEnd(text, text ? undefined : (problem ?? WHY["no-speech"]));
  recognizer.start();
  return {
    finish: () => recognizer.stop(),
    cancel: () => {
      recognizer.onend = null;
      recognizer.onresult = null;
      recognizer.abort();
    },
  };
}

export function hush() {
  window.speechSynthesis?.cancel();
}

/** Say it aloud, with an Indian English voice if there is one. */
export function speak(text: string) {
  const synth = window.speechSynthesis;
  if (!synth || !text) return;
  synth.cancel();
  const said = new SpeechSynthesisUtterance(text);
  said.lang = "en-IN";
  const voices = synth.getVoices().filter((v) => /^en[-_]IN/i.test(v.lang));
  const voice = voices.find((v) => /natural|online|google/i.test(v.name)) ?? voices[0];
  if (voice) said.voice = voice;
  synth.speak(said);
}
