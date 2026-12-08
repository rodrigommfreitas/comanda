'use client';

/**
 * Screen sound and voice (WebAudio and SpeechSynthesis). Browsers only allow sound after
 * a user gesture: every screen has an "Ativar som" button.
 */
let context: AudioContext | null = null;

export function enableSound(): void {
  context ??= new AudioContext();
  void context.resume();
}

export function soundEnabled(): boolean {
  return context?.state === 'running';
}

/** A short "beep": a new ticket in the kitchen, or a ready number on the board. */
export function beep(frequency = 880, durationMs = 180): void {
  if (!context || context.state !== 'running') return;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.2, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + durationMs / 1000);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + durationMs / 1000);
}

/** "A-042" read as "Pedido A zero quatro dois". */
export function announceNumber(number: string): void {
  if (!soundEnabled() || !('speechSynthesis' in window)) return;
  const [letter = '', digits = ''] = number.split('-');
  const words = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
  const spoken = `Pedido ${letter} ${[...digits].map((d) => words[Number(d)]).join(' ')}`;
  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.lang = 'pt-PT';
  window.speechSynthesis.speak(utterance);
}
