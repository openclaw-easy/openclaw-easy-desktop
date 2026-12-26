import { ASSISTANT_START_MS, expectDoctorFindsNoProblem, startAssistant, test } from "./fixtures";

test("Doctor finds no problem in a new setup", async ({ desktop: { page } }) => {
  test.setTimeout(ASSISTANT_START_MS + 240_000);
  await startAssistant(page);
  await expectDoctorFindsNoProblem(page);
});
