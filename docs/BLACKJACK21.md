# Blackjack 21 - house rules as built

**Status: proposed defaults, awaiting owner approval** (PRD section 4 asks for these to be agreed). Every value is a field of
`Bj21Rules` in `shared/blackjack21/engine.ts`. The engine shares only card primitives with UK7.

| Decision | Built as |
|---|---|
| Shoe | 6 decks, reshuffled before a deal when under 25% remains |
| Dealer on soft 17 | Stands |
| Natural Blackjack | Pays 3:2; pushes against a dealer natural |
| Dealer check | Dealer checks for Blackjack before anyone acts |
| Double down | Any first two cards, one card only, allowed after a split |
| Split | Equal values (K+10 allowed), up to 4 hands |
| Split Aces | One card each, no re-split, 21 is not a natural |
| Insurance / surrender | Not offered |
| Ties | Push, stake returned |
| Chips | Virtual, start 1,000, bets 10-500 in tens, free refill when below the minimum. No value, never bought or cashed |

## Career

Eight venues, three stages each: turn 1,000 chips into the target within the round limit (`bj21Stage` in `shared/progress/career.ts`).
Progress, trophies and rank are separate from the UK7 career.
