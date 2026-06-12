# Hexhaven

Firebase-hostable Catan-style multiplayer web game.

## Structure

- `src/`: React + Vite browser app.
- `shared/`: pure TypeScript Catan rules engine used by tests, UI hints, and Cloud Functions.
- `functions/`: authoritative Firebase callable functions.
- `tests/`: Vitest coverage for board generation and game rules.
- `public/assets/catan/`: replaceable game artwork. See `ASSET_SETUP.md`.

## Development

1. Install dependencies:
   ```sh
   npm install
   npm --prefix functions install
   ```
2. The local `.env.local` is configured for Firebase project `catan816`.
3. Run locally with emulators:
   ```sh
   npm run emulators
   npm run dev
   ```

For localhost play, keep `VITE_USE_EMULATORS=true` and run `npm run emulators` in one terminal plus `npm run dev` in another. The app does not use the Firebase Hosting emulator during Vite development.

To use the real Firebase backend from localhost, enable Anonymous Auth in the Firebase Console, deploy Cloud Functions and Firestore rules first, then set `VITE_USE_EMULATORS=false`.

## Verification

```sh
npm test
npm run build
npm run functions:build
```

Deploy hosting, Firestore rules, and functions with:

```sh
npm run deploy
```
