import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const library = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
];

function request(body: unknown) {
  return new Request("http://localhost/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return (await response.json()) as any;
}

describe("POST /api/describe-workout", () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENLLM_API_KEY;
    delete process.env.OPENLLM_ENDPOINT;
    delete process.env.OPENLLM_MODEL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects missing workout descriptions without calling AI", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const response = await POST(request({ text: "   ", library }));

    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ error: "Describe the workout first." });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the deterministic parser when no AI key is configured", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      request({ text: "five by five bench at eighty percent", library }),
    );
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("normalizes usable AI JSON back into editable draft exercises", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test/";
    process.env.OPENLLM_MODEL = "model-under-test";
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Bench Day",
                  exercises: [
                    { name: "bench press", sets: 5, reps: "5", percent: 87.6, lift: "bench" },
                    { name: "Unknown Carry", sets: "3 rounds", reps: 40, percent: 500, lift: "made-up" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const response = await POST(request({ text: "bench and carry", library }));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("ai");
    expect(fetch).toHaveBeenCalledWith(
      "https://llm.example.test/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(body.program).toMatchObject({
      name: "AI Bench Day",
      exercises: [
        { name: "Bench Press", sets: "5", reps: "5", percent: 88, lift: "bench" },
        { name: "Unknown Carry", sets: "3 rounds", reps: "40", percent: null, lift: null },
      ],
    });
  });

  it("falls back locally when the AI response cannot produce exercises", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"name":"Empty","exercises":[]}' } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const response = await POST(request({ text: "three by eight barbell row", library }));
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program.exercises).toMatchObject([{ name: "Barbell Row", sets: "3", reps: "8" }]);
  });
});
