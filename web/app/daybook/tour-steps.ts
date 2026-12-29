/**
 * Steps for the first-login tour of Studio Desk, in display order.
 * Pure data so the tour and its tests can share the same wording.
 */

export type TourStepKey = 'welcome' | 'today' | 'work' | 'projects' | 'clients' | 'money' | 'studio';

export interface TourStep {
  key: TourStepKey;
  title: string;
  body: string[];
  /** Shown on a phone, where the area sits in the More menu. */
  mobileNote?: string;
}

export function tourSteps(owner: boolean): TourStep[] {
  return [
    {
      key: 'welcome',
      title: 'Welcome to Studio Desk',
      body: [
        'This is the private workspace for Own. Interior Design. Here is a short tour of the main areas and how to use them.',
        'Skip it now if you like. You can open it again later with Take the tour.'
      ]
    },
    {
      key: 'today',
      title: 'Today',
      body: [
        'Today shows what needs you now: decisions to make, tasks in the studio, and what comes next today and this week.',
        owner
          ? 'Open the weekly brief and Approvals from the links on the page.'
          : 'It shows the work that needs you and what comes next.'
      ]
    },
    {
      key: 'work',
      title: 'Work',
      body: [
        'Work is the studio queue. It holds decisions, drafts and tasks for the whole team.',
        'Open Office to see who works on what today, and Handoffs to follow work between people.'
      ]
    },
    {
      key: 'projects',
      title: 'Projects',
      body: [
        'Projects lists every project with its stage, key dates and team.',
        'Open a project to see its details, decisions and photo. Use New project to add a job.'
      ]
    },
    {
      key: 'clients',
      title: 'Clients',
      body: owner
        ? [
            'Clients holds a timeline for every client, plus enquiries from the website, questions, follow-ups and bookings.',
            'Open a client to see all contact and project history in one place.'
          ]
        : [
            'Clients holds enquiries from the website and bookings.',
            'Open Enquiries to read new requests, or Bookings to see visits and calls.'
          ]
    },
    {
      key: 'money',
      title: 'Money',
      body: owner
        ? [
            'Money shows income, expenses, margins and the forecast.',
            'It also holds Procurement for products and orders, and Growth for the sales pipeline and marketing.'
          ]
        : ['Money shows your expenses. It also holds Procurement for products and orders.'],
      mobileNote: 'On a phone, Money is in the More menu.'
    },
    {
      key: 'studio',
      title: 'Studio',
      body: [
        owner
          ? 'Studio holds the systems behind the studio: templates, knowledge, your team, integrations and security. Open Studio overview to see every tool in one place.'
          : 'Studio holds the systems behind the studio: templates, knowledge, integrations and security. Open Studio overview to see every tool in one place.',
        owner
          ? 'Open Search, or Ask Robin, with Control K or Command K to find records fast. You can open this tour again at any time with Take the tour.'
          : 'Open Search with Control K or Command K to find records fast. You can open this tour again at any time with Take the tour.'
      ],
      mobileNote: 'On a phone, Studio is in the More menu.'
    }
  ];
}
