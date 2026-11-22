'use client';

/**
 * Som e voz dos ecrãs (WebAudio e SpeechSynthesis). Os browsers só deixam tocar som
 * depois de um gesto do utilizador: cada ecrã tem um botão "Ativar som".
 */
let context: AudioContext | null = null;

export function enableSound(): void {
  context ??= new AudioContext();
  void context.resume();
}

export function soundEnabled(): boolean {
  return context?.state === 'running';
}

/** Um "bip" curto: novo ticket na cozinha, ou número pronto no ecrã. */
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

/** "A-042" lido como "Pedido A zero quatro dois". */
export function announceNumber(number: string): void {
  if (!soundEnabled() || !('speechSynthesis' in window)) return;
  const [letter = '', digits = ''] = number.split('-');
  const words = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
  const spoken = `Pedido ${letter} ${[...digits].map((d) => words[Number(d)]).join(' ')}`;
  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.lang = 'pt-PT';
  window.speechSynthesis.speak(utterance);
}
