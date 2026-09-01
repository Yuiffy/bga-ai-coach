export function shouldResyncServer(
  connected: boolean,
  previousStartedAt: number | undefined,
  nextStartedAt: number | undefined,
): boolean {
  return (
    !connected ||
    (previousStartedAt !== undefined &&
      nextStartedAt !== undefined &&
      previousStartedAt !== nextStartedAt)
  );
}
