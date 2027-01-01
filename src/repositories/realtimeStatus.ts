// A failed or delayed first join leaves the same gap as a lost connection.
export function resubscribeDetector(
  onResubscribed?: () => void,
  onStatus?: (status: string) => void,
): (status: string) => void {
  const started = Date.now()
  let seenStatus = false
  return status => {
    onStatus?.(status)
    if (status === 'SUBSCRIBED' && (seenStatus || Date.now() - started > 1000)) onResubscribed?.()
    seenStatus = true
  }
}
