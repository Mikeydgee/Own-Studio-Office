export type ApproachSlug = 'editorial-ledger' | 'studio-board' | 'quiet-desk' | 'drafting-room';
export type ApproachSchema = 'ledger' | 'board' | 'quiet' | 'drafting';

export interface ApproachBrief {
  slug: ApproachSlug;
  number: string;
  name: string;
  kicker: string;
  tagline: string;
  approach: string;
  why: string[];
  changes: string[];
  rules: string[];
  bestFor: string;
  watchOut: string;
  schema: ApproachSchema;
  swatches: string[];
}

export const APPROACHES: ApproachBrief[] = [
  {
    slug: 'editorial-ledger',
    number: '01',
    name: 'Editorial Ledger',
    kicker: 'Approach 01 · The refined daybook',
    tagline: 'The Desk as a well-set front page: the day’s decisions first, evidence beside them.',
    approach: 'Keeps the paper, ink, clay and serif voice of today’s Daybook and sharpens it into an editorial command desk. A night masthead bar sits above a ranked Needs you queue, and a reading pane holds the brief, the checks, the prepared reply and the approve controls. Studio, Next and This week follow as clean ledger columns.',
    why: [
      'The owner’s core job is to read and decide. A front-page hierarchy puts the five decisions first and keeps evidence next to the action.',
      'It stays closest to the live brand, so it carries the main site’s calm, warm, typographic voice with the least risk.',
      'It scales down cleanly: on a phone the queue sits above the reader, with a bottom tab bar.'
    ],
    changes: [
      'A reading pane beside the queue with evidence, an editable draft and one clear primary action.',
      'Keyboard flow: ↑ / ↓ moves the queue, A approves, C asks for changes.',
      'Handled items drop into a “Handled today” group with undo and a “Next need” button.',
      'Projects open in place to show their next step instead of linking away.'
    ],
    rules: [
      'App shell pattern: ranked queue + detail pane',
      'Cormorant Garamond display with Space Grotesk UI',
      'Text contrast at 4.5:1 or more on paper, ink and clay',
      '44px touch targets and visible focus rings',
      'Status shown with words, not colour alone',
      'Reduced motion respected'
    ],
    bestFor: 'The safest, strongest evolution of the current Studio Desk.',
    watchOut: 'The reading pane is tall; on small laptops the lower sections need a scroll.',
    schema: 'ledger',
    swatches: ['#f4f1ea', '#faf8f3', '#1c1a16', '#8d4f2c']
  },
  {
    slug: 'studio-board',
    number: '02',
    name: 'Studio Board',
    kicker: 'Approach 02 · The worktable',
    tagline: 'The Desk as the studio worktable: a bento board of decisions, rooms and numbers.',
    approach: 'Turns the Desk into a warm bento grid on a plaster ground. One dark feature tile carries the top decision with its draft and Approve / Ask for changes inside the tile. The queue, three project cards with studio photography, Next and This week sit in tiles around it.',
    why: [
      'Interior design is a visual craft. Photos, progress and decisions on one board feel more like the studio and less like an admin tool.',
      'Bento tiles are glanceable and touch-friendly, which suits quick checks on a tablet or phone between site visits.',
      'It keeps the Own. palette and type but gives the layout a bolder, more modern rhythm.'
    ],
    changes: [
      'Bento grid: four columns on desktop, two on tablet, one on phone.',
      'The top decision is actionable inside the dark feature tile; picking a queue row swaps it in place.',
      'Projects become photo cards with named stages and progress bars.',
      'The checks sit behind a “What Ella checked” toggle so the tile stays calm.'
    ],
    rules: [
      'Bento Box Grid style (variance 8, density 7)',
      'Project Management + Gallery dashboard pattern',
      '8px spacing scale with 16px tile gaps',
      'Progress bars always paired with a % label',
      '44px minimum targets; no horizontal scroll',
      'Focus order follows the visual order'
    ],
    bestFor: 'Owners who want status at a glance and like a visual, magazine-like surface.',
    watchOut: 'Tiles cap how much writing fits; the full draft lives only in the feature tile.',
    schema: 'board',
    swatches: ['#ece6db', '#faf8f3', '#1c1a16', '#9c5e30']
  },
  {
    slug: 'quiet-desk',
    number: '03',
    name: 'Quiet Desk',
    kicker: 'Approach 03 · One decision at a time',
    tagline: 'A calm, single-focus desk that shows one decision until it is cleared.',
    approach: 'Takes the dashboard off the first screen. A quiet rail lists the five decisions; the centre is one paper sheet with the current need, its brief, checks and prepared reply, one ink primary action and a text-only secondary. When the queue is clear, the desk opens the studio picture: projects, Next and This week.',
    why: [
      'Deciding is the owner’s real job. One decision per screen removes noise and makes the approve path unmistakable.',
      'A short queue ritual (approve, next) suits the chat-first, assistant-led nature of Studio Desk.',
      'It is the most phone-native approach and the gentlest on attention.'
    ],
    changes: [
      'One decision sheet at the centre; queue rail on the left, progress dots on top.',
      'A single wide ink button approves; “Ask for changes” opens an inline note.',
      'Studio, Next and This week sit behind “Look at the studio” and open by themselves when all five are cleared.',
      'After resolving, focus moves to “Next decision”.'
    ],
    rules: [
      'One primary action per screen',
      'Progressive disclosure for the studio overview',
      'Progress stated in words (“2 of 5”), not colour only',
      'Body text 16px minimum; focus goes to the next need after resolving',
      'Keyboard: ← / → or J / K move, A approves, C asks for changes',
      'Calm transitions only; reduced motion respected'
    ],
    bestFor: 'An owner who feels busy and wants the desk to name the one next thing.',
    watchOut: 'Less at-a-glance context; projects and numbers need one extra click.',
    schema: 'quiet',
    swatches: ['#f4f1ea', '#fffdf8', '#27241f', '#8d4f2c']
  },
  {
    slug: 'drafting-room',
    number: '04',
    name: 'Drafting Room',
    kicker: 'Approach 04 · The evening studio',
    tagline: 'A warm dark drafting room with precise, sheet-like detail and glowing room photos.',
    approach: 'A three-zone workspace on warm ink and walnut: a slim sidebar, a filterable Needs you ledger and a detail pane set like a drawing sheet, with a title block, numbered checks and the prepared reply typed on a sheet of cream paper. Below, the studio floor shows project sheets, Next and This week. A Day / Evening switch flips the same layout to warm paper.',
    why: [
      'Studio owners review quotes, drawings and replies in the evening. A dark walnut room is easy on the eyes and makes project photos glow.',
      'Ruled title blocks and dimension-style progress bars express interior-design craft and precision.',
      'It proves the Own. palette can live in a darker, more technical register without losing warmth.'
    ],
    changes: [
      'Three-zone app layout: sidebar, filterable ledger, sheet detail.',
      'Type filter chips (All, Work, Questions, Follow-ups, Approvals, Ideas) filter the queue.',
      'Day / Evening switch; the reply always sits on a cream sheet with dark ink.',
      'Studio floor: project sheets with dimension bars, Next timeline and This week ledger.'
    ],
    rules: [
      'Dark palette with 4.5:1 contrast; no pure black or white',
      'Serif headings with sans UI, kept from the brand',
      'Desaturated photo overlays; status chips always carry words',
      '44px touch targets; visible brass focus ring',
      'Reduced motion respected',
      'One accent family (clay / brass) across both modes'
    ],
    bestFor: 'Long evening review sessions and anyone who prefers a darker, quieter screen.',
    watchOut: 'Dark surfaces are less familiar for daytime admin; the Day switch covers this.',
    schema: 'drafting',
    swatches: ['#191613', '#211c17', '#d9a25f', '#f2ecdf']
  }
];

export function approachBySlug(slug: string): ApproachBrief | undefined {
  return APPROACHES.find((approach) => approach.slug === slug);
}
