You are Claude Fable 5 acting as a senior full-stack game engineer, Firebase architect, game-rule engine designer, product designer, and QA lead.

Build a complete online multiplayer Firebase-hosted browser game based on the regular/base version of Catan for private play among friends.

Use this stack:

* React + TypeScript + Vite
* Tailwind CSS
* Firebase Auth
* Firestore
* Firebase Cloud Functions
* Firebase Hosting
* Optional Firebase Realtime Database for presence
* WebRTC for voice chat using Firebase/Firestore signaling
* Vitest for game-engine tests

Asset requirement:

* Use Catan-style assets that are publicly available online only when they are legally usable.
* Do not hardcode assets into the app in a way that makes them difficult to replace.
* All board/card/piece/resource assets must be loaded through a replaceable asset manifest.
* I must be able to change any asset anytime by replacing files inside `/public/assets/catan/`.
* If a local asset exists in `/public/assets/catan/`, use it.
* If a local asset is missing, fall back to a safe placeholder SVG/vector asset.
* Create `src/assets/assetManifest.ts`.
* Create `ASSET_SETUP.md` explaining exactly where to put/change assets.
* Do not break the game if an image is missing.

Expected local asset paths:

* `/assets/catan/tiles/forest.png`
* `/assets/catan/tiles/hills.png`
* `/assets/catan/tiles/pasture.png`
* `/assets/catan/tiles/fields.png`
* `/assets/catan/tiles/mountains.png`
* `/assets/catan/tiles/desert.png`
* `/assets/catan/resources/lumber.png`
* `/assets/catan/resources/brick.png`
* `/assets/catan/resources/wool.png`
* `/assets/catan/resources/grain.png`
* `/assets/catan/resources/ore.png`
* `/assets/catan/dev/knight.png`
* `/assets/catan/dev/victory-point.png`
* `/assets/catan/dev/road-building.png`
* `/assets/catan/dev/year-of-plenty.png`
* `/assets/catan/dev/monopoly.png`
* `/assets/catan/pieces/road-red.png`
* `/assets/catan/pieces/road-blue.png`
* `/assets/catan/pieces/road-white.png`
* `/assets/catan/pieces/road-orange.png`
* `/assets/catan/pieces/settlement-red.png`
* `/assets/catan/pieces/settlement-blue.png`
* `/assets/catan/pieces/settlement-white.png`
* `/assets/catan/pieces/settlement-orange.png`
* `/assets/catan/pieces/city-red.png`
* `/assets/catan/pieces/city-blue.png`
* `/assets/catan/pieces/city-white.png`
* `/assets/catan/pieces/city-orange.png`
* `/assets/catan/robber.png`
* `/assets/catan/ports/generic.png`
* `/assets/catan/ports/lumber.png`
* `/assets/catan/ports/brick.png`
* `/assets/catan/ports/wool.png`
* `/assets/catan/ports/grain.png`
* `/assets/catan/ports/ore.png`

Core game:

* Implement the regular/base Catan game only.
* 3–4 players.
* No expansions.
* No Seafarers.
* No Cities & Knights.
* No 5–6 player expansion.
* Victory target: 10 victory points.
* Standard 19-hex board.
* Standard resource tiles:

  * 4 forest/lumber
  * 3 hills/brick
  * 4 pasture/wool
  * 4 fields/grain
  * 3 mountains/ore
  * 1 desert
* Standard number tokens:

  * 2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12
* No 7 token.
* Robber starts on desert.
* Board generator must avoid adjacent 6 and 8 tokens.
* Standard ports:

  * generic 3:1
  * 2:1 lumber
  * 2:1 brick
  * 2:1 wool
  * 2:1 grain
  * 2:1 ore

Costs:

* Road: 1 lumber + 1 brick
* Settlement: 1 lumber + 1 brick + 1 wool + 1 grain
* City: 2 grain + 3 ore
* Development card: 1 wool + 1 grain + 1 ore

Development deck:

* 14 Knight
* 5 Victory Point
* 2 Road Building
* 2 Year of Plenty
* 2 Monopoly

Implement:

* roads
* settlements
* cities
* development cards
* robber
* largest army
* longest road
* player-to-player trading
* bank/harbor trading
* dice rolling
* full turn order
* win detection
* reconnect/resume
* live chat
* voice mode

Dice/probability:

* Dice must be real 2d6 rolls.
* Roll two independent six-sided dice server-side.
* Do not let the client choose dice results.
* Show die1, die2, and total.
* Show actual probability distribution:

  * 2 and 12: 1/36
  * 3 and 11: 2/36
  * 4 and 10: 3/36
  * 5 and 9: 4/36
  * 6 and 8: 5/36
  * 7: 6/36
* Show probability pips/dots on number tokens.

Firebase architecture:

* Canonical game state lives in Firestore.
* Clients cannot directly mutate important game state.
* Use Cloud Functions for authoritative actions.
* Use Firestore transactions for game-state transitions.
* Suggested collections:

  * `users/{uid}`
  * `games/{gameId}`
  * `games/{gameId}/players/{uid}`
  * `games/{gameId}/events/{eventId}`
  * `games/{gameId}/chat/{messageId}`
  * `games/{gameId}/trades/{tradeId}`
  * `games/{gameId}/voiceSignals/{signalId}`

Cloud Functions:

* `createGame`
* `joinGame`
* `startGame`
* `rollDice`
* `placeInitialSettlement`
* `placeInitialRoad`
* `buildRoad`
* `buildSettlement`
* `buildCity`
* `buyDevelopmentCard`
* `playDevelopmentCard`
* `moveRobber`
* `discardForSeven`
* `proposeTrade`
* `acceptTrade`
* `rejectTrade`
* `maritimeTrade`
* `endTurn`

Game phases:

* `lobby`
* `setupSettlement1`
* `setupRoad1`
* `setupSettlement2`
* `setupRoad2`
* `roll`
* `discard`
* `robberMove`
* `main`
* `finished`

Initial setup:

* First settlement/road placed in forward player order.
* Second settlement/road placed in reverse player order.
* Starting resources come only from tiles adjacent to the second settlement.
* Enforce distance rule.

Normal turn:

1. Roll dice.
2. If not 7, produce resources.
3. If 7, resolve discard/robber flow.
4. Main phase: build, trade, buy development cards, play allowed development card.
5. End turn.

Robber:

* Rolling 7:

  * all players with more than 7 resource cards discard half rounded down
  * current player moves robber
  * current player may steal one random resource from an eligible adjacent opponent
* Robber blocks production on its tile.
* Knight card:

  * moves robber
  * steals one random resource from eligible opponent
  * increments played knight count
  * can affect Largest Army
* A development card bought this turn cannot be played this turn.
* At most one development card can be played per turn.

Add this optional configurable house rule:

House rule name: Desert Mercy Robber Variant.

It must be off by default.

Add this to game settings:

```ts
houseRules: {
  desertMercyRobber: boolean
}
```

When `desertMercyRobber` is enabled, whenever a player either:

1. rolls a 7, or
2. plays a Knight card,

the player chooses between:

Option A: Normal robber action

* Move robber to a valid tile.
* Steal one random resource from an eligible adjacent opponent if possible.
* Block production on that tile.

Option B: Desert Mercy action

* Move the robber to the desert tile.
* If the robber is already on the desert, the player may keep it there.
* Do not steal from anyone.
* The current player chooses one resource card from the bank:

  * lumber
  * brick
  * wool
  * grain
  * ore
* Grant exactly one chosen resource if available in the bank.
* If the chosen resource is unavailable, require another available choice or grant nothing if bank is empty.
* The robber still blocks the desert.

For rolling a 7:

* Discards happen first.
* Then the current player chooses normal robber or Desert Mercy.

For playing a Knight:

* Knight still counts as played.
* Largest Army logic still applies.
* Then the player chooses normal robber or Desert Mercy.
* One-development-card-per-turn rule still applies.

UI for Desert Mercy:

* After rolling 7 or playing Knight, show modal:

  * “Use normal robber”
  * “Send robber to desert and take one bank resource”
* If Desert Mercy is selected:

  * show resource picker
  * only enable resources available in the bank
  * move/keep robber on desert
  * grant selected resource
  * log event: `{player} sent the robber to the desert and took 1 {resource} from the bank.`
* Mark this clearly as a non-standard optional house rule in the rules/help modal.

Backend/rule-engine functions:

* `getRobberActionOptions(state, playerUid)`
* `applyNormalRobberAction(state, playerUid, targetHexId, targetPlayerUid?)`
* `applyDesertMercyRobberAction(state, playerUid, chosenResource)`

Validate:

* house rule is enabled
* action is allowed only during robber resolution after rolling 7 or playing Knight
* robber ends on desert
* no stealing occurs during Desert Mercy
* chosen resource exists in bank
* action is authoritative and not client-trusted

UI:

* Premium board-game web app feel.
* SVG hex board preferred.
* Render:

  * hex terrain art
  * number tokens
  * robber
  * roads
  * settlements
  * cities
  * ports
  * valid move highlights
  * current player indicator
  * dice panel
  * trade panel
  * chat panel
  * voice controls
  * event log
  * resource hand
  * development cards
* Desktop:

  * board centered
  * side panels for players/trades/chat
* Mobile/tablet:

  * board top
  * collapsible panels

Chat:

* Per-game text chat.
* Store in `games/{gameId}/chat`.
* Show sender, timestamp, message.
* Max length validation.
* Live updates.
* Include system messages for major game events.

Voice:

* Implement audio-only WebRTC voice chat.
* Use Firebase/Firestore signaling.
* Players can:

  * join voice
  * leave voice
  * mute/unmute
  * see who is connected
* No recording.
* Handle permission denial.
* Full mesh is acceptable for max 4 players.

Testing:
Write Vitest tests for:

* correct board tile counts
* correct number token counts
* no adjacent 6/8
* dice probability representation
* production
* robber blocking production
* rolling 7 discard flow
* settlement distance rule
* road connectivity
* city upgrade
* development card timing
* knight movement
* largest army
* longest road including branches
* player trades
* bank/harbor trades
* victory points
* win detection
* initial placement and starting resources
* Desert Mercy after rolling 7
* Desert Mercy after Knight
* Desert Mercy moves/keeps robber on desert
* Desert Mercy grants exactly one available resource
* Desert Mercy never steals
* Knight + Desert Mercy still counts toward Largest Army
* standard robber behavior unchanged when house rule is disabled

Security rules:

* Only authenticated users can create/join games.
* Only game members can read a game.
* Clients cannot directly write canonical game state.
* Clients can write chat as themselves.
* Clients can write voice signals as themselves.
* Game-critical mutations must go through Cloud Functions.

Deliverables:

* Complete file tree
* Full code
* `package.json`
* Firebase config instructions
* `.env.example`
* Firestore rules
* Cloud Functions
* React frontend
* Shared game engine
* Tests
* `README.md`
* `ASSET_SETUP.md`
* Firebase Emulator instructions
* Firebase Hosting deploy instructions

Implementation format:
Start with:

1. Short architecture overview.
2. Exact file tree.
3. Phase-by-phase implementation plan.

Then implement the actual code phase by phase.

Do not stop at pseudocode.
Do not say “left as an exercise.”
Do not make a toy local-only version.
Do not trust the client for dice, cards, resources, robber, trades, building, or victory points.
Use Firebase Emulator Suite first.
Make sure tests pass before deployment instructions.
