import { italianOpening } from './italian.js';
import { ruyLopezOpening } from './ruyLopez.js';
import { queensGambitOpening } from './queensGambit.js';
import { ponzianiOpening } from './ponziani.js';
import { sicilianOpening } from './sicilian.js';
import { caroKannOpening } from './caroKann.js';
import { kingsIndianOpening } from './kingsIndian.js';
import type { BuiltOpeningCatalogItem } from './builder.js';

export const CURATED_OPENINGS: BuiltOpeningCatalogItem[] = [
  italianOpening,
  ruyLopezOpening,
  queensGambitOpening,
  ponzianiOpening,
  sicilianOpening,
  caroKannOpening,
  kingsIndianOpening,
];
