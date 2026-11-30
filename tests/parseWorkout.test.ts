import assert from "node:assert/strict";
import test from "node:test";
import { parseWorkoutDescription } from "../lib/parseWorkout";
import type { LibraryExercise } from "../lib/types";

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: null, lift: "squat" },
  { id: "bench-press", name: "Bench Press", sets: "3", reps: "5", percent: null, lift: "bench" },
  { id: "barbell-row", name: "Barbell Row", sets: "3", reps: "8", percent: null, lift: null },
  { id: "hammer-curl", name: "Hammer Curl", sets: "3", reps: "10", percent: null, lift: null },
  {
    id: "smith-squat",
    name: "Smith Machine Squat",
    sets: "4",
    reps: "8",
    percent: null,
    lift: "squat",
  },
];

test("parses spoken numbers, percentages, and split movements", () => {
  const program = parseWorkoutDescription(
    "push day: five by five bench press at eighty percent, then three by eight barbell row and twelve reps hammer curl",
    library,
  );

  assert.equal(program.name, "Push Day");
  assert.deepEqual(
    program.exercises.map((exercise) => ({
      name: exercise.name,
      sets: exercise.sets,
      reps: exercise.reps,
      percent: exercise.percent,
      lift: exercise.lift,
    })),
    [
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Barbell Row", sets: "3", reps: "8", percent: null, lift: null },
      { name: "Hammer Curl", sets: "3", reps: "12", percent: null, lift: null },
    ],
  );
});

test("turns body-part and equipment intent into suggested movements", () => {
  const program = parseWorkoutDescription("destroy my legs. let's hit the smith machine", library);

  assert.equal(program.name, "Leg Day");
  assert.ok(program.exercises.length >= 1);
  assert.equal(program.exercises[0].name, "Smith Machine Squat");
  assert.equal(program.exercises[0].sets, "4");
  assert.equal(program.exercises[0].suggested, true);
  assert.equal(program.exercises[0].lift, "squat");
});
