/** What a call that failed said, as the nodes show it. */
export const messageOf = (e: unknown): string => String((e as Error)?.message ?? e)
