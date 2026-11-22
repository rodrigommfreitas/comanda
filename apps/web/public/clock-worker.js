// Relógio do KDS num Web Worker (plano, §4.4): um só temporizador para todos os cartões,
// fora da thread da interface. A página recebe a hora a cada segundo e redesenha.
setInterval(() => {
  self.postMessage(Date.now());
}, 1000);
