/** Bounded purchasing-power adjustment, based on the card issuer country Stripe verifies. */
export function regionalTixBonusRate(issuerCountry: string | null | undefined): number {
  const country = issuerCountry?.toUpperCase()
  if (country === 'PK') return 0.3
  if (country === 'AU') return 0.25
  if (country && country !== 'US') return 0.2
  return 0
}
