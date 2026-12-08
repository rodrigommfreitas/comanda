// KDS clock in a Web Worker (plan, §4.4): a single timer for every card, off the UI
// thread. The page receives the time every second and redraws.
setInterval(() => {
  self.postMessage(Date.now());
}, 1000);
