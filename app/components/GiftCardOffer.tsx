'use client';

import { createContext, useContext, type ReactNode } from 'react';
import Link from 'next/link';
import {
  GIFT_CARD_OFFER_AFTER,
  GIFT_CARD_OFFER_LINK_TEXT,
  GIFT_CARD_OFFER_PATH,
} from '@/app/lib/christmas-delivery';

/*
 * Whether the A–OK gift card is on sale, for the Christmas notices that run in the browser
 * (ChristmasOrderBy, ChristmasLateNote). The switch, SELL_GIFT_CARDS, is read on the server only:
 * app/layout.tsx reads it with giftCardsOn() and hands the answer down here. Off unless the layout
 * says true, so a notice outside this provider never offers a card.
 */
const GiftCardsOnContext = createContext(false);

export function GiftCardsOnProvider({ on, children }: { on: boolean; children: ReactNode }) {
  return <GiftCardsOnContext.Provider value={on === true}>{children}</GiftCardsOnContext.Provider>;
}

export function useGiftCardsOn(): boolean {
  return useContext(GiftCardsOnContext);
}

/** "An A–OK gift card arrives at once: ...", with the gift card page linked (app/lib/christmas-delivery.ts). */
export function GiftCardOfferSentence() {
  return (
    <>
      An <Link href={GIFT_CARD_OFFER_PATH}>{GIFT_CARD_OFFER_LINK_TEXT}</Link>
      {GIFT_CARD_OFFER_AFTER}
    </>
  );
}
