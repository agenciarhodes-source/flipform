/**
 * A document the customer sent once is accepted. The team checks every file in the final PDF,
 * before filing, so the AI never asks the customer to send the same document again because of a
 * bad photo. Pure rules, easy to test.
 */
export type ReaderVerdict = { legible: boolean; problem: string | null } | null;
export type AcceptedStatus = 'received' | 'unrecognized' | 'problem';

export const NOT_CHECKED_NOTE = 'Não conferido automaticamente. Conferir no PDF final.';
export const CHECK_LEGIBILITY_NOTE = 'Conferir legibilidade no PDF final.';

// A "problem" that is only about the photo (blur, cut, light) is not a reason to ask again.
const PHOTO_PROBLEM = /\b(?:ileg[ií]vel|leg[ií]vel|leitura|desfocad\w*|borrad\w*|cortad\w*|inclinad\w*|tort[ao]|reflexo|luz|nitidez|n[ií]tid\w*|resolu[cç][aã]o|escur[ao]|foto|imagem)/i;

export function isPhotoProblem(problem: string | null | undefined) {
  return !!problem && PHOTO_PROBLEM.test(problem);
}

export function acceptedDocumentStatus(answer: ReaderVerdict, recognized: boolean): { status: AcceptedStatus; note: string | null } {
  if (!answer) return { status: 'received', note: NOT_CHECKED_NOTE };
  if (!recognized) return { status: 'unrecognized', note: answer.problem };
  if (!answer.legible) return { status: 'received', note: CHECK_LEGIBILITY_NOTE };
  if (!answer.problem) return { status: 'received', note: null };
  if (isPhotoProblem(answer.problem)) return { status: 'received', note: `Conferir no PDF final: ${answer.problem}` };
  return { status: 'problem', note: answer.problem };
}
