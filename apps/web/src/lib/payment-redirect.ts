/**
 * Going to the payment page. The simulator's is ours (`/pay/<id>`, through the Next
 * router); Stripe's is ANOTHER site (`https://checkout.stripe.com/...`), left with a
 * normal browser navigation.
 */
export function goToPayment(redirectUrl: string, push: (href: string) => void): void {
  if (/^https?:\/\//.test(redirectUrl)) window.location.assign(redirectUrl);
  else push(redirectUrl);
}
