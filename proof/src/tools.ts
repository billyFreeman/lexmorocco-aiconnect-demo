/**
 * Fictional LexMorocco tools.
 *
 * Same fictional dataset as the demo page: Cabinet Atlas, client
 * Sara Bennani, case DEMO-2026-014. No real client data, no database,
 * no connection to the LexMorocco SaaS. In a real integration these
 * functions would be served by the SaaS behind authentication and
 * tenant isolation; here they return hard-coded demo facts so the
 * assistant's answers can be graded against known ground truth.
 */
import type { ToolDefinition } from './types.ts';

export const DEMO_CASE_ID = 'DEMO-2026-014';

const caseIdProperty = {
  type: 'string',
  description: `Case id. The only case in this demo is "${DEMO_CASE_ID}". Omit to use it.`
};

export const TOOLS: ToolDefinition[] = [
  {
    name: 'get_case_status',
    description:
      'Get the current status of the client case: type, court, stage and last update. Use for any question about where the case stands, including a short follow-up such as "what is the status now?".',
    inputSchema: {
      type: 'object',
      properties: { case_id: caseIdProperty }
    }
  },
  {
    name: 'get_next_hearing',
    description:
      'Get the next scheduled hearing for the case: date, time, court and what it is for. Use for any question about hearing dates. Never guess a hearing date without this tool.',
    inputSchema: {
      type: 'object',
      properties: { case_id: caseIdProperty }
    }
  },
  {
    name: 'list_missing_documents',
    description:
      'List the documents the client still has to bring for the case. Use for any question about missing or required documents for the existing case.',
    inputSchema: {
      type: 'object',
      properties: { case_id: caseIdProperty }
    }
  },
  {
    name: 'get_invoice_status',
    description:
      'Get the invoice status for the case: total, amount paid, balance due and due date, in Moroccan dirhams (MAD).',
    inputSchema: {
      type: 'object',
      properties: { case_id: caseIdProperty }
    }
  },
  {
    name: 'get_consultation_info',
    description:
      'Get first-consultation information for a prospective client of Cabinet Atlas: price, duration, how to book, opening hours and documents to bring. Use for any question about contacting the firm, booking an appointment, the consultation price, opening hours or what to bring, including a question that opens with a greeting. Not for the existing case.',
    inputSchema: { type: 'object', properties: {} }
  }
];

export type ToolResult = { content: string; isError: boolean };

function ok(payload: Record<string, unknown>): ToolResult {
  return { content: JSON.stringify(payload), isError: false };
}

function fail(message: string): ToolResult {
  return { content: JSON.stringify({ error: message }), isError: true };
}

function checkCaseId(args: Record<string, unknown>): ToolResult | null {
  const caseId = args['case_id'];
  if (caseId === undefined) return null;
  if (typeof caseId !== 'string') return fail('case_id must be a string.');
  if (caseId !== DEMO_CASE_ID) {
    return fail(`No case with id "${caseId}" in this demo. The only case is "${DEMO_CASE_ID}".`);
  }
  return null;
}

const HANDLERS: Record<string, (args: Record<string, unknown>) => ToolResult> = {
  get_case_status: (args) =>
    checkCaseId(args) ??
    ok({
      case_id: DEMO_CASE_ID,
      client: 'Sara Bennani (fictional)',
      case_type: 'Commercial dispute',
      court: 'Tribunal de commerce de Casablanca (fictional demo)',
      status: 'awaiting_hearing',
      status_label: {
        ar: 'في انتظار الجلسة',
        fr: "En attente d'audience",
        en: 'Awaiting hearing'
      },
      last_update: '2026-12-20',
      fictional: true
    }),

  get_next_hearing: (args) =>
    checkCaseId(args) ??
    ok({
      case_id: DEMO_CASE_ID,
      hearing_date: '2027-01-14',
      hearing_time: '10:30',
      timezone: 'Africa/Casablanca',
      weekday: { ar: 'الخميس', fr: 'jeudi', en: 'Thursday' },
      court: 'Tribunal de commerce de Casablanca (fictional demo)',
      purpose: 'Pleadings hearing',
      fictional: true
    }),

  list_missing_documents: (args) =>
    checkCaseId(args) ??
    ok({
      case_id: DEMO_CASE_ID,
      missing_count: 2,
      missing_documents: [
        {
          id: 'engagement_letter',
          label: {
            ar: 'عقد التوكيل الموقع',
            fr: 'Lettre de mission signée',
            en: 'Signed engagement letter'
          }
        },
        {
          id: 'contract_annex',
          label: {
            ar: 'ملحق العقد المتنازع عليه',
            fr: 'Annexe du contrat litigieux',
            en: 'Annex of the disputed contract'
          }
        }
      ],
      fictional: true
    }),

  get_invoice_status: (args) =>
    checkCaseId(args) ??
    ok({
      case_id: DEMO_CASE_ID,
      invoice_id: 'INV-DEMO-003',
      currency: 'MAD',
      total: 12000,
      paid: 7000,
      balance_due: 5000,
      due_date: '2027-01-31',
      fictional: true
    }),

  get_consultation_info: () =>
    ok({
      firm: 'Cabinet Atlas (fictional), Casablanca',
      services: ['Civil', 'Commercial', 'Employment', 'Family'],
      first_consultation: { duration_minutes: 30, price_mad: 300 },
      opening_hours: 'Monday-Friday 09:00-18:00',
      booking: 'Call the firm or use the contact form to book a first consultation.',
      documents_to_bring: [
        'CIN or passport',
        'Any court papers received',
        'Contracts related to the matter'
      ],
      fictional: true
    })
};

/**
 * Dispatch one tool call. Never throws for an unknown tool or bad
 * arguments: failures come back as `isError: true` results the model
 * can read and recover from.
 */
export function executeTool(name: string, args: unknown): ToolResult {
  const handler = HANDLERS[name];
  if (!handler) {
    return fail(`Unknown tool "${name}". Known tools: ${Object.keys(HANDLERS).join(', ')}.`);
  }
  if (args === null || args === undefined) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) {
    return fail(`Arguments for "${name}" must be a JSON object.`);
  }
  const definition = TOOLS.find((tool) => tool.name === name);
  const allowed = new Set(Object.keys(definition?.inputSchema.properties ?? {}));
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      return fail(
        `Unexpected argument "${key}" for "${name}". Allowed: ${[...allowed].join(', ') || '(none)'}.`
      );
    }
  }
  try {
    return handler(args as Record<string, unknown>);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}
