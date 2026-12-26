import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { localDayNumber, programFocus, recommendation, type Focus } from "./recommend";
import { exerciseTarget, isExerciseComplete, resolvedExercise } from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { AppSettings, Exercise, LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 75, lift: "squat" },
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 70, lift: "bench" },
  { id: "curl", name: "Barbell Curl", sets: "3", reps: "10", percent: null, lift: null },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "3", reps: "8", percent: null, lift: "squat" },
  { id: "smith-hip-thrust", name: "Smith Machine Hip Thrust", sets: "3", reps: "10", percent: null, lift: null },
];

function exercise(name: string, extra: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...extra,
  };
}

function program(id: string, exercises: Exercise[]): Program {
  return { id, name: id, tags: [], exercises };
}

function dateForFocus(focus: Focus) {
  const target = ["legs", "push", "pull", "upper", "full"].indexOf(focus);
  for (let offset = 0; offset < 10; offset += 1) {
    const date = new Date(2026, 0, 1 + offset, 12);
    if (((localDayNumber(date) % 5) + 5) % 5 === target) return date;
  }
  throw new Error(`Could not find a ${focus} day`);
}

describe("plain-language workout parsing", () => {
  it("normalizes spoken numbers, percentages, and AMRAP prescriptions", () => {
    const draft = parseWorkoutDescription(
      "Workout: Power Day\nfive by five back squat at eighty percent, three sets of ten bench press, then curls amrap",
      library,
    );

    expect(draft.name).toBe("Power Day");
    expect(draft.exercises.map((item) => item.name)).toEqual([
      "Back Squat",
      "Bench Press",
      "Barbell Curl",
    ]);
    expect(draft.exercises[0]).toMatchObject({ sets: "5", reps: "5", percent: 80, lift: "squat" });
    expect(draft.exercises[1]).toMatchObject({ sets: "3", reps: "10", percent: 70, lift: "bench" });
    expect(draft.exercises[2]).toMatchObject({ sets: "3", reps: "AMRAP", percent: null });
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises.map((item) => item.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
      "Back Squat",
      "Romanian Deadlift",
      "Leg Press",
    ]);
    expect(draft.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, aliases headers, rounds percentages, and groups tags", () => {
    const programs = parseWorkoutCsv(
      [
        "session,movement,sets,reps,intensity,focus,note,pair",
        'Upper,"Bench Press",5,5,82.6%,bench,"pause on chest, then drive",yes',
        'Upper,"Barbell Row",4,8,,,"keep lats tight",',
        'Lower,"Back Squat",3,5,75,squat,"line one',
        'line two",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({ id: "upper-1", name: "Upper", tags: ["Bench"] });
    expect(programs[0].exercises[0]).toMatchObject({
      id: "upper-1",
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 83,
      lift: "bench",
      notes: "pause on chest, then drive",
      superset: true,
    });
    expect(programs[1].exercises[0]).toMatchObject({
      name: "Back Squat",
      notes: "line one\nline two",
      percent: 75,
      lift: "squat",
    });
  });

  it("rejects spreadsheets without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("day,sets,reps\nA,3,8")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body before press matching", () => {
    expect(programFocus(program("leg-press", [exercise("Leg Press")]))).toBe("legs");
    expect(programFocus(program("balanced", [
      exercise("Back Squat"),
      exercise("Bench Press"),
      exercise("Barbell Row"),
    ]))).toBe("full");
  });

  it("avoids workouts completed in the last 36 hours when rotating the daily pick", () => {
    const date = dateForFocus("legs");
    const recent = date.getTime() - 60 * 60 * 1000;
    const programs = [
      program("leg-a", [exercise("Back Squat")]),
      program("leg-b", [exercise("Romanian Deadlift")]),
      program("push-a", [exercise("Bench Press")]),
      program("pull-a", [exercise("Barbell Row")]),
      program("upper-a", [exercise("Overhead Press"), exercise("Pull-Up")]),
      program("full-a", [exercise("Back Squat"), exercise("Bench Press"), exercise("Barbell Row")]),
    ];

    const pick = recommendation(
      programs,
      [{
        id: "h1",
        programId: "leg-a",
        programName: "Leg A",
        finishedAt: recent,
        durationMs: 1,
        completedCount: 1,
        totalCount: 1,
      }],
      date,
    );

    expect(pick.focus).toBe("legs");
    expect(pick.program?.id).toBe("leg-b");
  });
});

describe("superset helpers", () => {
  it("keeps legacy single-flag pairs together and clears orphaned flags", () => {
    const rows = [
      { id: "bench", superset: true },
      { id: "row", superset: false },
      { id: "curl", superset: true },
    ];

    const info = supersetInfo(rows);
    expect(supersetLabel(info, "bench")).toBe("A1");
    expect(supersetLabel(info, "row")).toBe("A2");
    expect(supersetLabel(info, "curl")).toBeNull();
    expect(normalizeSupersetFlags(rows)).toEqual([
      { id: "bench", superset: true },
      { id: "row", superset: true },
      { id: "curl", superset: false },
    ]);
  });

  it("labels groups beyond Z with spreadsheet-style letters", () => {
    const rows = Array.from({ length: 27 }, (_unused, index) => [
      { id: `g${index + 1}-a`, superset: true },
      { id: `g${index + 1}-b`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(supersetLabel(info, "g1-a")).toBe("A1");
    expect(supersetLabel(info, "g26-a")).toBe("Z1");
    expect(supersetLabel(info, "g27-a")).toBe("AA1");
  });
});

describe("bar math and session helpers", () => {
  it("reports achievable plate loads and shortfalls from the available rack", () => {
    expect(plateBreakdown(224, 45, [45, 25, 10, 5])).toEqual({
      loads: [
        { plate: 45, count: 1 },
        { plate: 25, count: 1 },
        { plate: 10, count: 1 },
        { plate: 5, count: 1 },
      ],
      loadedPerSide: 85,
      achieved: 215,
      short: 9,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 10, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses working maxes for targets and keeps skipped work out of completion", () => {
    const settings: AppSettings = {
      maxes: { squat: 400, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 25, 10, 5],
    };
    const lift = exercise("Back Squat", { sets: "3-4", percent: 75, lift: "squat", notes: "stay braced" });

    expect(exerciseTarget(settings, lift)).toBe(270);
    expect(isExerciseComplete(lift, { setsDone: 4, skipped: true, note: "" })).toBe(false);
    expect(resolvedExercise(lift, {
      setsDone: 0,
      skipped: false,
      note: "",
      swap: { name: "Front Squat", sets: "5", reps: "3", percent: 80, lift: "squat" },
    })).toMatchObject({
      name: "Front Squat",
      sets: "5",
      reps: "3",
      percent: 80,
      lift: "squat",
      notes: "stay braced",
    });
  });
});
