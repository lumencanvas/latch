interface Ctx {
  num(id: string, fallback?: number): number
}

export default function (ctx: Ctx): Map<string, number> {
  const value: number = ctx.num('value', 0)
  return new Map([['result', value * ctx.num('factor', 1) + ctx.num('offset', 0)]])
}
