export const INBOX_MESSAGES_PAGE_SIZE = 200;

type MessageOrder = {
  id: string;
  providerTimestamp?: string | Date | null;
  createdAt: string | Date;
};

function time(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/** Same ascending tuple as the inbox query (message IDs are ASCII CUIDs). */
export function compareMessages(left: MessageOrder, right: MessageOrder): number {
  return time(left.providerTimestamp ?? left.createdAt) - time(right.providerTimestamp ?? right.createdAt)
    || time(left.createdAt) - time(right.createdAt)
    || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
}

export function mergeMessagePages<T extends MessageOrder>(current: readonly T[], incoming: readonly T[]): T[] {
  const byId = new Map(current.map(message => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(compareMessages);
}

export function oldestMessageId<T extends MessageOrder>(messages: readonly T[]): string | null {
  return messages.reduce<T | null>((oldest, message) =>
    !oldest || compareMessages(message, oldest) < 0 ? message : oldest, null)?.id ?? null;
}

/** Input is in descending database order, including at most one extra row. */
export function splitMessagePage<T>(rows: readonly T[]): { page: T[]; hasMore: boolean } {
  return { page: rows.slice(0, INBOX_MESSAGES_PAGE_SIZE), hasMore: rows.length > INBOX_MESSAGES_PAGE_SIZE };
}
