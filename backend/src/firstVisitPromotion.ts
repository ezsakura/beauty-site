export function calculateFirstVisitPrice(price: number, promoRequested: boolean, existingCustomer: boolean) {
  const discountPercent = promoRequested && !existingCustomer ? 15 : 0
  const totalPrice = discountPercent
    ? Math.round(Math.round(price * 100) * (100 - discountPercent) / 100) / 100
    : Math.round(price * 100) / 100

  return {
    totalPrice,
    discountPercent,
    discountReason: discountPercent ? 'FIRST_VISIT' as const : null,
  }
}
