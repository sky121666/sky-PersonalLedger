// Cookie writes happen before Axios can reject an obsolete response. Drain the
// entire preceding response before allowing the next authentication mutation.
let tail: Promise<void> = Promise.resolve()

type LockOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

export function browserAuthMutation<T>(operation: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    // Locks coordinate same-origin tabs where the browser supports them.
    if (typeof navigator !== 'undefined' && navigator.locks) {
      // Keep the Web Locks callback fulfilled so Firefox does not report caught errors as pageerror.
      const outcome = (await navigator.locks.request(
        'personal-ledger-browser-auth',
        async (): Promise<LockOutcome<T>> => {
          try {
            return { ok: true, value: await operation() }
          } catch (error) {
            return { ok: false, error }
          }
        },
      )) as LockOutcome<T>
      if (!outcome.ok) throw outcome.error
      return outcome.value
    }
    return operation()
  }
  const pending = tail.then(run, run)
  tail = pending.then(() => undefined, () => undefined)
  return pending
}
