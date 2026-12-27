export const maxArgumentBytes = 96 * 1024;

interface ArgumentLimitInput {
  readonly label: string;
  readonly argumentBytes: number;
}

export function describeArgumentLimit(input: ArgumentLimitInput): string {
  const { label, argumentBytes } = input;

  return `The serialized ${label} is ${argumentBytes} bytes. The launch limit is 96 KiB (${maxArgumentBytes} bytes). Select a smaller committed range, supply shorter approved requirements, or reduce the supporting selection and record the resulting gaps.`;
}
