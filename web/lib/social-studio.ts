import { shiftDate } from './growth.ts';
import {
  siteHasPage, siteLocation, sitePrice, siteProjectNames,
  type SiteSnapshot
} from './site-content.ts';

/** The social streams the studio can plan for. */
export const socialStreams = {
  instagram: {
    label: 'Instagram',
    role: 'Room images and short process films. People save ideas here and send them to a partner.',
    formats: { image: ['image', 'carousel'], video: ['reel'] }
  },
  pinterest: {
    label: 'Pinterest',
    role: 'Search-led room inspiration. Pins keep bringing people back for months.',
    formats: { image: ['pin'], video: ['idea-pin'] }
  },
  facebook: {
    label: 'Facebook',
    role: 'Local homeowners and existing contacts. Good for invitations, events and the suitability test.',
    formats: { image: ['image'], video: ['video'] }
  },
  linkedin: {
    label: 'LinkedIn',
    role: 'Business owners, developers and architects. Use it when the work is a commercial space.',
    formats: { image: ['image'], video: ['video'] }
  },
  tiktok: {
    label: 'TikTok',
    role: 'Short process video for people who have not heard of the studio.',
    formats: { image: ['image'], video: ['video'] }
  }
} as const;

export type SocialStreamId = keyof typeof socialStreams;
export const isSocialStream = (value: string): value is SocialStreamId => Object.hasOwn(socialStreams, value);
export const socialStreamList = Object.keys(socialStreams) as SocialStreamId[];

export const postFormats = {
  image: 'Single image',
  carousel: 'Carousel',
  reel: 'Reel',
  pin: 'Pin',
  'idea-pin': 'Idea Pin',
  video: 'Short video'
} as const;

export type PostFormat = keyof typeof postFormats;

interface CampaignBeat {
  key: string;
  idea: string;
  body: string;
  image: string;
  video: string;
  question: string;
  videoFirst: boolean;
}

interface CampaignAngle {
  label: string;
  summary: string;
  why: string;
  page: string;
  keywords: string[];
  beats: CampaignBeat[];
  tags: string[];
}

/** Six campaign shapes built from the work the studio already publishes. */
export const campaignAngles = {
  selected_work: {
    label: 'Rooms made around you',
    summary: 'Show the range of finished rooms and the decisions behind them. People choose a studio they can picture in their own home.',
    why: 'The website has a selected projects page. Real rooms are stronger proof than a moodboard.',
    page: '/work',
    keywords: ['room', 'home', 'renovation', 'project', 'bedroom', 'kitchen', 'living', 'portfolio', 'house'],
    tags: ['#interiorinspo'],
    beats: [
      {
        key: 'open', idea: 'The room that feels like you.',
        body: 'A room works when it starts with how you live, not how it looks. We listen first, agree the brief, then design the space around it. The result should feel like yours, not ours.',
        image: 'a calm living room in a British home, linen sofa, oak floor, layered warm lighting, morning light through a sheer curtain',
        video: 'a slow walk through a doorway into the finished living room as morning light moves across the floor',
        question: 'Which room in your home would you change first?', videoFirst: false
      },
      {
        key: 'detail', idea: 'The detail you notice last.',
        body: 'The quiet parts do the work: a handle that sits flush, light where you need it, a shadow gap that keeps a wall calm. You may never name them. You feel them every day.',
        image: 'a close detail of a flush oak handle on a painted door, soft side light, shallow depth of field',
        video: 'a close pan across a painted door, flush handle, oak floor edge and a pool of warm light',
        question: 'Which small detail makes a room feel finished to you?', videoFirst: false
      },
      {
        key: 'decision', idea: 'Why this colour.',
        body: 'Palette comes after the plan. We choose a colour for how it feels in the room, at different times of day, next to the floor and the light. A sample book alone cannot tell you that.',
        image: 'a hand holding three warm neutral paint swatches against a plaster wall, natural light, oak floor behind',
        video: 'three paint swatches placed on a plaster wall one by one, then a wider shot of the room in warm evening light',
        question: 'Would you choose a warm or a cool neutral?', videoFirst: false
      },
      {
        key: 'result', idea: 'The room at the end of the day.',
        body: 'Evening light changes everything. Lamps on separate circuits, a warmer white, a chair that faces the window. Comfort is designed, not added at the end.',
        image: 'a finished bedroom at dusk, warm lamplight, linen bedding, oak bedside table, soft shadows',
        video: 'a slow push into a bedroom at dusk as two lamps warm up, ending on a made bed and a quiet corner chair',
        question: 'Do you prefer a bright room or a soft, low-lit one?', videoFirst: true
      },
      {
        key: 'invite', idea: 'The next room.',
        body: 'If you are planning a room, start with a conversation. Tell us the room, the problem and the rough timing. We will tell you which service fits before you commit to anything.',
        image: 'a bright studio desk with a floor plan, material samples and a pencil, no people, calm morning light',
        video: 'a hand unrolls a floor plan on a studio table, then places three material samples on top, slow and steady',
        question: 'What is the one thing you want to fix in your home?', videoFirst: false
      }
    ]
  },
  process: {
    label: 'Plan before palette',
    summary: 'Take people behind the scenes: brief, layout, palette, detail. Show that good design is a process, not a shopping list.',
    why: 'The website already says plan before palette. People want to know what they are paying for before they enquire.',
    page: '/about',
    keywords: ['process', 'behind', 'how', 'design', 'plan', 'brief', 'journey', 'briefing'],
    tags: ['#interiorprocess'],
    beats: [
      {
        key: 'listen', idea: 'It starts with listening.',
        body: 'Before a moodboard, we ask how you use the room. Where you sit in the morning. What you want to hide. What you want to see. The brief comes from those answers.',
        image: 'two cups on a table beside a notebook and a floor plan, warm studio light, no people',
        video: 'a notebook opened beside two cups, a pencil marks a plan, shot from above in soft light',
        question: 'What does your ideal Sunday morning at home look like?', videoFirst: false
      },
      {
        key: 'brief', idea: 'Plan before palette.',
        body: 'A clear brief saves money. It sets the rooms, the scope and the decisions before anyone buys a tile. We agree it with you in writing, then design against it.',
        image: 'a clean floor plan with room labels, a pencil, a scale rule and two material samples on a pale oak desk',
        video: 'a pencil draws a room outline on a floor plan, then a scale rule and samples are placed on top',
        question: 'Do you have a written brief for your project?', videoFirst: false
      },
      {
        key: 'plan', idea: 'The layout decides the room.',
        body: 'Most rooms improve before a single finish is chosen. A door in a different place. A wall removed. Storage that moves. Layout is where the big decisions live.',
        image: 'an architectural floor plan with furniture drawn in, a scale rule and a soft pencil, overhead, warm light',
        video: 'a camera moves over a floor plan while a hand slides a furniture template into place',
        question: 'Would you move a wall to make a room work?', videoFirst: false
      },
      {
        key: 'palette', idea: 'Then the materials.',
        body: 'We build a palette from the light in the room. Timber, stone, plaster, textile. Each sample is checked next to the others and in the room, not just on a screen.',
        image: 'a flat lay of oak, travertine, linen and plaster samples on a pale surface, soft daylight',
        video: 'material samples laid side by side in a row, then lifted one by one into daylight',
        question: 'Which material do you want to live with?', videoFirst: false
      },
      {
        key: 'invite', idea: 'Bring us the room.',
        body: 'You do not need a finished idea to start. Bring the room, the problem and a rough budget. We will tell you what is possible and which service fits.',
        image: 'a light-filled room with a chair, a floor plan on the floor and a material board leaning against the wall',
        video: 'a material board is placed against a wall in an empty room, then the camera pulls back to show the space',
        question: 'What is stopping you from starting?', videoFirst: false
      }
    ]
  },
  edesign: {
    label: 'One room, designed online',
    summary: 'Sell the online room service to people outside Nottingham. One room, a fixed fee and a clear set of deliverables.',
    why: 'The website publishes eDesign as a fixed-fee, UK-wide service. It is a clear, low-risk first offer for a new client.',
    page: '/edesign',
    keywords: ['online', 'edesign', 'e-design', 'remote', 'anywhere', 'room', 'budget', 'fixed fee'],
    tags: ['#edesign', '#onlinedesign'],
    beats: [
      {
        key: 'what', idea: 'A room designed online.',
        body: 'eDesign is a complete room design, delivered online. Layout, materials, visuals and a shopping list, so you can see the room before you buy anything.',
        image: 'a laptop on a pale desk showing a warm room visual, material samples beside it, soft daylight',
        video: 'a laptop screen shows a room visual, then a hand places a fabric sample next to the keyboard',
        question: 'Would you design a room online if the plan was clear?', videoFirst: false
      },
      {
        key: 'who', idea: 'For one room, anywhere.',
        body: 'It suits one room that needs a clear direction. A bedroom, a living room, a home office. You send the measurements and photos. We do the design work.',
        image: 'a small home office with a tidy desk, warm white walls, oak shelving and soft daylight',
        video: 'a phone photographs a corner of a room, then the same corner appears as a finished visual on a laptop',
        question: 'Which room in your home needs a plan?', videoFirst: false
      },
      {
        key: 'deliver', idea: 'What you receive.',
        body: 'You receive a layout, a material and colour palette, visuals and a shopping list with links. You can buy at your own pace, in your own time.',
        image: 'a printed room plan, a material board and a shopping list arranged on a pale table, overhead',
        video: 'pages of a design pack are turned one by one: plan, palette, visual, shopping list',
        question: 'Would a shopping list make a room easier to finish?', videoFirst: false
      },
      {
        key: 'how', idea: 'How it works.',
        body: 'You send photos, measurements and a short brief. We ask what is missing, then design. You review the first scheme and we refine it together.',
        image: 'a floor plan with measurements, a phone showing a room photo and a pencil on a pale desk',
        video: 'a measuring tape is pulled across a wall, then a photo is taken on a phone, then a plan is drawn',
        question: 'Do you have measurements for your room?', videoFirst: false
      },
      {
        key: 'invite', idea: 'Start with one room.',
        body: 'eDesign is fixed fee and works across the UK. If you are outside Nottingham, or you want to work at your own pace, it is the simplest way to start.',
        image: 'a calm bedroom scheme on a laptop with a linen sample and a cup, morning light',
        video: 'a laptop is opened to a bedroom visual, a linen sample is placed beside it, the camera settles',
        question: 'Is there a room you have been putting off?', videoFirst: false
      }
    ]
  },
  commercial: {
    label: 'Spaces for your business',
    summary: 'Speak to businesses: retail, hospitality, leisure and workplace. Show that the brand and the building work together.',
    why: 'The website has a commercial service and international projects. Commercial clients need a different argument from homeowners.',
    page: '/commercial',
    keywords: ['commercial', 'business', 'retail', 'hospitality', 'office', 'workplace', 'brand', 'shop', 'restaurant', 'cafe', 'café', 'developer'],
    tags: ['#commercialinteriors', '#retaildesign', '#hospitalitydesign'],
    beats: [
      {
        key: 'brand', idea: 'Your brand, in space.',
        body: 'A commercial interior has to say who you are before anyone speaks to your team. We translate the brand into layout, materials and detail, then make it work for the people inside it.',
        image: 'a considered retail interior with warm timber shelving, a stone counter and soft directional lighting, no people, no logos',
        video: 'a slow tracking shot through a retail space, past timber shelving and a stone counter, no people, no logos',
        question: 'Does your space look like your brand?', videoFirst: false
      },
      {
        key: 'customer', idea: 'Designed around the customer.',
        body: 'Retail, hospitality and leisure spaces are judged in seconds. The entrance, the first sightline, the place to pause. We design the route before the finishes.',
        image: 'a hospitality interior with a curved banquette, warm pendant lights and a clear route to the counter',
        video: 'a customer-eye walk from the entrance to the counter, showing the first sightline and the place to pause',
        question: 'What do your customers see first?', videoFirst: false
      },
      {
        key: 'operations', idea: 'It has to work on a Monday.',
        body: 'A beautiful space still has to open on time. Staff routes, storage, deliveries and cleaning are part of the design, not an afterthought.',
        image: 'a workplace interior with a discreet storage wall, durable floor and calm meeting area, natural light',
        video: 'a staff route from a back door to a service counter, with storage and prep space along the way',
        question: 'What has to work behind the scenes?', videoFirst: false
      },
      {
        key: 'delivery', idea: 'From brief to build.',
        body: 'We work with your architect, contractor and suppliers from the first plan. Drawings, finishes and site questions are handled in one place, so the build keeps moving.',
        image: 'a site table with drawings, a material sample and a hard hat, natural light, no people',
        video: 'drawings are unrolled on a site table, a sample is placed on top, then a hand marks a detail',
        question: 'Who is on your project team?', videoFirst: false
      },
      {
        key: 'invite', idea: 'Plan the next space.',
        body: 'If you are opening, moving or refreshing a commercial space, start with a conversation. Tell us the site, the opening date and the problem. We will tell you how we can help.',
        image: 'an empty commercial space with large windows, a floor plan on the floor and a material board, morning light',
        video: 'a camera pans across an empty retail space, then settles on a floor plan and material board on a table',
        question: 'What is changing for your business this year?', videoFirst: false
      }
    ]
  },
  ask: {
    label: 'Ask the studio',
    summary: 'Answer the questions clients ask before they enquire. Each post removes one reason to wait.',
    why: 'The studio hears the same questions before every project. Clear answers build trust and save time on the first call.',
    page: '/contact',
    keywords: ['question', 'ask', 'faq', 'cost', 'price', 'fee', 'timeline', 'how long', 'include'],
    tags: ['#interioradvice'],
    beats: [
      {
        key: 'cost', idea: 'What does it cost?',
        body: 'A full room design is priced per project, so the fee follows the scope. eDesign is a fixed fee per room. The first conversation is free, and we tell you which service fits before you commit.',
        image: 'a calm desk with a notebook, a pencil and a material sample, warm light, no text',
        video: 'a notebook page is turned to a simple list, a pencil underlines one line, close and steady',
        question: 'What would you like to know about fees?', videoFirst: false
      },
      {
        key: 'time', idea: 'How long does it take?',
        body: 'A single room and a whole home take different amounts of time. We agree the dates at the start, then work to them. You always know what happens next.',
        image: 'a calendar, a floor plan and a pencil on a pale desk, morning light',
        video: 'a hand marks a date in a calendar, then moves to a floor plan beside it',
        question: 'What is your ideal start date?', videoFirst: false
      },
      {
        key: 'scope', idea: 'What is included?',
        body: 'Scope is the list of rooms, drawings, finishes and site visits. We put it in writing before work starts, so there are no surprises in the fee or the timeline.',
        image: 'a printed scope list beside a floor plan and two material samples, overhead, soft light',
        video: 'a printed list is placed beside a plan, then a hand ticks the first line',
        question: 'Which rooms are in your project?', videoFirst: false
      },
      {
        key: 'remote', idea: 'Can you work remotely?',
        body: 'Yes. eDesign is built for it. You send photos and measurements, we design online, and you receive a plan, palette, visuals and a shopping list. It works across the UK.',
        image: 'a laptop with a room visual, a phone showing a photo of the same room, samples on a pale desk',
        video: 'a phone photo of a room is placed beside a laptop visual of the same room, then a sample is added',
        question: 'Where is your project?', videoFirst: false
      },
      {
        key: 'invite', idea: 'Ask the studio.',
        body: 'If a question is holding up your project, ask it. We answer the useful ones here, and we will tell you if we are not the right studio for the work.',
        image: 'a studio desk with a notebook open to a question, a pencil and a cup, soft morning light',
        video: 'a question is written in a notebook, then the camera lifts to a calm studio desk',
        question: 'What would you like to ask?', videoFirst: false
      }
    ]
  },
  suitability: {
    label: 'Find the right service',
    summary: 'Help people choose the right service before they contact the studio. Low pressure, useful and local.',
    why: 'The website has a six-question test with no email needed. It is an honest, useful next step for a hesitant enquiry.',
    page: '/suitability',
    keywords: ['service', 'suitability', 'which', 'start', 'enquiry', 'consultation', 'fit', 'where'],
    tags: ['#interiordesigner'],
    beats: [
      {
        key: 'which', idea: 'Which service fits?',
        body: 'Not every project needs the same service. A single room, a whole home, a commercial space or an online design each need a different level of support. The right answer saves time and money.',
        image: 'three material boards side by side on a pale table, each with a different palette, overhead',
        video: 'three material boards are placed side by side, then the camera moves across each palette',
        question: 'Is your project one room, a whole home, or a commercial space?', videoFirst: false
      },
      {
        key: 'residential', idea: 'For homes.',
        body: 'Residential design covers one room, an extension or a whole house. We start with how you live, agree the brief, then design the layout, finishes and details.',
        image: 'a warm living room with a linen sofa, oak shelving and soft daylight, no people',
        video: 'a slow pan across a finished living room, from the window to the seating and shelving',
        question: 'What kind of home project are you planning?', videoFirst: false
      },
      {
        key: 'edesign', idea: 'For one room, online.',
        body: 'If you want a clear plan for one room and you are happy to buy at your own pace, eDesign fits. It is fixed fee, online and works across the UK.',
        image: 'a laptop showing a bedroom visual, with a linen sample and a floor plan beside it',
        video: 'a laptop is opened to a room visual, then a floor plan is placed beside it',
        question: 'Would you rather work online or in person?', videoFirst: false
      },
      {
        key: 'commercial', idea: 'For business spaces.',
        body: 'Commercial design covers retail, hospitality, leisure and workplace. We design for the brand, the customer and the team who run the space every day.',
        image: 'a retail interior with warm timber, stone and soft lighting, no people, no logos',
        video: 'a tracking shot through a commercial interior, past a counter and a seating area, no people',
        question: 'Is the space for a business?', videoFirst: false
      },
      {
        key: 'invite', idea: 'Six questions, no email.',
        body: 'The studio suitability test asks six short questions. You see the answer without giving an email. It is the quickest way to find the right next step.',
        image: 'a phone showing a simple quiz screen on a pale desk beside a pencil and a material sample',
        video: 'a thumb answers a question on a phone, then the result screen appears, close and steady',
        question: 'Would you try six questions before you enquire?', videoFirst: false
      }
    ]
  }
} as const;

export type CampaignAngleId = keyof typeof campaignAngles;
export const isCampaignAngle = (value: string): value is CampaignAngleId => Object.hasOwn(campaignAngles, value);
export const campaignAngleList = Object.keys(campaignAngles) as CampaignAngleId[];

export interface SocialPlanStream {
  id: SocialStreamId;
  label: string;
  role: string;
  reason: string;
  cadence: string;
  posts: number;
}

export interface SocialPlanPost {
  id: string;
  channel: SocialStreamId;
  date: string;
  format: PostFormat;
  formatLabel: string;
  beat: string;
  idea: string;
  caption: string;
  firstComment: string;
  hashtags: string;
  imagePrompt: string;
  videoPrompt: string;
  altText: string;
  assetNote: string;
}

export interface SocialPlan {
  title: string;
  goal: string;
  audience: string;
  angle: CampaignAngleId;
  angleLabel: string;
  summary: string;
  startsOn: string;
  endsOn: string;
  weeks: number;
  postCount: number;
  autoAngle: boolean;
  autoChannels: boolean;
  streams: SocialPlanStream[];
  ideas: { id: CampaignAngleId; label: string; why: string }[];
  posts: SocialPlanPost[];
  measures: string[];
  facts: string[];
  sitePages: { path: string; title: string }[];
  siteRead: boolean;
  notes: string;
}

export interface SocialPlanRequest {
  goal: string;
  audience: string;
  notes: string;
  channels: SocialStreamId[];
  angle: CampaignAngleId | null;
  startOn: string;
  weeks: number;
  projects: string[];
  site: SiteSnapshot | null;
}

const commercialText = /commercial|business|retail|hospitality|workplace|office|shop|restaurant|cafe|café|developer|brand/;

const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const limit = (value: string, size: number) => value.trim().slice(0, size);

/** Rank the campaign shapes for this goal. The first one is the suggestion. */
export function rankCampaignAngles(request: Pick<SocialPlanRequest, 'goal' | 'audience' | 'notes' | 'projects' | 'site'>): CampaignAngleId[] {
  const text = `${request.goal} ${request.audience} ${request.notes}`.toLowerCase();
  const order = ['commercial', 'edesign', 'selected_work', 'process', 'ask', 'suitability'] as const;
  return order.map((id, index) => {
    let score = campaignAngles[id].keywords.reduce((total, word) => total + (text.includes(word) ? 3 : 0), 0);
    if (siteHasPage(request.site, campaignAngles[id].page)) score += 2;
    if (id === 'selected_work' && request.projects.length) score += 1;
    return { id, score, index };
  }).sort((a, b) => b.score - a.score || a.index - b.index).map((row) => row.id);
}

/** Three streams for a visual studio. A commercial goal adds LinkedIn. */
export function recommendChannels(goal: string, angle: CampaignAngleId): SocialStreamId[] {
  if (angle === 'commercial' || commercialText.test(goal.toLowerCase())) {
    return ['linkedin', 'instagram', 'facebook'];
  }
  if (angle === 'edesign' || /online|edesign|e-design|remote|anywhere/.test(goal.toLowerCase())) {
    return ['instagram', 'pinterest', 'facebook'];
  }
  return ['instagram', 'pinterest', 'facebook'];
}

function streamReason(channel: SocialStreamId, angle: CampaignAngleId, goal: string, auto: boolean) {
  const role = socialStreams[channel].role;
  if (!auto) return `You chose this stream. ${role}`;
  if (channel === 'linkedin' && (angle === 'commercial' || commercialText.test(goal.toLowerCase()))) {
    return 'Your goal is about business space, and commercial clients look here.';
  }
  if (channel === 'pinterest' && (angle === 'edesign' || angle === 'suitability')) {
    return 'People search and save room ideas here for months, which suits a single-room or online service.';
  }
  if (channel === 'facebook') {
    return 'Local homeowners and existing contacts follow the studio here. It suits invitations and the suitability test.';
  }
  return role;
}

function audienceFor(angle: CampaignAngleId, request: SocialPlanRequest, location: string | null) {
  if (request.audience.trim()) return limit(request.audience, 200);
  if (angle === 'commercial') {
    return 'Business owners, developers and teams planning a retail, hospitality, leisure or workplace space.';
  }
  if (angle === 'edesign') {
    return 'Homeowners across the UK who want one room designed online, at their own pace.';
  }
  if (angle === 'suitability') {
    return 'Homeowners and business owners who are not sure which service fits their project.';
  }
  if (angle === 'ask') {
    return 'People planning a project who have a question before they enquire.';
  }
  if (angle === 'process') {
    return 'Homeowners who want to understand how an interior design project works before they commit.';
  }
  return location
    ? `Homeowners in ${location} and across the UK planning a room or a whole home.`
    : 'Homeowners planning a room or a whole home.';
}

function closingFor(channel: SocialStreamId, angle: CampaignAngleId, location: string | null) {
  if (channel === 'instagram') return 'Save this for your next project, or send it to someone planning a room.';
  if (channel === 'pinterest') return 'Save this pin for your project. The studio is at own-id.co.uk.';
  if (channel === 'facebook') {
    return location
      ? `If you are planning a room in ${location} or across the UK, message the studio.`
      : 'If you are planning a room, message the studio. The first conversation is free.';
  }
  if (channel === 'linkedin') {
    return angle === 'commercial'
      ? 'If your next space needs a plan, message John Neal. The studio works across the UK.'
      : 'Follow the studio for more notes on how rooms come together.';
  }
  return 'Follow for more rooms. Full projects at own-id.co.uk.';
}

function serviceLink(angle: CampaignAngleId) {
  if (angle === 'selected_work') return 'https://www.own-id.co.uk/work';
  if (angle === 'process') return 'https://www.own-id.co.uk/about';
  if (angle === 'edesign') return 'https://www.own-id.co.uk/edesign';
  if (angle === 'commercial') return 'https://www.own-id.co.uk/commercial';
  if (angle === 'ask') return 'https://www.own-id.co.uk/contact';
  return 'https://www.own-id.co.uk/suitability';
}

function firstCommentFor(channel: SocialStreamId, angle: CampaignAngleId) {
  if (angle === 'ask') {
    return channel === 'linkedin'
      ? 'Send a question in the comments. The useful ones become the next post.'
      : 'Ask your question in the comments. We answer the ones that help other people too.';
  }
  const link = serviceLink(angle);
  if (channel === 'linkedin') return `More on the service: ${link}`;
  return `See the full detail: ${link}`;
}

function hashtagsFor(channel: SocialStreamId, angle: CampaignAngleId) {
  const base: Record<SocialStreamId, string[]> = {
    instagram: ['#interiordesign', '#interiors', '#interiordesigner', '#nottingham', '#homerenovation', '#ukinteriors'],
    pinterest: ['#interiordesign', '#interiorinspiration', '#roomdesign', '#homedecor', '#nottingham'],
    facebook: ['#interiordesign', '#nottingham', '#homerenovation'],
    linkedin: [],
    tiktok: ['#interiordesign', '#interiordesigner', '#housetour', '#ukinteriors']
  };
  return [...new Set([...base[channel], ...campaignAngles[angle].tags])].slice(0, 9);
}

function aspectFor(channel: SocialStreamId) {
  if (channel === 'pinterest') return '2:3 vertical';
  if (channel === 'tiktok') return '9:16 vertical';
  if (channel === 'linkedin') return '1:1 square';
  if (channel === 'instagram') return '4:5 vertical';
  return '4:5 vertical';
}

function formatFor(channel: SocialStreamId, video: boolean, index: number): PostFormat {
  const formats = socialStreams[channel].formats[video ? 'video' : 'image'] as readonly PostFormat[];
  return formats[index % formats.length]!;
}

function assetNote(projects: string[], index: number) {
  const project = projects.length ? projects[index % projects.length]! : null;
  const first = project
    ? `Use a real photo of ${project} if the client is happy to share it.`
    : 'Use a real photo from your project archive if you have one.';
  return `${first} If not, make the image from the prompt and check it matches the room you describe.`;
}

/** Build the campaign. Every post carries prompts, caption and comment copy. */
export function buildSocialPlan(request: SocialPlanRequest): SocialPlan {
  const goal = limit(request.goal, 300);
  const notes = limit(request.notes, 500);
  const weeks = Math.min(6, Math.max(2, Math.trunc(request.weeks) || 4));
  const ranking = rankCampaignAngles({ ...request, goal, notes });
  const angleId = request.angle ?? ranking[0]!;
  const angle = campaignAngles[angleId];
  const autoAngle = request.angle === null;

  const cleanedChannels = [...new Set(request.channels.filter(isSocialStream))].slice(0, 3);
  const autoChannels = cleanedChannels.length === 0;
  const channels = autoChannels ? recommendChannels(goal, angleId) : cleanedChannels;

  const startOn = /^\d{4}-\d{2}-\d{2}$/.test(request.startOn) ? request.startOn : new Date().toISOString().slice(0, 10);
  const endsOn = shiftDate(startOn, weeks * 7 - 1);
  const location = siteLocation(request.site);
  const price = sitePrice(request.site);
  const siteProjects = siteProjectNames(request.site);
  const projects = [...new Set([...request.projects, ...siteProjects])].slice(0, 6);
  const audience = audienceFor(angleId, { ...request, goal, notes }, location);
  const offsets = [1, 3, 5, 2, 4, 6];

  const posts: SocialPlanPost[] = [];
  let index = 0;
  for (let week = 0; week < weeks; week += 1) {
    channels.forEach((channel, streamIndex) => {
      const beat = angle.beats[(week + streamIndex) % angle.beats.length]!;
      const date = shiftDate(startOn, week * 7 + offsets[streamIndex % offsets.length]!);
      const video = beat.videoFirst || (week + streamIndex) % 3 === 1;
      const format = formatFor(channel, video, index);
      const aspect = aspectFor(channel);
      const hashtags = hashtagsFor(channel, angleId).join(' ');
      const priceLine = price && angleId === 'edesign' && beat.key === 'invite'
        ? ` eDesign starts ${price.label}.` : '';
      const caption = [`${beat.body}${priceLine}`, beat.question, closingFor(channel, angleId, location)].join('\n\n');
      posts.push({
        id: `w${week + 1}-${channel}`,
        channel,
        date,
        format,
        formatLabel: postFormats[format],
        beat: beat.key,
        idea: beat.idea,
        caption,
        firstComment: firstCommentFor(channel, angleId),
        hashtags,
        imagePrompt: `${cap(beat.image)}. Editorial interior photograph for an understated British interior design studio. Warm natural light, real materials, soft shadows, calm palette, true to life. 35mm lens at eye level. ${aspect}. No people, no text, no logos, no watermark.`,
        videoPrompt: `${cap(beat.video)}. Six seconds, ${aspect}. Slow steady camera, one movement. Warm natural grade, realistic interiors. No people, no on-screen text, no logos.`,
        altText: `${cap(beat.image)}.`,
        assetNote: assetNote(projects, index)
      });
      index += 1;
    });
  }

  const facts: string[] = [];
  if (request.site && request.site.pages.length) {
    facts.push(`Website read: ${request.site.pages.length} public pages on ${longDate(request.site.fetchedAt)}.`);
    for (const page of request.site.pages.slice(0, 6)) {
      facts.push(`${page.path === '/' ? 'Home' : page.path}: ${page.title || page.description || 'No title'}`);
    }
  } else {
    facts.push('The own website could not be read. The plan uses the studio profile and your note.');
  }
  facts.push(price
    ? `Website price: eDesign ${price.label}.`
    : 'No eDesign price was found on the website. Check the price before you post it.');
  if (location) facts.push(`Studio base on the website: ${location}.`);
  if (siteProjects.length) facts.push(`Projects on the website: ${siteProjects.join(', ')}.`);
  if (notes) facts.push(`Your note: ${notes}`);

  return {
    title: angle.label,
    goal,
    audience,
    angle: angleId,
    angleLabel: angle.label,
    summary: angle.summary,
    startsOn: startOn,
    endsOn,
    weeks,
    postCount: posts.length,
    autoAngle,
    autoChannels,
    streams: channels.map((channel) => ({
      id: channel,
      label: socialStreams[channel].label,
      role: socialStreams[channel].role,
      reason: streamReason(channel, angleId, goal, autoChannels),
      cadence: `One post each week for ${weeks} weeks`,
      posts: weeks
    })),
    ideas: ranking.filter((id) => id !== angleId).slice(0, 3)
      .map((id) => ({ id, label: campaignAngles[id].label, why: campaignAngles[id].why })),
    posts,
    measures: [
      'Add a campaign in Growth with this name, then link every new lead to it. The plan only counts work you record.',
      'Check the plan at the end of each week. Keep the posts that brought a real enquiry. Change the ones that did not.',
      'After four weeks, compare linked leads and won work on the Growth page. Likes and reach are not recorded here.',
      'This plan stays in the archive. Open it when you want to repeat a post or build the next campaign.'
    ],
    facts: facts.slice(0, 10),
    sitePages: request.site?.pages.map((page) => ({ path: page.path, title: page.title })) ?? [],
    siteRead: Boolean(request.site && request.site.pages.length),
    notes
  };
}

const dayMonth = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London'
});
const fullDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London'
});

export function planDate(value: string) {
  return dayMonth.format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
}

export function longDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? fullDay.format(date) : 'today';
}
