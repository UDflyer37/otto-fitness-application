import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { parseWorkoutDescription } from "./parseWorkout";
import { importAnvilTables } from "./programs";
import { CYCLE, localDayNumber, programFocus, recommendation, type Focus } from "./recommend";
import { exerciseTarget, isExerciseComplete, resolvedExercise } from "./state";
import { supersetInfo, supersetLabel, normalizeSupersetFlags } from "./supersets";
import type { Exercise, HistoryEntry, Program } from "./types";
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

const program = (id: string, name: string, exercises: Exercise[]): Program => ({
  id,
  name,
  tags: [],
  exercises,
});

function dateForFocus(focus: Focus) {
  const date = new Date(2026, 0, 1, 12);
  for (let offset = 0; offset < 20; offset += 1) {
    const candidate = new Date(date);
    candidate.setDate(date.getDate() + offset);
    const index = ((localDayNumber(candidate) % CYCLE.length) + CYCLE.length) % CYCLE.length;
    if (CYCLE[index] === focus) return candidate;
  }
  throw new Error(`Could not find a ${focus} day`);
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and preserves library defaults for known movements", () => {
    const library = libraryFromPrograms([
      program("library", "Library", [
        exercise("Back Squat", { sets: "5", reps: "5", percent: 75, lift: "squat" }),
        exercise("Hammer Curl", { sets: "3", reps: "10" }),
      ]),
    ]);

    const draft = parseWorkoutDescription(
      "Tuesday squat day: five by five back squat at eighty percent, then hammer curls for twelve reps",
      library,
    );

    expect(draft.name).toBe("Tuesday squat day");
    expect(draft.exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Hammer Curl", sets: "3", reps: "12", percent: null },
    ]);
  });

  it("turns intent and equipment into a bounded suggested session", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", []);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      lift: "squat",
      suggested: true,
    });
    expect(draft.exercises.map((item) => item.name)).toContain("Smith Machine Hip Thrust");
  });
});

describe("file imports", () => {
  it("parses quoted CSV fields, percentage text, lift aliases, and superset flags", () => {
    const csv = [
      "workout,order,exercise,sets,reps,percent,lift,notes,superset",
      '"Pull, heavy",1,"Barbell Row",4,8,72%,dead,"brace, then pull",yes',
      '"Pull, heavy",2,"Lat Pulldown",3,10,,,"wide grip",',
    ].join("\n");

    const [imported] = parseWorkoutCsv(csv);

    expect(imported.name).toBe("Pull, heavy");
    expect(imported.tags).toEqual(["Deadlift"]);
    expect(imported.exercises).toMatchObject([
      { name: "Barbell Row", percent: 72, lift: "deadlift", notes: "brace, then pull", superset: true },
      { name: "Lat Pulldown", percent: null, lift: null, notes: "wide grip", superset: false },
    ]);
  });

  it("rejects files without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("session,sets,reps\nLeg day,3,8")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("preserves Anvil export order, defaults, tags, and legacy superset fields", () => {
    const imported = importAnvilTables({
      workouts: [
        { workout: "Bench Day", index: 2, bench: true },
        { workout: "Squat Day", index: 1, squat: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Squat Day", order: 2, workout: "Lunge", reps: 10, superset_2: true },
        { title: "Squat Day", order: 1, workout: "Back Squat", sets: 5, reps: 5, percent: 80, squat: true },
        { title: "Bench Day", order: 1, workout: "Bench Press", bench: true },
      ],
    });

    expect(imported.map((item) => item.name)).toEqual(["Squat Day", "Bench Day"]);
    expect(imported[0].tags).toEqual(["Squat", "Free weights"]);
    expect(imported[0].exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat", superset: false },
      { name: "Lunge", sets: "3", reps: "10", percent: null, lift: null, superset: true },
    ]);
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body before checking generic press patterns", () => {
    expect(programFocus(program("legs", "Legs", [exercise("Leg Press")]))).toBe("legs");
  });

  it("avoids a recently completed matching workout when another is available", () => {
    const date = dateForFocus("legs");
    const dayNumber = localDayNumber(date);
    const start = Math.floor(dayNumber / CYCLE.length) % 2;
    const avoided = program("avoid", "Avoid", [exercise("Back Squat")]);
    const fallback = program("fallback", "Fallback", [exercise("Romanian Deadlift")]);
    const legPrograms = start === 0 ? [avoided, fallback] : [fallback, avoided];
    const programs = [
      ...legPrograms,
      program("push", "Push", [exercise("Bench Press")]),
      program("pull", "Pull", [exercise("Barbell Row")]),
      program("upper", "Upper", [exercise("Bench Press"), exercise("Barbell Row")]),
      program("full", "Full", [exercise("Back Squat"), exercise("Bench Press"), exercise("Barbell Row")]),
    ];
    const history: HistoryEntry[] = [
      {
        id: "recent",
        programId: avoided.id,
        programName: avoided.name,
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 1200,
        completedCount: 1,
        totalCount: 1,
      },
    ];

    expect(recommendation(programs, history, date).program?.id).toBe(fallback.id);
  });
});

describe("supersets", () => {
  it("pairs legacy one-sided flags and clears orphan flags before saving", () => {
    const rows = [
      { id: "a", superset: true },
      { id: "b", superset: false },
      { id: "c", superset: true },
    ];

    const info = supersetInfo(rows);

    expect(info.groups).toEqual([{ index: 1, letter: "A", ids: ["a", "b"] }]);
    expect(supersetLabel(info, "a")).toBe("A1");
    expect(supersetLabel(info, "b")).toBe("A2");
    expect(normalizeSupersetFlags(rows)).toEqual([
      { id: "a", superset: true },
      { id: "b", superset: true },
      { id: "c", superset: false },
    ]);
  });

  it("labels groups beyond Z without colliding with earlier labels", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `row-${index + 1}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[25].letter).toBe("Z");
    expect(info.groups[26].letter).toBe("AA");
    expect(supersetLabel(info, "row-53")).toBe("AA1");
    expect(supersetLabel(info, "row-54")).toBe("AA2");
  });
});

describe("plate math and session helpers", () => {
  it("reports achievable plate loads and shortfall when a rack cannot hit the target", () => {
    expect(plateBreakdown(102, 45, [45, 25, 10, 5])).toEqual({
      loads: [{ plate: 25, count: 1 }],
      loadedPerSide: 25,
      achieved: 95,
      short: 7,
    });
    expect(barTotal({ 45: 1, 10: 2 }, 45, [45, 10])).toBe(175);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses the working max toggle and never counts skipped movements as complete", () => {
    const squat = exercise("Back Squat", { percent: 80, lift: "squat", sets: "3" });
    const settings = {
      maxes: { squat: 405, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 35, 25, 10, 5],
    };

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(isExerciseComplete(squat, { setsDone: 99, skipped: true, note: "" })).toBe(false);
    expect(
      resolvedExercise(squat, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Front Squat", sets: "4", reps: "6", percent: 70, lift: "squat", demo: "front-squat" },
      }),
    ).toMatchObject({ name: "Front Squat", sets: "4", reps: "6", percent: 70, lift: "squat" });
  });
});
