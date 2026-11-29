import type { TicketTheme } from "@churn/shared/domain";

/**
 * Committed template and paraphrase banks. No model call ever writes ticket text.
 *
 * Slots: {contact} first name, {company} account name, {report} a report or dataset name,
 * {code} an export error code, {rival} a fictional competitor, {n} a small count, {area} a product
 * area, {month} a month word.
 * `keyword` entries carry the words a keyword tagger and full-text search look for;
 * `keywordless` entries describe the same situation in other words (they favour vector search).
 * `error_code` entries (export bug only) carry an exact code that only full-text search pins down.
 * A test asserts that the keywordless entries stay invisible to the model-side tagger.
 */
export interface Template {
  subject: string;
  body: string;
}

export type ThemedPhrasing = "keyword" | "keywordless" | "error_code";

export const SLOTS = {
  contact: ["Dana", "Priya", "Marcus", "Elena", "Tomas", "Aiko", "Noor", "Gabriel", "Ines", "Owen"],
  report: [
    "monthly revenue report",
    "customer usage table",
    "renewals pipeline sheet",
    "seat allocation list",
    "quarterly board pack",
    "invoice history",
    "activity log",
  ],
  code: ["EXP-4012", "EXP-4013", "EXP-4090", "ERR-5021", "ERR-5107", "E-1177", "EXP-2209"],
  rival: ["Tarnova", "Zorblax", "Ostrel Labs", "Quillmark", "Brindlewick", "Fernwick Cloud"],
  area: ["dashboards", "workspace settings", "the scheduler", "team permissions", "the mobile app"],
  month: ["January", "March", "May", "June", "August", "October"],
} as const;

export const THEMED_BANK: Record<
  Exclude<TicketTheme, "neutral">,
  Record<ThemedPhrasing, readonly Template[]>
> = {
  export_bug: {
    error_code: [
      {
        subject: "Export fails with {code}",
        body: "Every time we export the {report} the job stops and shows {code}. I have retried {n} times since yesterday. Finance needs this file before {month} close, please advise.",
      },
      {
        subject: "{code} on every CSV export",
        body: "Hi, our scheduled export of the {report} now ends with error {code} and an empty download. It worked last week. Can someone look at what {code} means?",
      },
      {
        subject: "Error {code} when exporting",
        body: "{contact} here. We hit {code} whenever we try to export more than a few thousand rows from {area}. Smaller exports go through. Reference {code} if you need to find it in your logs.",
      },
      {
        subject: "Export stuck then {code}",
        body: "The export progress bar sits at 90% for ten minutes and then reports {code}. We have tried two different browsers. This blocks our weekly review of the {report}.",
      },
    ],
    keyword: [
      {
        subject: "CSV export keeps failing",
        body: "Our CSV export of the {report} fails every time with a generic error message. We have retried {n} times and the problem started after the last release. Please escalate.",
      },
      {
        subject: "Data export is broken",
        body: "The data export from {area} has been broken for days. We click export, wait, and get nothing. Our team depends on the {report} each week.",
      },
      {
        subject: "Report export timeout",
        body: "Exporting the {report} ends in a timeout after a few minutes. Smaller date ranges work but we need the full year. This is the third time this quarter.",
      },
      {
        subject: "Export returns an empty file",
        body: "{contact} from our ops team here. The export finishes without an error but the file is empty. We tried xlsx and csv. Export has become unreliable for us.",
      },
    ],
    keywordless: [
      {
        subject: "Downloaded file is blank again",
        body: "We press the download button on the {report}, the spinner runs for a while, and what lands on our laptops is a file with only the header row. Happened {n} times this week.",
      },
      {
        subject: "Can't get our numbers out of the tool",
        body: "{contact} here. Our finance team can no longer pull the {report} out of {area} into a spreadsheet. It used to take seconds and now it just hangs. We are doing it by hand which is not sustainable.",
      },
      {
        subject: "Spreadsheet from the analytics page cuts off",
        body: "The spreadsheet we get from the analytics page stops after roughly a thousand lines even though we have far more. Nobody on our side changed anything.",
      },
      {
        subject: "Weekly file never arrives",
        body: "The weekly file with our {report} that arrives by email stopped coming {n} weeks ago. When we try to trigger it manually the page just spins. Our leadership review relies on it.",
      },
    ],
  },
  pricing_objection: {
    error_code: [],
    keyword: [
      {
        subject: "Pricing too high for our size",
        body: "We are reviewing our tooling budget for {month} and your pricing no longer fits a team of our size. Is there a discount for annual prepay or a smaller plan?",
      },
      {
        subject: "Renewal quote is a big jump",
        body: "{contact} here. The renewal quote came in much higher than last year and finance says it is too costly for what we use. We need to talk before the deadline.",
      },
      {
        subject: "Can we get a discount?",
        body: "Our budget was cut this quarter and the current price per seat is hard to justify. Please send options for a lower tier or a discount on the current plan.",
      },
      {
        subject: "Expensive compared to value",
        body: "Honestly the product feels expensive for how little of {area} we actually use. Leadership asked me to look at cost reduction across all vendors.",
      },
    ],
    keywordless: [
      {
        subject: "Question about our bill before we renew",
        body: "{contact} from finance. The amount on our latest invoice is noticeably above what we planned and my boss wants to understand why before signing for another year. Can we get a call this week?",
      },
      {
        subject: "Need to justify what we pay each month",
        body: "I have to defend this line item in our review and I cannot show enough return from what we are being charged. Is there any way to make the numbers work for a company our size?",
      },
      {
        subject: "Too many seats for what we use",
        body: "We pay for far more seats than people who log in. Management is asking me to cut the spend on tools nobody opens. What can you offer on the next invoice?",
      },
      {
        subject: "Contract terms ahead of renewal",
        body: "Our procurement team wants lighter terms and a lower monthly total before the contract rolls over in {month}. They said the current number is hard to approve.",
      },
    ],
  },
  competitor_mention: {
    error_code: [],
    keyword: [
      {
        subject: "Evaluating alternatives",
        body: "Heads up that we are evaluating alternatives for next year, including {rival}. Please share what is on your roadmap for {area} so I can compare fairly.",
      },
      {
        subject: "Competitor offers this out of the box",
        body: "A competitor, {rival}, demoed a feature last week that we have asked you for since spring. We would prefer to stay but we need a plan from you soon.",
      },
      {
        subject: "Switching to {rival}?",
        body: "{contact} here. Our leadership is considering switching to {rival} and asked me to list what we would lose. Can we get a call about moving our data either way?",
      },
      {
        subject: "RFP for a new vendor",
        body: "We have started an RFP for this category and your product is one of {n} on the list. Please send a feature comparison against {rival} by the end of the month.",
      },
    ],
    keywordless: [
      {
        subject: "Saw something interesting at a conference",
        body: "A peer from another company showed me {rival} at a conference and a few things looked more polished than what we have. I would like to hear why we should stay put.",
      },
      {
        subject: "Our CEO asked how you stack up",
        body: "{contact} here. Our CEO keeps asking how your product compares with {rival} on {area} and I did not have a good answer. Can your team help me prepare one?",
      },
      {
        subject: "Trial of another tool starting next week",
        body: "Just so you know, a few of us will be trying {rival} for a month alongside yours. If it covers {area} better we may move our workflows over.",
      },
      {
        subject: "Looking at what else is out there",
        body: "We are taking a fresh look at the market this quarter. No decision yet, but {rival} came up in two internal meetings and I wanted you to hear it from me.",
      },
    ],
  },
  champion_departure: {
    error_code: [],
    keyword: [
      {
        subject: "Our admin left the company",
        body: "Our main admin, the person who set up {area} for us, left the company on Friday. I am the new admin and I have no handover notes. Can you help me get oriented?",
      },
      {
        subject: "Last day of our product owner",
        body: "Today is the last day of the colleague who championed your tool here. I am picking up her work and need admin access to {area} transferred to me.",
      },
      {
        subject: "New admin on our account",
        body: "{contact} here, I am the new admin for {company}. The previous admin is no longer with us and nobody else knows how {area} is configured.",
      },
      {
        subject: "Handover of account ownership",
        body: "Please update the account owner and billing contact. Our champion is leaving the company at the end of {month} and we need a clean handover of {area}.",
      },
    ],
    keywordless: [
      {
        subject: "Taking over this tool from a colleague",
        body: "{contact} here. I inherited this tool when my teammate moved on to another job and I honestly do not know how {area} is set up or why we pay for it. Where do I start?",
      },
      {
        subject: "Who is the owner of our workspace now?",
        body: "The person who always dealt with you is gone and the rest of us only use the basics. Could you tell us who is listed as owner and what else was configured for {area}?",
      },
      {
        subject: "Lost our main contact, need a walkthrough",
        body: "Our usual point of contact for this product recently moved to a different role outside the team. I have a lot of questions about {area} and the {report}.",
      },
      {
        subject: "No one here knows the setup",
        body: "Several people on our side changed jobs this quarter, including whoever pushed for adopting this. I need a short walkthrough of {area} to decide what we keep using.",
      },
    ],
  },
};

/** Opening and closing lines. Themed content stays in the bodies above, so no theme keywords here. */
export const OPENERS = [
  "",
  "Hello team, ",
  "Hi, ",
  "Good morning, ",
  "Quick note from our side. ",
  "Following up on a conversation from last week. ",
];
export const CLOSERS = [
  "",
  " Thanks in advance.",
  " Let me know what you need from us.",
  " Happy to jump on a call.",
  " This is time sensitive for us.",
  " Appreciate the help.",
];

export const NEUTRAL_BANK: readonly Template[] = [
  {
    subject: "How do I reset the password for a teammate?",
    body: "One of our users forgot their password and the reset email is not arriving. Where can I trigger a reset from the admin screen?",
  },
  {
    subject: "SSO setup question",
    body: "We want to enable single sign-on with our identity provider. Which fields from {area} do you need from us, and is a test login available?",
  },
  {
    subject: "Feature request: dark mode for dashboards",
    body: "Several of us work late and would love a dark theme for {area}. Is this on the roadmap?",
  },
  {
    subject: "How to schedule an export of the usage dashboard",
    body: "{contact} here. I would like a weekly scheduled export of the usage dashboard to a shared folder. Is that possible and how do I set it up?",
  },
  {
    subject: "Update our invoice address",
    body: "Please change the billing address on our invoices to our new office. The legal entity name stays the same.",
  },
  {
    subject: "Chat integration notifications",
    body: "The chat integration posts every alert into one channel. Can we route alerts per team from {area}?",
  },
  {
    subject: "Question about data retention",
    body: "How long do you keep our activity data and can we configure it? Our security team is filling out a questionnaire.",
  },
  {
    subject: "Add {n} more seats",
    body: "We hired a few people and need {n} more seats starting next week. Please confirm the steps and when they will be active.",
  },
  {
    subject: "Mobile app login loop",
    body: "On the mobile app, after entering my code I get sent back to the sign-in screen. I use a phone with the latest app version.",
  },
  {
    subject: "Thank you for the quick fix",
    body: "Just wanted to say thanks, the issue with {area} is resolved and the team was great. Closing this on our side.",
  },
  {
    subject: "Where can I find API documentation?",
    body: "Our developers want to pull usage numbers into an internal tool. Is there public API documentation and a sandbox key?",
  },
  {
    subject: "Time zone shows wrong on the scheduler",
    body: "The scheduler shows times in UTC although our workspace is set to Pacific time. Is there a per-user setting?",
  },
  {
    subject: "Training session for new hires",
    body: "We have {n} new hires starting in {month}. Do you offer a live walkthrough of {area} for a small group?",
  },
  {
    subject: "Role permissions for contractors",
    body: "I need a read-only role for external contractors that cannot see billing. How do I configure that in {area}?",
  },
];

/** Probability that an account without a theme flag still opens one stray themed ticket (noise). */
export const STRAY_THEME_RATE = 0.025;
