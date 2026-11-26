/**
 * Ir para a página de pagamento. A do simulado é nossa (`/pay/<id>`, pelo router do
 * Next); a da Stripe é OUTRO site (`https://checkout.stripe.com/...`), e sai-se da app
 * com uma navegação normal do browser.
 */
export function goToPayment(redirectUrl: string, push: (href: string) => void): void {
  if (/^https?:\/\//.test(redirectUrl)) window.location.assign(redirectUrl);
  else push(redirectUrl);
}
