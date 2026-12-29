export interface RechargeEligibility {
  firstTopUp?: boolean;
  canRecharge?: boolean;
  repeatCampaign?: { startsAt: string; endsBefore: string };
}

// AMR omits firstTopUp for returning users. Absence alone is not evidence of a repeat.
export function hasRepeatOffer(wallet: RechargeEligibility | undefined, now = Date.now()) {
  const campaign = wallet?.repeatCampaign;
  return !!campaign && wallet?.canRecharge !== false && !wallet?.firstTopUp &&
    Date.parse(campaign.startsAt) <= now && now < Date.parse(campaign.endsBefore);
}
