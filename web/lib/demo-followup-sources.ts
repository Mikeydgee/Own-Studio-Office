import { shiftDate } from './growth.ts';
import type { FollowupSources } from './followup-plan.ts';

/**
 * Preview records for the automatic rules. The first project is six weeks past
 * finish, so its check-in is due today. The second is recent, so its check-in
 * waits in Upcoming. The enquiries cover a fresh message, a brief, a quote and
 * the two closed outcomes that must not make a follow-up. The quote was sent
 * six days ago but its status moved two days ago, so the five-day nudge must
 * count from the quote date and appear today.
 */
export function demoFollowupSources(today: string): FollowupSources {
  return {
    projects: [
      {
        id: '70000000-0000-4000-8000-000000000001',
        title: 'Snug and study',
        client_name: 'Grace Sample',
        location: 'Highbury',
        completed_on: shiftDate(today, -42)
      },
      {
        id: '70000000-0000-4000-8000-000000000002',
        title: 'Hallway refresh',
        client_name: 'Hannah Sample',
        location: 'West Bridgford',
        completed_on: shiftDate(today, -10)
      }
    ],
    enquiries: [
      {
        id: '80000000-0000-4000-8000-000000000001',
        contact_name: 'Nina Sample',
        email: 'nina@example.com',
        enquiry_type: 'Residential',
        brief: 'We would like to open up the kitchen and dining room, and add a quiet desk area by the window.',
        received_at: `${today}T09:10:00Z`
      },
      {
        id: '80000000-0000-4000-8000-000000000002',
        contact_name: 'Ben Sample',
        email: 'ben@example.com',
        enquiry_type: 'Residential',
        brief: 'A full sitting room refresh with new joinery and lighting.',
        received_at: shiftDate(today, -4)
      },
      {
        id: '80000000-0000-4000-8000-000000000003',
        contact_name: 'Chloe Sample',
        email: 'chloe@example.com',
        enquiry_type: 'Commercial',
        brief: 'A small studio fit-out with a meeting area and a soft seating corner.',
        received_at: shiftDate(today, -7)
      },
      {
        id: '80000000-0000-4000-8000-000000000004',
        contact_name: 'Will Sample',
        enquiry_type: 'Residential',
        brief: 'A bedroom and ensuite refresh.',
        received_at: shiftDate(today, -20)
      },
      {
        id: '80000000-0000-4000-8000-000000000005',
        contact_name: 'Lisa Sample',
        enquiry_type: 'Residential',
        brief: 'A dining room update for a rented flat.',
        received_at: shiftDate(today, -20)
      }
    ],
    pipeline: [
      {
        enquiry_id: '80000000-0000-4000-8000-000000000002',
        status: 'brief_sent',
        status_changed_at: `${shiftDate(today, -4)}T11:00:00Z`
      },
      {
        enquiry_id: '80000000-0000-4000-8000-000000000003',
        status: 'quoted',
        status_changed_at: `${shiftDate(today, -2)}T11:00:00Z`,
        quote_pence: 2_400_000,
        quote_sent_on: shiftDate(today, -6)
      },
      {
        enquiry_id: '80000000-0000-4000-8000-000000000004',
        status: 'won',
        status_changed_at: `${shiftDate(today, -8)}T11:00:00Z`
      },
      {
        enquiry_id: '80000000-0000-4000-8000-000000000005',
        status: 'lost',
        status_changed_at: `${shiftDate(today, -8)}T11:00:00Z`
      }
    ]
  };
}
