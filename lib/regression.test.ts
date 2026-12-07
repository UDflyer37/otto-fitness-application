import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import { plateBreakdown, barTotal, oneRepMax, STANDARD_PLATES } from "./plates";
import { recommendation, programFocus } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { exerciseTarget, isExerciseComplete, isExerciseDone } from "./state";
import type { Exercise, Program } from "./types";

const exercise = (
  id: string,
  name: string,
  options: Partial<Exercise> = {},
): Exercise => ({
  id,
  name,
  sets: "3",
  reps: "8",
  percent: null,
  lift: null,
  superset: false,
  ...options,
});

const program = (id: string, name: string, exerciseNames: string[]): Program => ({
  id,
  name,
  tags: [],
  exercises: exerciseNames.map((name, index) => exercise(`${id}-${index}`, name)),
});

describe("workout parsing", () => {
  const library = libraryFromPrograms(DEFAULT_PROGRAMS);

  it("turns spoken numbers and percentages into editable exercises", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench press at eighty percent, then three sets of twelve cable row",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(draft.exercises[1]).toMatchObject({
      name: "Cable Row",
      sets: "3",
      reps: "12",
    });
  });

  it("fills an equipment-specific body-part request without duplicating movements", () => {
    const draft = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      suggested: true,
    });
    expect(new Set(draft.exercises.map((item) => item.name)).size).toBe(draft.exercises.length);
  });
});

describe("workout imports", () => {
  it("parses quoted CSV fields, percentages, notes, and superset flags", () => {
    const [parsed] = parseWorkoutCsv(
      [
        "workout,exercise,sets,reps,percent,lift,notes,superset",
        '"Lower, Heavy","Back Squat",5,5,82.6,squat,"brace, then drive",yes',
        '"Lower, Heavy","Romanian Deadlift",3,8,70,deadlift,"slow eccentric",1',
      ].join("\n"),
    );

    expect(parsed.name).toBe("Lower, Heavy");
    expect(parsed.tags).toEqual(["Squat", "Deadlift"]);
    expect(parsed.exercises[0]).toMatchObject({
      id: "lower-heavy-1",
      percent: 83,
      lift: "squat",
      notes: "brace, then drive",
      superset: true,
    });
    expect(parsed.exercises[1]).toMatchObject({ superset: true });
  });

  it("imports legacy Anvil tables in declared workout and movement order", () => {
    const imported = importAnvilTables({
      workouts: [
        { workout: "Second Day", index: 2, deadlift: true },
        { workout: "First Day", index: 1, bench: true },
      ],
      workout_details: [
        { title: "First Day", order: 2, workout: "Cable Row", sets: null, reps: "" },
        { title: "First Day", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
        { title: "Second Day", order: 1, workout: "Deadlift", sets: 1, reps: "5+", deadlift: true },
      ],
    });

    expect(imported.map((item) => item.name)).toEqual(["First Day", "Second Day"]);
    expect(imported[0].tags).toEqual(["Bench"]);
    expect(imported[0].exercises.map((item) => item.name)).toEqual(["Bench Press", "Cable Row"]);
    expect(imported[0].exercises[1]).toMatchObject({ sets: "3", reps: "8" });
  });
});

describe("recommendations", () => {
  it("classifies mixed programs conservatively before choosing a cycle workout", () => {
    expect(programFocus(program("legs", "Legs", ["Leg Press", "Standing Calf Raise"]))).toBe("legs");
    expect(programFocus(program("upper", "Upper", ["Bench Press", "Barbell Row"]))).toBe("upper");
    expect(programFocus(program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]))).toBe("full");
  });

  it("avoids workouts recently completed in the same cycle", () => {
    const day = new Date(2026, 0, 2);
    const first = recommendation(
      [
        program("legs-a", "Legs A", ["Back Squat"]),
        program("legs-b", "Legs B", ["Leg Press"]),
      ],
      [{ id: "h1", programId: "legs-a", programName: "Legs A", finishedAt: day.getTime(), durationMs: 1, completedCount: 1, totalCount: 1 }],
      day,
    );

    expect(first.focus).toBe("legs");
    expect(first.program?.id).toBe("legs-b");
  });
});

describe("sets, supersets, and loading math", () => {
  it("normalizes legacy superset flags and keeps labels beyond Z stable", () => {
    const rows = Array.from({ length: 81 }, (_, index) => ({
      id: `e${index}`,
      superset: index % 3 === 0,
    }));
    const normalized = normalizeSupersetFlags(rows);
    const info = supersetInfo(normalized);

    expect(normalized.slice(0, 6).map((item) => item.superset)).toEqual([
      true,
      true,
      false,
      true,
      true,
      false,
    ]);
    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "e78")).toBe("AA1");
    expect(supersetLabel(info, "e79")).toBe("AA2");
  });

  it("rounds targets, counts completed work, and reports achievable plate loads", () => {
    const squat = exercise("squat", "Back Squat", { sets: "3-4", percent: 80, lift: "squat" });
    const settings = {
      maxes: { squat: 405, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: STANDARD_PLATES,
    };

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(isExerciseComplete(squat, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseComplete(squat, { setsDone: 3, skipped: true, note: "" })).toBe(false);
    expect(isExerciseDone(squat, { setsDone: 0, skipped: true, note: "" })).toBe(true);
    expect(plateBreakdown(315, 45, STANDARD_PLATES)).toMatchObject({
      loads: [{ plate: 45, count: 3 }],
      achieved: 315,
      short: 0,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
