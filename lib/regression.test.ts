import { describe, expect, it } from "vitest";
import { libraryFromPrograms, parseCount } from "./library";
import { barTotal, oneRepMax, plateBreakdown, roundToPlate } from "./plates";
import { parseWorkoutDescription } from "./parseWorkout";
import { programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { Exercise, HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const exercise = (name: string, overrides: Partial<Exercise> = {}): Exercise => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name,
  sets: "3",
  reps: "8",
  percent: null,
  lift: null,
  superset: false,
  ...overrides,
});

const program = (id: string, names: string[]): Program => ({
  id,
  name: id,
  tags: [],
  exercises: names.map((name) => exercise(name)),
});

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 75, lift: "squat" },
  { id: "bench-press", name: "Bench Press", sets: "4", reps: "6", percent: 70, lift: "bench" },
  { id: "barbell-row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
];

describe("workout description parsing", () => {
  it("normalizes spoken numbers, percentages, and known movement names", () => {
    const draft = parseWorkoutDescription(
      "five by five back squats at eighty percent then three sets of ten bench press",
      library,
    );

    expect(draft.name).toBe("My workout");
    expect(draft.exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Bench Press", sets: "3", reps: "10", percent: 70, lift: "bench" },
    ]);
  });

  it("turns body-part and equipment intent into a bounded suggested session", () => {
    const draft = parseWorkoutDescription("destroy my legs with the smith machine today", []);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.map((item) => item.name)).toEqual(
      expect.arrayContaining(["Smith Machine Squat", "Smith Machine Hip Thrust"]),
    );
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV rows, rounded percents, notes, supersets, and lift tags", () => {
    const csv = [
      "Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset",
      '"Week 1, Day 1","Back Squat",5,5,82.6%,squat,"pause at bottom',
      'then ""drive""",yes',
      '"Week 1, Day 1","Bench Press",3,8,,bench,,no',
    ].join("\n");

    const [imported] = parseWorkoutCsv(`\uFEFF${csv}`);

    expect(imported.name).toBe("Week 1, Day 1");
    expect(imported.tags).toEqual(["Squat", "Bench"]);
    expect(imported.exercises).toMatchObject([
      {
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 83,
        lift: "squat",
        notes: 'pause at bottom\nthen "drive"',
        superset: true,
      },
      { name: "Bench Press", sets: "3", reps: "8", percent: null, lift: "bench", superset: false },
    ]);
  });

  it("rejects templates that omit the required workout or exercise columns", () => {
    expect(() => parseWorkoutCsv("Program,Sets,Reps\nDay 1,3,8")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("superset grouping", () => {
  it("labels more than 26 groups without colliding with earlier letters", () => {
    const rows = Array.from({ length: 54 }, (_value, index) => ({
      id: `movement-${index}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[26]).toMatchObject({ index: 27, letter: "AA" });
    expect(supersetLabel(info, "movement-52")).toBe("AA1");
    expect(supersetLabel(info, "movement-53")).toBe("AA2");
  });

  it("clears orphan flags when legacy pair-up is disabled", () => {
    const normalized = normalizeSupersetFlags(
      [
        { id: "a", superset: true },
        { id: "b", superset: false },
      ],
      { pairUp: false },
    );

    expect(normalized).toEqual([
      { id: "a", superset: false },
      { id: "b", superset: false },
    ]);
  });
});

describe("recommendations and shared utilities", () => {
  it("classifies edge-case workout focuses in the intended order", () => {
    expect(programFocus(program("leg-press", ["Leg Press"]))).toBe("legs");
    expect(programFocus(program("full", ["Back Squat", "Bench Press"]))).toBe("full");
    expect(programFocus(program("upper", ["Bench Press", "Barbell Row"]))).toBe("upper");
  });

  it("does not recommend a recently finished workout for the same cycle day", () => {
    const date = new Date(1970, 0, 1, 12);
    const programs = [
      program("leg-a", ["Back Squat"]),
      program("leg-b", ["Leg Press"]),
      program("push", ["Bench Press"]),
      program("pull", ["Barbell Row"]),
      program("full", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];
    const history: HistoryEntry[] = [
      {
        id: "history-1",
        programId: "leg-a",
        programName: "Leg A",
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 45 * 60 * 1000,
        completedCount: 4,
        totalCount: 4,
      },
    ];

    const pick = recommendation(programs, history, date);

    expect(pick.focus).toBe("legs");
    expect(pick.program?.id).toBe("leg-b");
  });

  it("keeps plate, max, and count math bounded to realistic values", () => {
    expect(roundToPlate(317)).toBe(315);
    expect(plateBreakdown(315, 45, [45, 35, 25, 10, 5, 2.5])).toEqual({
      loads: [{ plate: 45, count: 3 }],
      loadedPerSide: 135,
      achieved: 315,
      short: 0,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(parseCount("3-4", 8)).toBe(3);
    expect(parseCount("AMRAP", 8)).toBe(8);
  });

  it("deduplicates library movements while preferring plain reusable prescriptions", () => {
    const items = libraryFromPrograms([
      {
        id: "program-1",
        name: "Program 1",
        tags: [],
        exercises: [
          exercise("Back Squat (T1)", { sets: "5", reps: "4, 6, 8", percent: 70, lift: "squat" }),
          exercise("Back Squat", { sets: "5", reps: "5", percent: null, lift: "squat" }),
        ],
      },
    ]);

    expect(items).toMatchObject([
      { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: null, lift: "squat" },
    ]);
  });
});
