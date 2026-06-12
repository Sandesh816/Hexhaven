# Asset Setup

All replaceable art lives under `public/assets/catan/`. The app loads every image through `src/assets/assetManifest.ts` and falls back to inline SVG placeholders when files are missing.

Place PNG files at these paths to override placeholders:

- `tiles/forest.png`, `tiles/hills.png`, `tiles/pasture.png`, `tiles/fields.png`, `tiles/mountains.png`, `tiles/desert.png`
- `resources/lumber.png`, `resources/brick.png`, `resources/wool.png`, `resources/grain.png`, `resources/ore.png`
- `dev/knight.png`, `dev/victory-point.png`, `dev/road-building.png`, `dev/year-of-plenty.png`, `dev/monopoly.png`
- `pieces/road-red.png`, `pieces/road-blue.png`, `pieces/road-white.png`, `pieces/road-orange.png`
- `pieces/settlement-red.png`, `pieces/settlement-blue.png`, `pieces/settlement-white.png`, `pieces/settlement-orange.png`
- `pieces/city-red.png`, `pieces/city-blue.png`, `pieces/city-white.png`, `pieces/city-orange.png`
- `robber.png`
- `ports/generic.png`, `ports/lumber.png`, `ports/brick.png`, `ports/wool.png`, `ports/grain.png`, `ports/ore.png`

Files are referenced as `/assets/catan/...` after Vite builds the app for Firebase Hosting.
