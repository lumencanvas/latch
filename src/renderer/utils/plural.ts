/** "1 node", "2 nodes". */
export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
