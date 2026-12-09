export function getBookingDecisionUpdate(action: 'confirm' | 'cancel') {
  if (action === 'confirm') return { bookingStatus: 'CONFIRMED' as const, status: 'IN_WORK' as const }
  return { bookingStatus: 'CANCELLED' as const, status: 'REJECTED' as const }
}
