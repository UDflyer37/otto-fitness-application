import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { CYCLE, localDayNumber, programFocus, recommendation, type Focus } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel, type SupersetRow } from "./supersets";
import {
  DEFAULT_SETTINGS,
  exerciseTarget,
  isExerciseComplete,
  resolvedExercise,
} from "./state";
import type { Exercise, Program } from "./types";

const exercise = (id: string, name: string): Exercise => ({
  id,
  name,
  sets: "3",
  reps: "8",
  percent: null,
  lift: null,
  superset: false,
});

const programFor = (id: string, focus: Focus): Program => {
  const names: Record<Focus, string[]> = {
    legs: ["Back Squat", "Romanian Deadlift"],
    push: ["Bench Press", "Overhead Press"],
    pull: ["Barbell Row", "Lat Pulldown"],
    upper: ["Bench Press", "Barbell Row"],
    full: ["Back Squat", "Bench Press", "Barbell Row"],
  };

  return {
    id,
    name: `${focus} day`,
    tags: [],
    exercises: names[focus].map((name, index) => exercise(`${id}-${index}`, name)),
  };
};

const dateForFocus = (focus: Focus) => {
  const start = new Date(2026, 0, 1, 12);
  for (let offset = 0; offset < 14; offset += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    if (CYCLE[localDayNumber(date) % CYCLE.length] === focus) return date;
  }
  throw new Error(`No ${focus} day found`);
};

describe("core workout regressions", () => {
  it("parses spoken prescriptions and equipment/body-part intent into editable exercises", () => {
    const library = libraryFromPrograms(DEFAULT_PROGRAMS);

    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, then destroy my legs on the smith machine",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises[0]).toMatchObject({
      name: "Barbell Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(draft.exercises.some((item) => item.name === "Smith Machine Squat")).toBe(true);
    expect(draft.exercises.filter((item) => item.suggested)).toHaveLength(3);
  });

  it("imports CSV rows with quoted fields, lift aliases, supersets, and validation errors", () => {
    const programs = parseWorkoutCsv(
      [
        "session,order,movement,sets,reps,intensity,focus,pair,note",
        'Heavy Day,2,"Bench, close grip",3,5,82%,bench,yes,"pause, then press"',
        'Heavy Day,1,"Back Squat",5,3,85,squat,no,"brace ""hard"""',
      ].join("\n"),
    );

    expect(programs).toHaveLength(1);
    expect(programs[0].tags).toEqual(["Bench", "Squat"]);
    expect(programs[0].exercises).toEqual([
      expect.objectContaining({
        id: "heavy-day-1",
        name: "Bench, close grip",
        percent: 82,
        lift: "bench",
        superset: true,
        notes: "pause, then press",
      }),
      expect.objectContaining({
        id: "heavy-day-2",
        name: "Back Squat",
        percent: 85,
        lift: "squat",
        superset: false,
        notes: 'brace "hard"',
      }),
    ]);
    expect(() => parseWorkoutCsv("name,sets\nBack Squat,5")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("converts legacy Anvil table exports in workout order with defaults and lift flags", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Bench Day", index: 2, bench: true },
        { workout: "Squat Day", index: 1, squat: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Bench Day", order: 2, workout: "DB Row", reps: null, sets: null },
        { title: "Squat Day", order: 2, workout: "Lunge", reps: 10, sets: 3 },
        { title: "Squat Day", order: 1, workout: "Back Squat", reps: 5, sets: 5, squat: true },
      ],
    });

    expect(programs.map((program) => program.name)).toEqual(["Squat Day", "Bench Day"]);
    expect(programs[0]).toMatchObject({ id: "squat-day", tags: ["Squat", "Free weights"] });
    expect(programs[0].exercises.map((item) => item.name)).toEqual(["Back Squat", "Lunge"]);
    expect(programs[0].exercises[0]).toMatchObject({ sets: "5", reps: "5", lift: "squat" });
    expect(programs[1].exercises[0]).toMatchObject({ sets: "3", reps: "8" });
  });

  it("keeps recommendation focus classification stable and avoids recently completed workouts", () => {
    const date = dateForFocus("legs");
    const recent = programFor("recent", "legs");
    const fresh = programFor("fresh", "legs");
    const supportingPrograms = CYCLE.filter((focus) => focus !== "legs").map((focus) =>
      programFor(`support-${focus}`, focus),
    );

    expect(programFocus(programFor("leg-press", "legs"))).toBe("legs");
    expect(programFocus(programFor("upper-body", "upper"))).toBe("upper");
    const pick = recommendation(
      [recent, fresh, ...supportingPrograms],
      [{ id: "h1", programId: "recent", programName: "recent", finishedAt: date.getTime(), durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    ).program?.id;

    expect(pick).toBe("fresh");
  });

  it("labels legacy and long superset chains without leaving orphan flags", () => {
    const legacyRows: SupersetRow[] = [
      { id: "a", superset: true },
      { id: "b" },
      { id: "c", superset: true },
    ];

    const legacy = supersetInfo(legacyRows);
    expect(supersetLabel(legacy, "a")).toBe("A1");
    expect(supersetLabel(legacy, "b")).toBe("A2");
    expect(supersetLabel(legacy, "c")).toBeNull();
    expect(normalizeSupersetFlags(legacyRows)).toEqual([
      { id: "a", superset: true },
      { id: "b", superset: true },
      { id: "c", superset: false },
    ]);

    const manyGroups = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}` },
    ]).flat();
    const info = supersetInfo(manyGroups);

    expect(info.groups[26]).toMatchObject({ index: 27, letter: "AA" });
    expect(supersetLabel(info, "b-26")).toBe("AA2");
  });

  it("rounds plate math, working max targets, and completion state like the live workout flow", () => {
    expect(plateBreakdown(237, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 5, count: 1 },
      ],
      loadedPerSide: 95,
      achieved: 235,
      short: 2,
    });
    expect(barTotal({ 45: 1, 10: 2, 2.5: 1 }, 45, [45, 10, 2.5])).toBe(180);
    expect(oneRepMax(225, 5)).toBe(263);

    const settings = { ...DEFAULT_SETTINGS, maxes: { ...DEFAULT_SETTINGS.maxes, squat: 405 } };
    const squat = { ...exercise("squat", "Back Squat"), sets: "5", percent: 80, lift: "squat" as const };

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(isExerciseComplete(squat, { setsDone: 5, skipped: true, note: "" })).toBe(false);
    expect(
      resolvedExercise(squat, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Front Squat", sets: "3", reps: "5", percent: 70, lift: "squat" },
      }),
    ).toMatchObject({ name: "Front Squat", sets: "3", reps: "5", percent: 70 });
  });
});
