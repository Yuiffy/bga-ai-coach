export function replayDirectoryArgument(
  arguments_: readonly string[],
): string | undefined {
  return arguments_[0] === "--" ? arguments_[1] : arguments_[0];
}
