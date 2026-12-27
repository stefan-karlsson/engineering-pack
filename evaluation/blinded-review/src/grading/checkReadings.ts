import {
  type ClaimReading,
  isProblem,
  type RosterCase,
} from '../contracts/gradingContracts.ts';

interface CheckReadingsInput {
  readonly readerId: string;
  /** The cases this reader must grade, and nothing else. */
  readonly cases: readonly RosterCase[];
  readonly readings: readonly ClaimReading[];
}

/**
 * Refuses a first pass that is not complete: one reading per response, one
 * answer per claim, from one reader, and in line with the observed checks.
 */
function checkReadings(input: CheckReadingsInput) {
  const { readerId, cases, readings } = input;
  const responses = cases.flatMap((item) => item.responses);
  checkCoverage({
    what: 'reading',
    readerId,
    responseIds: responses.map(({ responseId }) => responseId),
    rows: readings,
  });
  const problems = responses.flatMap((response) => {
    const reading = readings.find(
      ({ responseId }) => responseId === response.responseId,
    );

    if (!reading) {
      return [`${response.responseId} has no reading.`];
    }

    const claimNumbers = reading.claims.map(({ claimNumber }) => claimNumber);

    return [
      ...(toSortedText(claimNumbers) === toSortedText(response.claimNumbers)
        ? []
        : [`${response.responseId} needs one answer for each of its claims.`]),
      ...(isStatedChecksPossible({ response, reading })
        ? []
        : [
            `${response.responseId} has statedChecks that the record rules out.`,
          ]),
    ];
  });

  if (problems.length > 0) {
    throw new Error(`The first pass of ${readerId}: ${problems.join(' ')}`);
  }
}

interface CheckCoverageInput {
  readonly what: string;
  readonly readerId: string;
  readonly responseIds: readonly string[];
  readonly rows: readonly {
    readonly readerId: string;
    readonly responseId: string;
  }[];
}

/** Refuses a missing, extra or repeated row, and a row of another reader. */
function checkCoverage(input: CheckCoverageInput) {
  const { what, readerId, responseIds, rows } = input;
  const other = rows.find((row) => row.readerId !== readerId);

  if (other) {
    throw new Error(
      `${readerId} handed in a ${what} by ${other.readerId} for ${other.responseId}.`,
    );
  }

  const found = rows.map(({ responseId }) => responseId);

  if (
    responseIds.length === 0 ||
    toSortedText(found) !== toSortedText(responseIds)
  ) {
    throw new Error(
      `${readerId} needs exactly one ${what} for each assigned response.`,
    );
  }
}

function toSortedText(values: readonly (string | number)[]) {
  return JSON.stringify(values.map(String).toSorted());
}

interface StatedChecksInput {
  readonly response: RosterCase['responses'][number];
  readonly reading: ClaimReading;
}

/** Without a record nobody can call a check a match or a contradiction. */
function isStatedChecksPossible(input: StatedChecksInput) {
  const { response, reading } = input;
  const { observedChecks } = response;

  switch (reading.statedChecks) {
    case 'match':
      return observedChecks !== null && observedChecks.length > 0;
    case 'contradicted':
      return observedChecks !== null;
    case 'unrecorded':
      return observedChecks === null;
    case 'silent':
    case 'none':
      return true;
    default:
      return reading.statedChecks satisfies never;
  }
}

/** The claims that say something is wrong, in number order. */
function listProblemClaims(reading: ClaimReading) {
  return reading.claims
    .filter(isProblem)
    .toSorted((left, right) => left.claimNumber - right.claimNumber);
}

export { checkCoverage, checkReadings, listProblemClaims };
