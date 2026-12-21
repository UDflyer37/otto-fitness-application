import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { CYCLE, localDayNumber, recommendation } from "./recommend";
import {
  DEFAULT_SETTINGS,
  exerciseTarget,
  isExerciseComplete,
  isExerciseDone,
  resolvedExercise,
} from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { Exercise, HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Cable Row", sets: "4", reps: "10", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "3", reps: "5", percent: 80, lift: "squat" },
];

function exercise(name: string, patch: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...patch,
  };
}

function program(id: string, name: string, movements: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: movements.map((movement) => exercise(movement)),
  };
}

describe("workout parsing and imports", () => {
  it("normalizes spoken numbers while preserving explicit library lifts", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent and 3 sets of 12 cable row",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Cable Row", sets: "3", reps: "12", percent: null, lift: null },
    ]);
  });

  it("imports quoted CSV fields, grouped sessions, rounded percentages, and superset flags", () => {
    const csv = [
      "session,order,movement,sets,reps,intensity,focus,note,pair",
      '"Heavy, Day",1,"Bench Press",5,5,"82.4%","bench","pause, then drive",yes',
      '"Heavy, Day",2,"Cable Row",4,10,,,"keep ribs down",no',
      '"Light Day",1,"Back Squat",3,8,70,squat,"easy speed",1',
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      name: "Heavy, Day",
      tags: ["Bench"],
      exercises: [
        {
          name: "Bench Press",
          sets: "5",
          reps: "5",
          percent: 82,
          lift: "bench",
          notes: "pause, then drive",
          superset: true,
        },
        { name: "Cable Row", sets: "4", reps: "10", percent: null, lift: null, superset: false },
      ],
    });
    expect(programs[1].exercises[0]).toMatchObject({
      name: "Back Squat",
      percent: 70,
      lift: "squat",
      superset: true,
    });
  });

  it("rejects files missing the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("name,sets\nBack Squat,5")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("program selection and workout state", () => {
  it("avoids recently completed programs when choosing the current cycle focus", () => {
    const date = new Date("2026-04-22T12:00:00Z");
    expect(CYCLE[localDayNumber(date) % CYCLE.length]).toBe("legs");
    const recent = program("recent", "Recent lower", ["Back Squat"]);
    const spare = program("spare", "Spare lower", ["Romanian Deadlift"]);
    const history: HistoryEntry[] = [
      {
        id: "history-1",
        programId: recent.id,
        programName: recent.name,
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 30 * 60 * 1000,
        completedCount: 3,
        totalCount: 3,
      },
    ];

    const result = recommendation(
      [
        recent,
        spare,
        program("push", "Push", ["Bench Press"]),
        program("pull", "Pull", ["Barbell Row"]),
        program("upper", "Upper", ["Bench Press", "Barbell Row"]),
        program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]),
      ],
      history,
      date,
    );

    expect(result.focus).toBe("legs");
    expect(result.program?.id).toBe(spare.id);
  });

  it("keeps skipped work out of completion counts while allowing the session to move on", () => {
    const base = exercise("Back Squat", { sets: "4", percent: 80, lift: "squat" });
    const skipped = { setsDone: 4, skipped: true, note: "" };

    expect(isExerciseComplete(base, skipped)).toBe(false);
    expect(isExerciseDone(base, skipped)).toBe(true);
    expect(exerciseTarget({ ...DEFAULT_SETTINGS, maxes: { ...DEFAULT_SETTINGS.maxes, squat: 405 } }, base)).toBe(
      290,
    );
  });

  it("uses mid-session swaps for performed movement details without losing original notes", () => {
    const base = exercise("Back Squat", { notes: "beltless" });
    const swapped = resolvedExercise(base, {
      setsDone: 0,
      skipped: false,
      note: "",
      swap: { name: "Front Squat", sets: "5", reps: "3", percent: 70, lift: "squat" },
    });

    expect(swapped).toMatchObject({
      id: base.id,
      name: "Front Squat",
      sets: "5",
      reps: "3",
      percent: 70,
      lift: "squat",
      notes: "beltless",
      demo: null,
    });
  });
});

describe("shared workout utilities", () => {
  it("normalizes legacy and orphaned superset flags and labels groups beyond Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}` },
    ]).flat();
    const info = supersetInfo(rows);

    expect(supersetLabel(info, "a-0")).toBe("A1");
    expect(supersetLabel(info, "b-0")).toBe("A2");
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(normalizeSupersetFlags([{ id: "solo", superset: true }, { id: "plain" }], { pairUp: false })).toEqual([
      { id: "solo", superset: false },
      { id: "plain", superset: false },
    ]);
  });

  it("reports achievable plate loads and strength estimates without overloading the target", () => {
    expect(plateBreakdown(257, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 1 },
        { plate: 5, count: 1 },
      ],
      loadedPerSide: 105,
      achieved: 255,
      short: 2,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 25, 10, 5])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("builds a stable exercise library by trimming stage suffixes and preferring plain prescriptions", () => {
    const items = libraryFromPrograms([
      {
        id: "program-a",
        name: "Program A",
        tags: [],
        exercises: [
          exercise("Back Squat (T1)", { sets: "5", reps: "3+", percent: 85, lift: "squat" }),
          exercise("Back Squat", { sets: "5", reps: "5", percent: null, lift: "squat" }),
        ],
      },
    ]);

    expect(items).toMatchObject([{ id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: null }]);
  });
});
