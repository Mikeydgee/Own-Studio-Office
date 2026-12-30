# own. Studio Desk emails
Review 01 • 13 December 2026 • Approved

## For John and the studio

Use the PDF or open the standalone gallery in a browser. Search by number or purpose. The gallery can copy example text. Replace all illustrative information before use. Record decisions in Approval.csv. No email has been sent.

01–27 match the earlier PDF collection by number and key. Each expects the completed customer or supplier PDF, supplied separately. Check recipient, project, reference, issue, currency, due date and file contents together. For 16, confirm the drawings are accessible at the location described. For 23, confirm the real invoice contains the correct payment details. Never send blank masters or proofs.

28–33 cover invitations, verification, onboarding, password reset, sign-in codes and email changes. 34–40 cover security events and role changes. 41–48 cover shared files, reviews, decisions, messages, appointments, tasks and reminders. These are proposed events. Enable only those supported by Desk.

## For implementation

Each catalogue.json record gives the subject, preview, required string fields, action label where relevant and PDF filename where applicable. The matching files in templates use double braces. Use HTML escaping for fields in HTML, including attributes, and literal substitutions for text. The templates use the Drafting Room design of the live Desk email: a warm paper sheet on a parchment canvas, clay accents, and a dark-mode style block that stops the light logo and shows the dark logo instead. Inline both supplied lockups as related MIME images with the matching content IDs (`own-light-logo` and `own-dark-logo`). The optional Python 3.10+ standard-library renderer handles these steps. Georgia and Arial are intentional email fallbacks. The design works without remote fonts or tracking pixels.

Run this local example from the extracted folder to inspect a draft. It has no delivery function.

```python
import json
from pathlib import Path
from render import compose
values = json.loads(Path("examples/password_reset.json").read_text())
message = compose("password_reset", values, "alex@example.invalid",
                  "studio@example.invalid", allowed_hosts={"example.invalid"})
Path("preview.eml").write_bytes(message.as_bytes())
```

The examples use reserved demo domains and a dummy code. Keep them outside live delivery. For documents, supply pdf as the bytes of the final PDF. The composer checks for a PDF header and assigns the catalogue filename. Desk must check ownership, version and approval separately. Use a monitored sender for replies. For variable fields, follow the grammar and date formats in examples, including time zones. The reference implementation expects a six-digit string for the sign-in code.

Use actual account events and the authentication service’s action URL, expiry and verification code. Configure exact trusted HTTPS hosts for action links. Do not store live codes or reset URLs in the template catalogue, approval records or analytics. Route email-change notices to the previous address and confirmation requests to the proposed one. Send a payment reminder only after reconciling the current balance. Confirm permissions before sharing files or tasks.

Before release, approve wording, contact details, supported events and the sender identity. Send internal tests through the selected provider to Gmail, Apple Mail and Outlook. Check dark mode, blocked images, mobile wrapping, plain text, replies, attachment names, links and expiry handling. Record approval before activating any trigger.
