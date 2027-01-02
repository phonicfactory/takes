export class TookTooLong extends Error {
  override name = "TookTooLong";
}

/** Gives up waiting. What was being waited for carries on, so it has to be safe to do again. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new TookTooLong()), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
