/**
 * The product's name as people see it: the macOS menu (and its About, Hide and
 * Quit items), window titles, and the packaged app. Keep electron-builder.yml's
 * `productName` equal to this; `test/app-name.test.cjs` holds them together.
 */
export const APP_NAME = "own. Studio Desk";

/** The program the app is part of: the Greater Austin Asian Chamber of
 *  Commerce open source AI Lab. Written on the office floor in every install
 *  (owner, 2026-10-22, docs/designs/floor-business-name.md D1); a proper name,
 *  never translated. */
export const PROGRAM_MARK = 'GAACC AI Labs';

/** Where the program mark leads: the chamber's site, opened in the browser. */
export const PROGRAM_URL = 'https://austinasianchamber.org/';

/** The mark's full name, shown when the pointer rests on it. */
export const PROGRAM_TITLE = 'Greater Austin Asian Chamber of Commerce';

/** Who made the app: lettered on the platform's other side, mirroring the
 *  program mark (owner, 2026-12-06); a proper name, never translated. */
export const AUTHOR_MARK = 'By Vivek';

/** Where the author mark leads, opened in the browser. */
export const AUTHOR_URL = 'https://vivekkumar.ai';

/** The author mark's full name, shown when the pointer rests on it. */
export const AUTHOR_TITLE = 'Vivek Kumar';

/** A separate profile lets the Own. edition run alongside the upstream app. */
export const APP_DATA_DIR = 'own-studio-desk';

/** Desktop scheme for hire links installed by the Own. edition. */
export const APP_URL_SCHEME = 'own-studio-desk';
