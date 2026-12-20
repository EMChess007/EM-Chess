/**
 * Every third-party (and own) component the app SHIPS besides its npm packages, with its licence and where that licence was read (command #71 audit, CHECKLIST.md K13).
 * The in-app "Open-source licenses" screen (More -> About) shows this list and src/data/npmLicenses.json (written by `npm run notices`); THIRD_PARTY_NOTICES.md
 * carries the same items (licenseNotices.test.ts checks that every item here is in it). `proof` says what the licence was read from - never memory; a source that could
 * not be proven says UNPROVEN.
 */
export interface ThirdPartyAsset {
  name: string;
  /** What it is and where it lives in the app. */
  what: string;
  author: string;
  license: string;
  source: string;
  /** Where the licence was read. */
  proof: string;
  /** The notice the licence asks for (copyright line / attribution), shown as it is. */
  notice: string;
}

export const THIRD_PARTY_ASSETS: ThirdPartyAsset[] = [
  {
    name: 'Stockfish 19 (stockfish.js)',
    what: 'The analysis and bot engine, WebAssembly build (npm "stockfish" 19.0.1, embedded in src/engine/generated/stockfishAssets.ts).',
    author: 'Chess.com, LLC (stockfish.js); T. Romstad, M. Costalba, J. Kiiski, G. Linscott and the Stockfish contributors; NNUE nets by Chris Bao (sscg13)',
    license: 'GPL-3.0',
    source: 'https://github.com/nmrugg/stockfish.js (engine: https://github.com/official-stockfish/Stockfish)',
    proof: "The package's Copying.txt (GNU GPL v3) and the banner of the bundled file (\"License: GPLv3\").",
    notice: 'Stockfish.js 19 (c) 2026, Chess.com, LLC. Based on Stockfish (c) T. Romstad, M. Costalba, J. Kiiski, G. Linscott and other contributors. GPL-3.0.',
  },
  {
    name: 'Stockfish 11 (stockfish.js)',
    what: 'The classical (pre-NNUE) engine choice (npm "stockfish" 11.0.0 under the alias "stockfish11", embedded in src/engine/generated/stockfish11Assets.ts).',
    author: 'Nathan Rugg (stockfish.js); T. Romstad, M. Costalba, J. Kiiski, G. Linscott and the Stockfish contributors',
    license: 'GPL-3.0',
    source: 'https://github.com/nmrugg/stockfish.js',
    proof: 'The package\'s Copying.txt (GNU GPL v3); its package.json says only "GPL".',
    notice: 'Stockfish.js (http://github.com/nmrugg/stockfish.js), based on Stockfish (c) T. Romstad, M. Costalba, J. Kiiski, G. Linscott. GPL-3.0.',
  },
  {
    name: 'Cburnett chess pieces',
    what: 'The "Cburnett" piece theme (assets/pieces/cburnett, PNG renderings).',
    author: 'Colin M. L. Burnett',
    license: 'GPL-2.0-or-later',
    source: 'https://github.com/lichess-org/lila/tree/master/public/piece/cburnett',
    proof: 'lichess-org/lila COPYING.md ("public/piece/cburnett | Colin M.L. Burnett | GPLv2+"). That our PNGs were rendered from exactly those files is stated in src/logic/pieceThemes.ts, not provable byte for byte.',
    notice: 'Chess pieces by Colin M. L. Burnett, GPL-2.0-or-later (used here under GPL-3.0-or-later).',
  },
  {
    name: 'Merida chess pieces',
    what: 'The "Merida" piece theme (assets/pieces/merida, PNG renderings; the black pieces were darkened by scripts/darken-merida-black.mjs - a modified version).',
    author: 'Armando Hernandez Marroquin',
    license: 'GPL-2.0-or-later',
    source: 'https://github.com/lichess-org/lila/tree/master/public/piece/merida',
    proof: 'lichess-org/lila COPYING.md ("public/piece/merida | Armando Hernandez Marroquin | GPLv2+"). Provenance of our PNGs as for Cburnett.',
    notice: 'Chess pieces by Armando Hernandez Marroquin, GPL-2.0-or-later; black pieces modified (darkened) for EM-Chess.',
  },
  {
    name: 'Inter typeface',
    what: 'The app font (assets/fonts/Inter_*.ttf).',
    author: 'The Inter Project Authors',
    license: 'OFL-1.1',
    source: 'https://github.com/rsms/inter',
    proof: 'assets/fonts/Inter-OFL.txt (SIL Open Font License 1.1, shipped next to the fonts).',
    notice: 'Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter). Licensed under the SIL Open Font License, Version 1.1.',
  },
  {
    name: 'Opening names',
    what: 'Opening names and ECO codes (src/data/openings.json, made by scripts/generate-openings-data.mjs).',
    author: 'The Lichess opening book contributors',
    license: 'CC0-1.0',
    source: 'https://github.com/lichess-org/chess-openings',
    proof: 'The upstream README: "this data set is in the public domain ... CC0 Public Domain Dedication".',
    notice: 'Opening names from lichess-org/chess-openings (CC0 1.0).',
  },
  {
    name: 'Puzzles',
    what: 'The 4,200 bundled puzzles (src/data/puzzles.json).',
    author: 'Lichess puzzle database (assumed)',
    license: 'CC0-1.0 (UNPROVEN)',
    source: 'UNPROVEN - the repository records no source; the ids, move format and theme tags match the Lichess puzzle database (https://database.lichess.org/#puzzles, published as CC0).',
    proof: 'UNPROVEN: no provenance note in the repository; the format match is the only evidence.',
    notice: 'Puzzles believed to come from the Lichess puzzle database (CC0 1.0) - provenance not recorded.',
  },
  {
    name: 'Capablanca archbishop and chancellor pieces (modified by EM-Chess)',
    what: 'The archbishop (A) and chancellor (C) of the Cburnett, Merida and Chess with Checkers themes (assets/pieces-capablanca/<theme>/{wa,wc,ba,bc}.png), made by scripts/generate-capablanca-pieces.mjs: the left half of the theme\'s own knight joined to the right half of its bishop (A) or rook (C). The Cburnett and Merida ones are modified versions of those GPL-2.0-or-later pieces.',
    author: 'Colin M. L. Burnett (Cburnett), Armando Hernandez Marroquin (Merida); modified by EM-Chess',
    license: 'GPL-2.0-or-later',
    source: 'https://github.com/lichess-org/lila/tree/master/public/piece/cburnett and https://github.com/lichess-org/lila/tree/master/public/piece/merida',
    proof: 'Derived ONLY from the theme images already shipped (src/data/pieceSets.json); the generator reads nothing else (no font, no other set). Licence of the originals: see Cburnett / Merida above.',
    notice: 'Archbishop and chancellor pieces modified by EM-Chess from the Cburnett (Colin M. L. Burnett) and Merida (Armando Hernandez Marroquin) chess pieces, GPL-2.0-or-later (used under GPL-3.0-or-later).',
  },
  {
    name: 'Chess with Checkers pieces',
    what: 'The "Chess with Checkers" piece theme (assets/pieces/checkers), drawn by this project (src/logic/pieceThemes.ts).',
    author: 'EM-Chess',
    license: 'GPL-3.0-or-later (the app\'s own)',
    source: 'This repository',
    proof: 'Made programmatically by this project (Canvas 2D disks + the Unicode chess glyph), per src/logic/pieceThemes.ts.',
    notice: 'Part of EM-Chess.',
  },
  {
    name: 'Move sounds',
    what: 'assets/sounds/move.wav, capture.wav, castle.wav.',
    author: 'EM-Chess',
    license: 'GPL-3.0-or-later (the app\'s own)',
    source: 'This repository',
    proof: 'Synthesized from scratch (sine tones + shaped noise), per src/logic/moveSounds.ts; no samples.',
    notice: 'Part of EM-Chess.',
  },
  {
    name: 'App icon and splash',
    what: 'assets/brand/em-chess-icon-source.png and the icons made from it.',
    author: 'EM-Chess',
    license: 'GPL-3.0-or-later (the app\'s own)',
    source: 'This repository',
    proof: 'UNPROVEN: the repository records no author or origin for the source PNG (CHECKLIST.md section 22 only says the icons are made from it); presumed the project\'s own - the owner confirms.',
    notice: 'Part of EM-Chess.',
  },
];
