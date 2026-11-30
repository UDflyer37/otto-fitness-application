import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeCsv, parseWorkoutCsv } from "../lib/workoutFile";

test("imports grouped CSV workouts with quoted fields and normalized values", () => {
  const csv = [
    "workout,order,exercise,sets,reps,percent,lift,notes,superset",
    '"Leg Day",1,"Back Squat","5","5","80%","squat","First, heavy",yes',
    '"Leg Day",2,"Romanian Deadlift","3","8",,"dead","hinge",no',
    '"Push Day",1,"Bench Press","3","10","72.5","bench","quoted ""note""",1',
  ].join("\n");

  const programs = parseWorkoutCsv(csv);

  assert.equal(programs.length, 2);
  assert.equal(programs[0].name, "Leg Day");
  assert.deepEqual(programs[0].tags, ["Squat", "Deadlift"]);
  assert.equal(programs[0].exercises[0].name, "Back Squat");
  assert.equal(programs[0].exercises[0].percent, 80);
  assert.equal(programs[0].exercises[0].notes, "First, heavy");
  assert.equal(programs[0].exercises[0].superset, true);
  assert.equal(programs[0].exercises[1].lift, "deadlift");
  assert.equal(programs[0].exercises[1].percent, null);

  assert.equal(programs[1].name, "Push Day");
  assert.deepEqual(programs[1].tags, ["Bench"]);
  assert.equal(programs[1].exercises[0].percent, 73);
  assert.equal(programs[1].exercises[0].notes, 'quoted "note"');
  assert.equal(programs[1].exercises[0].superset, true);
});

test("rejects files without required workout and exercise columns", () => {
  assert.throws(
    () => parseWorkoutCsv("title,description\nLeg Day,Back Squat"),
    /workout.*exercise/i,
  );
});

test("detects CSV input without misclassifying JSON", () => {
  assert.equal(looksLikeCsv("workout,exercise\nLeg Day,Back Squat"), true);
  assert.equal(looksLikeCsv('{"programs":[]}'), false);
  assert.equal(looksLikeCsv('[{"name":"Leg Day"}]'), false);
});
